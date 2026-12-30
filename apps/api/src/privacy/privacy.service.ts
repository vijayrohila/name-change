import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@naamsaathi/db';
import {
  DATA_REQUEST_DUE_DAYS,
  formatCaseNo,
  MAX_OPEN_DATA_REQUESTS,
  PRIVACY_NOTICE_VERSION,
  type CreateDataRequest,
  type DataRequestListQuery,
  type MarketingConsent,
  type ProcessingConsent,
  type RespondDataRequest,
} from '@naamsaathi/shared';
import type { RequestMeta } from '../auth/session.service.js';
import { AAD, AAD_ROW, CryptoService, type Aad, type RowAad } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { lockOrder } from '../orders/progress.js';
import { decodeCursor, encodeCursor } from '../portals/cursor.js';

const DAY_MS = 86_400_000;
const OPEN_REQUEST = ['OPEN', 'IN_PROGRESS'] as const;

/**
 * DPDP rights (docs/FLOW.md 12a): consent that is as easy to withdraw as to give, access to one's
 * data, correction / erasure / nomination / grievance requests, and erasure by the team.
 */
@Injectable()
export class PrivacyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly notifications: NotificationService,
  ) {}

  // ───────────── customer: overview ─────────────

  async summary(customerId: string) {
    const db = this.prisma.db;
    const [consents, requests] = await Promise.all([
      db.consent.findMany({
        where: { userId: customerId },
        orderBy: { givenAt: 'desc' },
        take: 50,
        select: { purpose: true, noticeVersion: true, language: true, orderId: true, givenAt: true, withdrawnAt: true },
      }),
      db.dataRequest.findMany({
        where: { userId: customerId }, // index data_requests(user_id)
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: { id: true, type: true, status: true, dueAt: true, closedAt: true, responseEnc: true, createdAt: true },
      }),
    ]);
    const active = (p: string) => consents.some((c) => c.purpose === p && !c.withdrawnAt);
    return {
      noticeVersion: PRIVACY_NOTICE_VERSION,
      processing: active('PROCESSING'),
      marketing: active('MARKETING'),
      consents,
      requests: requests.map(({ responseEnc, ...r }) => ({ ...r, response: this.crypto.decryptOptional(responseEnc, AAD.dataRequestResponse) })),
    };
  }

  // ───────────── customer: consent ─────────────

  async setMarketing(customerId: string, body: MarketingConsent, meta: RequestMeta) {
    const db = this.prisma.db;
    const active = await db.consent.findFirst({ where: { userId: customerId, purpose: 'MARKETING', withdrawnAt: null }, select: { id: true } });
    if (body.give && !active) {
      if (body.noticeVersion !== PRIVACY_NOTICE_VERSION) throw this.outdated();
      await db.consent.create({ data: this.consentRow(customerId, 'MARKETING', body.language, meta), select: { id: true } });
    }
    if (!body.give && active) {
      await db.consent.updateMany({ where: { userId: customerId, purpose: 'MARKETING', withdrawnAt: null }, data: { withdrawnAt: new Date() } });
    }
    return { marketing: body.give };
  }

  async giveProcessing(customerId: string, body: ProcessingConsent, meta: RequestMeta) {
    if (body.noticeVersion !== PRIVACY_NOTICE_VERSION) throw this.outdated();
    const db = this.prisma.db;
    const active = await db.consent.findFirst({ where: { userId: customerId, purpose: 'PROCESSING', withdrawnAt: null }, select: { id: true } });
    if (!active) await db.consent.create({ data: this.consentRow(customerId, 'PROCESSING', body.language, meta), select: { id: true } });
    return { processing: true };
  }

  /**
   * Withdrawing consent to processing: work stops at once. Unpaid orders are cancelled (their
   * documents queued for deletion), paid orders go on hold, and an erasure request is opened for
   * the team (money already paid and the law's record-keeping duties need a person to decide).
   */
  async withdrawProcessing(customerId: string) {
    const db = this.prisma.db;
    const orders = await db.order.findMany({
      where: { customerId, state: { in: ['PAYMENT_PENDING', 'IN_PROGRESS', 'ON_HOLD'] } },
      select: { id: true },
    });
    return db.$transaction(async (tx) => {
      const n = await tx.consent.updateMany({ where: { userId: customerId, purpose: 'PROCESSING', withdrawnAt: null }, data: { withdrawnAt: new Date() } });
      if (n.count === 0) throw new ConflictException({ code: 'NO_ACTIVE_CONSENT', message: 'There is no consent to withdraw.' });
      await tx.consent.updateMany({ where: { userId: customerId, purpose: 'MARKETING', withdrawnAt: null }, data: { withdrawnAt: new Date() } });

      const now = new Date();
      let cancelled = 0;
      let held = 0;
      for (const { id } of orders) {
        await lockOrder(tx, id);
        const o = await tx.order.findUniqueOrThrow({ where: { id }, select: { state: true, paidPaise: true } });
        if (o.state === 'PAYMENT_PENDING' && o.paidPaise === 0) {
          await tx.order.update({ where: { id }, data: { state: 'CANCELLED', cancelledAt: now, lastActivityAt: now, version: { increment: 1 } }, select: { id: true } });
          await tx.document.updateMany({ where: { orderId: id }, data: { deleteAfter: now } });
          await tx.orderEvent.create({ data: { orderId: id, type: 'ORDER_CANCELLED', actorId: customerId, actorRole: 'CUSTOMER', params: { reason: 'CONSENT_WITHDRAWN' } }, select: { id: true } });
          cancelled++;
        } else if (o.state === 'IN_PROGRESS') {
          await tx.order.update({ where: { id }, data: { state: 'ON_HOLD', lastActivityAt: now, version: { increment: 1 } }, select: { id: true } });
          await tx.orderEvent.create({ data: { orderId: id, type: 'ORDER_ON_HOLD', actorId: customerId, actorRole: 'CUSTOMER', params: { reason: 'CONSENT_WITHDRAWN' } }, select: { id: true } });
          held++;
        }
      }

      const open = await tx.dataRequest.findFirst({ where: { userId: customerId, type: 'ERASURE', status: { in: [...OPEN_REQUEST] } }, select: { id: true } });
      const erasure =
        open ??
        (await tx.dataRequest.create({
          data: {
            userId: customerId,
            type: 'ERASURE',
            detailsEnc: this.crypto.encryptString('Consent to processing withdrawn by the customer.', AAD.dataRequestDetails),
            dueAt: new Date(now.getTime() + DATA_REQUEST_DUE_DAYS * DAY_MS),
          },
          select: { id: true },
        }));
      await tx.auditLog.create({
        data: { actorId: customerId, actorRole: 'CUSTOMER', action: 'CONSENT_WITHDRAWN', entity: 'user', entityId: customerId, metadata: { cancelled, held } },
        select: { id: true },
      });
      return { processing: false, cancelledOrders: cancelled, ordersOnHold: held, erasureRequestId: erasure.id };
    });
  }

  // ───────────── customer: requests and data access ─────────────

  async createRequest(customerId: string, body: CreateDataRequest) {
    const db = this.prisma.db;
    const open = await db.dataRequest.count({ where: { userId: customerId, status: { in: [...OPEN_REQUEST] } } });
    if (open >= MAX_OPEN_DATA_REQUESTS) {
      throw new HttpException({ code: 'TOO_MANY_OPEN_REQUESTS', message: 'Please wait for an answer to your earlier requests.' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    return db.dataRequest.create({
      data: {
        userId: customerId,
        type: body.type,
        detailsEnc: this.crypto.encryptString(body.details, AAD.dataRequestDetails),
        dueAt: new Date(Date.now() + DATA_REQUEST_DUE_DAYS * DAY_MS),
      },
      select: { id: true, type: true, status: true, dueAt: true, createdAt: true },
    });
  }

  /** Right of access: everything we hold about the customer, decrypted, in one file. Audited. */
  async exportData(customerId: string) {
    const db = this.prisma.db;
    const user = await db.user.findUniqueOrThrow({
      where: { id: customerId },
      select: { nameEnc: true, mobileEnc: true, emailEnc: true, language: true, createdAt: true, lastLoginAt: true },
    });
    const [orders, consents, requests] = await Promise.all([
      db.order.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          caseNumber: true,
          serviceId: true,
          state: true,
          stateCode: true,
          caseType: true,
          formDataEnc: true,
          deliveryAddressEnc: true,
          totalPaise: true,
          paidPaise: true,
          createdAt: true,
          documents: { orderBy: [{ docTypeKey: 'asc' }, { revision: 'asc' }], select: { docTypeKey: true, revision: true, status: true, originalNameEnc: true, createdAt: true } },
          drafts: { orderBy: [{ kind: 'asc' }, { version: 'asc' }], select: { kind: true, version: true, status: true, bodyEnc: true } },
          files: { orderBy: { createdAt: 'asc' }, select: { kind: true, createdAt: true } },
          couriers: { orderBy: { createdAt: 'asc' }, select: { direction: true, carrier: true, carrierName: true, trackingNo: true, sentOn: true, receivedAt: true } },
          payments: { where: { status: { not: 'CREATED' } }, select: { kind: true, status: true, amountPaise: true, refundedPaise: true, method: true, createdAt: true } },
        },
      }),
      db.consent.findMany({ where: { userId: customerId }, orderBy: { givenAt: 'asc' }, select: { purpose: true, noticeVersion: true, language: true, givenAt: true, withdrawnAt: true } }),
      db.dataRequest.findMany({ where: { userId: customerId }, orderBy: { createdAt: 'asc' }, select: { type: true, status: true, detailsEnc: true, responseEnc: true, createdAt: true, closedAt: true } }),
    ]);
    await db.auditLog.create({ data: { actorId: customerId, actorRole: 'CUSTOMER', action: 'DATA_EXPORTED', entity: 'user', entityId: customerId }, select: { id: true } });

    const dec = (b: Uint8Array | null, aad: Aad | RowAad) => this.crypto.decryptOptional(b, aad);
    return {
      exportedAt: new Date(),
      noticeVersion: PRIVACY_NOTICE_VERSION,
      profile: {
        name: dec(user.nameEnc, AAD_ROW.userName(customerId)),
        mobile: dec(user.mobileEnc, AAD_ROW.userMobile(customerId)),
        email: dec(user.emailEnc, AAD_ROW.userEmail(customerId)),
        language: user.language,
        memberSince: user.createdAt,
        lastLoginAt: user.lastLoginAt,
      },
      orders: orders.map((o) => ({
        caseNo: formatCaseNo(o.caseNumber),
        serviceId: o.serviceId,
        state: o.state,
        stateCode: o.stateCode,
        caseType: o.caseType,
        form: this.crypto.decryptJson(o.formDataEnc, AAD.orderForm),
        deliveryAddress: o.deliveryAddressEnc ? this.crypto.decryptJson(o.deliveryAddressEnc, AAD.orderAddress) : null,
        totalPaise: o.totalPaise,
        paidPaise: o.paidPaise,
        createdAt: o.createdAt,
        documents: o.documents.map(({ originalNameEnc, ...d }) => ({ ...d, fileName: this.crypto.decryptString(originalNameEnc, AAD.documentName) })),
        drafts: o.drafts.map(({ bodyEnc, ...d }) => ({ ...d, body: dec(bodyEnc, AAD.draftBody) })),
        finishedPapers: o.files,
        couriers: o.couriers,
        payments: o.payments,
      })),
      consents,
      requests: requests.map(({ detailsEnc, responseEnc, ...r }) => ({ ...r, details: dec(detailsEnc, AAD.dataRequestDetails), response: dec(responseEnc, AAD.dataRequestResponse) })),
    };
  }

  // ───────────── admin ─────────────

  /** Soonest due first; index data_requests(status, due_at). */
  async listRequests(q: DataRequestListQuery) {
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = await this.prisma.db.dataRequest.findMany({
      where: {
        ...(q.status && { status: q.status }),
        ...(after && { dueAt: { gte: after.createdAt }, OR: [{ dueAt: { gt: after.createdAt } }, { id: { gt: after.id } }] }),
      },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: q.limit + 1,
      select: { id: true, userId: true, type: true, status: true, dueAt: true, createdAt: true, closedAt: true },
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    const now = Date.now();
    return {
      items: page.map((r) => ({ ...r, overdue: r.status !== 'CLOSED' && r.dueAt.getTime() < now })),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.dueAt, last.id) : null,
    };
  }

  /** One request with its details (personal data): every view is audited. */
  async requestDetail(admin: { id: string }, requestId: string) {
    const r = await this.prisma.db.dataRequest.findUnique({
      where: { id: requestId },
      select: { id: true, userId: true, type: true, status: true, detailsEnc: true, responseEnc: true, dueAt: true, createdAt: true, closedAt: true, handledById: true },
    });
    if (!r) throw new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: 'Request not found.' });
    await this.prisma.db.auditLog.create({ data: { actorId: admin.id, actorRole: 'ADMIN', action: 'DATA_REQUEST_VIEWED', entity: 'data_request', entityId: requestId }, select: { id: true } });
    const { detailsEnc, responseEnc, ...rest } = r;
    return { ...rest, details: this.crypto.decryptOptional(detailsEnc, AAD.dataRequestDetails), response: this.crypto.decryptOptional(responseEnc, AAD.dataRequestResponse) };
  }

  async respond(admin: { id: string }, requestId: string, body: RespondDataRequest) {
    const db = this.prisma.db;
    const r = await db.dataRequest.findUnique({ where: { id: requestId }, select: { userId: true } });
    if (!r) throw new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: 'Request not found.' });
    const status = body.close ? 'CLOSED' : 'IN_PROGRESS';
    await db.$transaction(async (tx) => {
      const n = await tx.dataRequest.updateMany({
        where: { id: requestId, status: { in: [...OPEN_REQUEST] } },
        data: { status, responseEnc: this.crypto.encryptString(body.response, AAD.dataRequestResponse), handledById: admin.id, closedAt: body.close ? new Date() : null },
      });
      if (n.count === 0) throw new ConflictException({ code: 'REQUEST_CLOSED', message: 'This request is already closed.' });
      await tx.auditLog.create({ data: { actorId: admin.id, actorRole: 'ADMIN', action: 'DATA_REQUEST_ANSWERED', entity: 'data_request', entityId: requestId, metadata: { status } }, select: { id: true } });
    });
    await this.notifications.accountUpdate(r.userId, 'DATA_REQUEST_ANSWERED');
    return { id: requestId, status };
  }

  /**
   * Right to erasure, carried out by the team. Refused while a paid order is still open (finish
   * or cancel and refund it first). Payments stay: tax law requires the records, and they hold
   * no personal data themselves. The customer can sign up again later as a new account.
   */
  async eraseCustomer(admin: { id: string }, customerId: string) {
    const db = this.prisma.db;
    const user = await db.user.findFirst({ where: { id: customerId, role: 'CUSTOMER' }, select: { erasedAt: true } });
    if (!user) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found.' });
    if (user.erasedAt) throw new ConflictException({ code: 'ALREADY_ERASED', message: 'This customer has already been erased.' });
    const open = await db.order.findMany({ where: { customerId, state: { in: ['IN_PROGRESS', 'ON_HOLD'] } }, select: { caseNumber: true } });
    if (open.length) {
      throw new ConflictException({ code: 'OPEN_ORDERS', message: 'Complete or cancel these orders first.', caseNos: open.map((o) => formatCaseNo(o.caseNumber)) });
    }

    const now = new Date();
    const erased = (aad: (typeof AAD)[keyof typeof AAD]) => this.crypto.encryptString('[erased]', aad);
    const counts = await db.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.order.updateMany({ where: { customerId, state: 'PAYMENT_PENDING' }, data: { state: 'CANCELLED', cancelledAt: now } });
      const orders = await tx.order.updateMany({
        where: { customerId },
        data: { formDataEnc: this.crypto.encryptJson({ erased: true }, AAD.orderForm), deliveryAddressEnc: null, lastActivityAt: now },
      });
      // Files go with the next retention run (S3 delete + row delete).
      const docs = await tx.document.updateMany({ where: { order: { customerId } }, data: { originalNameEnc: erased(AAD.documentName), rejectReasonEnc: null, deleteAfter: now } });
      await tx.orderFile.updateMany({ where: { order: { customerId } }, data: { deleteAfter: now } });
      await tx.orderCourier.deleteMany({ where: { order: { customerId } } }); // a tracking number leads to the address
      await tx.draft.updateMany({ where: { order: { customerId } }, data: { bodyEnc: null, changeRequestEnc: null } });
      await tx.lawyerTask.updateMany({ where: { order: { customerId } }, data: { briefEnc: erased(AAD.taskBrief) } });
      await tx.consent.updateMany({ where: { userId: customerId }, data: { ipEnc: null, userAgentEnc: null } });
      await tx.dataRequest.updateMany({ where: { userId: customerId }, data: { detailsEnc: null } });
      await tx.dataRequest.updateMany({
        where: { userId: customerId, type: 'ERASURE', status: { in: [...OPEN_REQUEST] } },
        data: { status: 'CLOSED', closedAt: now, handledById: admin.id, responseEnc: this.crypto.encryptString('Your personal data has been erased.', AAD.dataRequestResponse) },
      });
      await tx.session.deleteMany({ where: { userId: customerId } });
      // refund reasons are free text the team typed; delivery logs are linked to the person
      await tx.refund.updateMany({ where: { payment: { order: { customerId } } }, data: { reasonEnc: null } });
      await tx.notificationLog.deleteMany({ where: { userId: customerId } });
      await tx.user.update({
        where: { id: customerId },
        data: { nameEnc: null, mobileEnc: null, mobileBidx: null, emailEnc: null, emailBidx: null, pendingEmailEnc: null, status: 'INACTIVE', erasedAt: now },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: { actorId: admin.id, actorRole: 'ADMIN', action: 'CUSTOMER_ERASED', entity: 'user', entityId: customerId, metadata: { orders: orders.count, documents: docs.count } },
        select: { id: true },
      });
      return { orders: orders.count, documents: docs.count };
    });
    return { id: customerId, erased: true, ...counts };
  }

  // ───────────── helpers ─────────────

  private consentRow(userId: string, purpose: 'PROCESSING' | 'MARKETING', language: 'EN' | 'HI', meta: RequestMeta) {
    return {
      userId,
      purpose,
      noticeVersion: PRIVACY_NOTICE_VERSION,
      language,
      ipEnc: this.crypto.encryptString(meta.ip, AAD.consentIp),
      userAgentEnc: this.crypto.encryptString(meta.userAgent, AAD.consentUserAgent),
    } as const;
  }

  private outdated() {
    return new BadRequestException({ code: 'NOTICE_OUTDATED', message: 'The privacy notice has changed. Please read it again.' });
  }
}
