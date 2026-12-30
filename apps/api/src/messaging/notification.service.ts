import { Inject, Injectable, Logger, OnApplicationBootstrap, ServiceUnavailableException } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { AAD, AAD_ROW, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { formatCaseNo } from '@naamsaathi/shared';
import type { MobileSender } from './mobile-sender.js';
import { deliverOtp, type OtpJob, type OtpPayload } from './otp-delivery.js';
import { documentPdfForEmail } from '../invoices/invoices.service.js';
import { deliverOrderUpdate, type AccountUpdate, type AttachmentRef, type OrderUpdate, type OrderUpdateJob, type OrderUpdatePayload } from './order-updates.js';
import { ORDER_UPDATE_QUEUE, OTP_QUEUE, QueueService } from './queue.service.js';
import { SesEmail, type EmailSender } from './ses.email.js';
import { SnsSms } from './sns.sms.js';
import { WhatsAppCloud } from './whatsapp.cloud.js';

export type OtpChannelName = 'SMS' | 'WHATSAPP' | 'EMAIL';

export type PhoneChannel = 'SMS' | 'WHATSAPP';
export interface OtpRoute {
  channel: PhoneChannel;
  other: PhoneChannel | null;
}

/** See NotificationService.otpChannel. */
export function pickOtpChannel(ready: { whatsapp: boolean; sms: boolean }, wanted?: PhoneChannel): OtpRoute {
  if (ready.whatsapp && ready.sms) {
    const channel = wanted ?? 'WHATSAPP';
    return { channel, other: channel === 'SMS' ? 'WHATSAPP' : 'SMS' };
  }
  if (ready.whatsapp) return { channel: 'WHATSAPP', other: null };
  if (ready.sms) return { channel: 'SMS', other: null };
  return { channel: wanted ?? 'SMS', other: null }; // nothing set up: development prints the code, production refuses to start
}

/** Shows only the last 2 characters, so logs never contain a full mobile or email. */
export const maskDestination = (to: string): string => `***${to.slice(-2)}`;

const OTP_DELIVERY_WINDOW_MS = 5 * 60_000;

/**
 * Sends messages through the background queue. The queue row holds an encrypted payload; a
 * notification_logs row (no personal data) records QUEUED → SENT / FAILED.
 */
@Injectable()
export class NotificationService implements OnApplicationBootstrap {
  private readonly log = new Logger('Notifications');
  private readonly sms: MobileSender | null;
  private readonly whatsapp: WhatsAppCloud | null;
  private readonly email: EmailSender | null;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly crypto: CryptoService,
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
  ) {
    this.sms =
      env.SNS_SENDER_ID && env.SNS_DLT_ENTITY_ID && env.SNS_OTP_TEMPLATE_ID
        ? SnsSms.create(
            {
              senderId: env.SNS_SENDER_ID,
              entityId: env.SNS_DLT_ENTITY_ID,
              otpTemplateId: env.SNS_OTP_TEMPLATE_ID,
              otpText: env.SNS_OTP_TEXT,
              updateTemplateId: env.SNS_UPDATE_TEMPLATE_ID ?? null,
              updateText: env.SNS_UPDATE_TEXT,
            },
            env.AWS_REGION,
          )
        : null;
    this.whatsapp =
      env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID
        ? new WhatsAppCloud({
            phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
            accessToken: env.WHATSAPP_ACCESS_TOKEN,
            otpTemplate: env.WHATSAPP_OTP_TEMPLATE ?? null,
            updateTemplate: env.WHATSAPP_UPDATE_TEMPLATE ?? null,
            language: env.WHATSAPP_TEMPLATE_LANG,
            apiUrl: env.WHATSAPP_API_URL,
          })
        : null;
    this.email = env.SES_FROM_EMAIL ? SesEmail.create(env.SES_FROM_EMAIL, env.AWS_REGION) : null;
  }

  /** Starts the worker that sends OTP jobs (this API process is also the worker on our single server). */
  async onApplicationBootstrap(): Promise<void> {
    if (!this.queue.enabled) return;
    await this.queue.instance.work<OtpJob>(OTP_QUEUE, { batchSize: 1, pollingIntervalSeconds: 2 }, async ([job]) => {
      if (!job) return;
      await deliverOtp(job.data, {
        decrypt: (enc) => this.crypto.decryptJson<OtpPayload>(Buffer.from(enc, 'base64'), AAD.queuePayload),
        sms: this.sms,
        whatsapp: this.whatsapp?.canSendOtp ? this.whatsapp : null,
        email: this.email,
        markSent: (id, ref) => this.markSent(id, ref),
        markFailed: (id, reason) => this.markFailed(id, reason),
        onFallback: (reason) => this.log.warn(`WhatsApp failed, sent by SMS instead: ${reason}`),
      });
    });
    await this.queue.instance.work<OrderUpdateJob>(ORDER_UPDATE_QUEUE, { batchSize: 1, pollingIntervalSeconds: 5 }, async ([job]) => {
      if (!job) return;
      await deliverOrderUpdate(job.data, {
        decrypt: (enc) => this.crypto.decryptJson<OrderUpdatePayload>(Buffer.from(enc, 'base64'), AAD.queuePayload),
        sms: this.smsUpdates,
        whatsapp: this.whatsappUpdates,
        email: this.email,
        attachment: (ref) => documentPdfForEmail(this.prisma.db, this.crypto, ref),
        markSent: (id, ref) => this.markSent(id, ref),
        markFailed: (id, reason) => this.markFailed(id, reason),
        onFallback: (reason) => this.log.warn(`WhatsApp failed, sent by SMS instead: ${reason}`),
      });
    });
  }

  private get smsUpdates(): MobileSender | null {
    return this.sms && this.env.SNS_UPDATE_TEMPLATE_ID ? this.sms : null;
  }

  private get whatsappUpdates(): MobileSender | null {
    return this.whatsapp?.canSendUpdates ? this.whatsapp : null;
  }

  /**
   * How a customer's login code goes: what they asked for if it is set up, else WhatsApp (cheaper,
   * most customers have it), else SMS. `other` is the second way they can ask for it, if any.
   */
  otpChannel(wanted?: PhoneChannel): OtpRoute {
    return pickOtpChannel({ whatsapp: Boolean(this.whatsapp?.canSendOtp), sms: Boolean(this.sms) }, wanted);
  }

  private async markSent(id: string, ref: string | null): Promise<void> {
    await this.prisma.db.notificationLog.update({ where: { id }, data: { status: 'SENT', providerMsgId: ref, sentAt: new Date(), error: null }, select: { id: true } });
  }

  private async markFailed(id: string, reason: string): Promise<void> {
    await this.prisma.db.notificationLog.update({ where: { id }, data: { status: 'FAILED', error: reason }, select: { id: true } });
  }

  /**
   * Tells the customer something changed on their order: on WhatsApp if that is set up, else by
   * SMS (its DLT template), and by email if they gave one. Called after the change is committed; it never fails the change
   * itself: a problem here is logged and the update is simply not sent.
   */
  /** Email about an account: a lawyer's tasks or payouts, a customer's privacy request. Never throws. */
  async accountUpdate(userId: string, update: AccountUpdate, caseNumber?: number, detail?: string): Promise<void> {
    try {
      if (!this.queue.enabled || !this.email) return;
      const u = await this.prisma.db.user.findUnique({ where: { id: userId }, select: { emailEnc: true, language: true, status: true, erasedAt: true } });
      if (!u?.emailEnc || u.status !== 'ACTIVE' || u.erasedAt) return;
      const logRow = await this.prisma.db.notificationLog.create({ data: { userId, channel: 'EMAIL', template: `ACCOUNT_${update}`, status: 'QUEUED' }, select: { id: true } });
      const payload: OrderUpdatePayload = {
        channel: 'EMAIL',
        to: this.crypto.decryptString(u.emailEnc, AAD_ROW.userEmail(userId)),
        caseNo: caseNumber ? formatCaseNo(caseNumber) : '',
        update,
        language: u.language,
        ...(detail && { detail: detail.slice(0, 300) }),
      };
      await this.queue.instance.send(ORDER_UPDATE_QUEUE, {
        logId: logRow.id,
        payloadEnc: Buffer.from(this.crypto.encryptJson(payload, AAD.queuePayload)).toString('base64'),
      } satisfies OrderUpdateJob);
    } catch (e) {
      this.log.error(`Account update ${update} not queued: ${e instanceof Error ? e.name : 'error'}`);
    }
  }

  async orderUpdate(orderId: string, update: OrderUpdate, attach?: AttachmentRef): Promise<void> {
    try {
      if (!this.queue.enabled) return;
      const order = await this.prisma.db.order.findUnique({
        where: { id: orderId },
        select: { caseNumber: true, customerId: true, customer: { select: { mobileEnc: true, emailEnc: true, language: true, erasedAt: true } } },
      });
      if (!order || order.customer.erasedAt) return;
      const c = order.customer;
      const targets: { channel: 'SMS' | 'WHATSAPP' | 'EMAIL'; to: string }[] = [];
      const phone = this.whatsappUpdates ? 'WHATSAPP' : this.smsUpdates ? 'SMS' : null;
      if (phone && c.mobileEnc) targets.push({ channel: phone, to: this.crypto.decryptString(c.mobileEnc, AAD_ROW.userMobile(order.customerId)) });
      if (this.email && c.emailEnc) targets.push({ channel: 'EMAIL', to: this.crypto.decryptString(c.emailEnc, AAD_ROW.userEmail(order.customerId)) });
      for (const t of targets) {
        const logRow = await this.prisma.db.notificationLog.create({
          data: { userId: order.customerId, orderId, channel: t.channel, template: `ORDER_${update}`, status: 'QUEUED' },
          select: { id: true },
        });
        const payload: OrderUpdatePayload = { ...t, caseNo: formatCaseNo(order.caseNumber), update, language: c.language, ...(attach && t.channel === 'EMAIL' && { attach }) };
        await this.queue.instance.send(ORDER_UPDATE_QUEUE, {
          logId: logRow.id,
          payloadEnc: Buffer.from(this.crypto.encryptJson(payload, AAD.queuePayload)).toString('base64'),
        } satisfies OrderUpdateJob);
      }
    } catch (e) {
      this.log.error(`Order update ${update} for ${orderId} not queued: ${e instanceof Error ? e.name : 'error'}`);
    }
  }

  async sendOtp(message: { channel: OtpChannelName; to: string; code: string; purpose?: 'LOGIN' | 'EMAIL_VERIFY' }): Promise<void> {
    if (this.env.OTP_DEV_ECHO) {
      // Development only (forbidden in production by env validation).
      this.log.warn(`[dev] OTP for ${maskDestination(message.to)} via ${message.channel}: ${message.code}`);
      return;
    }
    if (!this.queue.enabled) throw new ServiceUnavailableException('Messaging is not available');
    if (message.channel === 'EMAIL' ? !this.email : !this.sms && !this.whatsapp?.canSendOtp) {
      throw new ServiceUnavailableException('Messaging is not configured');
    }

    const logRow = await this.prisma.db.notificationLog.create({
      data: { channel: message.channel, template: message.purpose === 'EMAIL_VERIFY' ? 'OTP_EMAIL_VERIFY' : 'OTP_LOGIN', status: 'QUEUED' },
      select: { id: true },
    });
    const payload: OtpPayload = { ...message, expiresAt: Date.now() + OTP_DELIVERY_WINDOW_MS };
    const job: OtpJob = {
      logId: logRow.id,
      payloadEnc: Buffer.from(this.crypto.encryptJson(payload, AAD.queuePayload)).toString('base64'),
    };
    await this.queue.instance.send(OTP_QUEUE, job);
  }
}
