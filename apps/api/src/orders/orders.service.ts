import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import type { OrderState, Prisma } from '@naamsaathi/db';
import {
  ADDRESS_STAGES,
  FINISHED_FILES,
  OPEN_ORDER_STATES,
  type FinishedFileKind,
  buildFormValidator,
  computePrice,
  documentsForCase,
  draftKindsForPlan,
  emailSchema,
  formatCaseNo,
  maskContactDetails,
  mobileSchema,
  parseCaseNo,
  paymentOptions,
  PRIVACY_NOTICE_VERSION,
  type OrderStateName,
  PriceError,
  stagesForPlan,
  type AdminOrderListQuery,
  type CreateOrder,
  type DeliveryAddress,
  type FormAnswers,
} from '@naamsaathi/shared';
import type { RequestMeta } from '../auth/session.service.js';
import { CatalogueService, type ServiceView } from '../catalogue/catalogue.service.js';
import { AAD, AAD_ROW, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { afterCursor, decodeCursor, encodeCursor } from '../portals/cursor.js';
import { NotificationService } from '../messaging/notification.service.js';
import { COURIER_SELECT, presentCourier } from './couriers.service.js';
import { assertConsent, caseOf, tellCaseLawyer, WITH_LAWYER } from './case-access.js';

/** Unpaid orders one customer may keep open (stops abuse of the order and upload endpoints). */
const MAX_UNPAID_ORDERS = 10;

const bad = (code: string, message: string, extra: Record<string, unknown> = {}) => new BadRequestException({ code, message, ...extra });

/** Paid, open and nobody has it: the admin's main job. Index orders(state, created_at, id), then lawyer_tasks(order_id). */
export const NEEDS_LAWYER = { state: { in: ['IN_PROGRESS', 'ON_HOLD'] }, lawyerTasks: { none: { workType: 'CASE', status: { in: [...WITH_LAWYER] } } } } satisfies Prisma.OrderWhereInput;
/** Cancelled with the customer's money still here: only the admin refunds. */
export const NEEDS_REFUND = { state: 'CANCELLED', paidPaise: { gt: 0 } } satisfies Prisma.OrderWhereInput;

/** Columns needed to show one order. Documents and events come in two extra indexed queries, not N+1. */
const DETAIL_SELECT = {
  id: true,
  caseNumber: true,
  customerId: true,
  serviceId: true,
  state: true,
  stageKey: true,
  caseType: true,
  stateCode: true,
  formDataEnc: true,
  deliveryMode: true,
  deliveryAddressEnc: true,
  totalPaise: true,
  gstPaise: true,
  govtFeePaise: true,
  paidPaise: true,
  createdAt: true,
  lastActivityAt: true,
  plan: { select: { code: true, nameEn: true, nameHi: true, allowsPartialPayment: true } },
  service: { select: { allowsPartialPayment: true } },
  payments: {
    orderBy: { createdAt: 'asc' },
    where: { status: { not: 'CREATED' } },
    select: { id: true, kind: true, status: true, amountPaise: true, refundedPaise: true, method: true, appliedToOrder: true, createdAt: true },
  },
  drafts: {
    orderBy: [{ kind: 'asc' }, { version: 'desc' }],
    select: { id: true, kind: true, version: true, status: true, bodyEnc: true, changeRequestEnc: true, createdAt: true, approvedAt: true },
  },
  couriers: { orderBy: { createdAt: 'asc' }, select: COURIER_SELECT },
  files: { orderBy: { createdAt: 'asc' }, select: { id: true, kind: true, mimeType: true, sizeBytes: true, createdAt: true, deleteAfter: true } },
  documents: {
    where: { status: { not: 'SUPERSEDED' } }, // replaced or deleted, about to be removed
    orderBy: [{ docTypeKey: 'asc' }, { revision: 'desc' }],
    select: { id: true, docTypeKey: true, revision: true, status: true, mimeType: true, sizeBytes: true, originalNameEnc: true, rejectReasonEnc: true, createdAt: true, verifiedAt: true },
  },
} satisfies Prisma.OrderSelect;

type DetailRow = Prisma.OrderGetPayload<{ select: typeof DETAIL_SELECT }>;

interface StoredForm {
  answers: FormAnswers;
  units: number;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly catalogue: CatalogueService,
    private readonly notifications: NotificationService,
  ) {}

  // ───────────── customer: place an order ─────────────

  async create(customerId: string, body: CreateOrder, meta: RequestMeta) {
    const service = await this.catalogue.get(body.serviceId);
    if (!service) throw new NotFoundException({ code: 'SERVICE_NOT_FOUND', message: 'This service is not available.' });
    const { formSchema, pricingRules } = service.config;

    // Plan: required exactly when the service has plans.
    const plan = body.planCode ? service.plans.find((p) => p.code === body.planCode) : undefined;
    if (service.plans.length && !plan) throw bad('PLAN_REQUIRED', 'Choose one of the plans.');
    if (!service.plans.length && body.planCode) throw bad('PLAN_NOT_ALLOWED', 'This service has no plans.');

    // Case type: required exactly when the service has case types.
    const caseType = body.caseType ? formSchema.caseTypes?.find((c) => c.key === body.caseType) : undefined;
    if (formSchema.caseTypes && !caseType) throw bad('CASE_TYPE_REQUIRED', 'Choose the reason for the name change.');
    if (!formSchema.caseTypes && body.caseType) throw bad('CASE_TYPE_NOT_ALLOWED', 'This service has no case types.');

    // Minor's case: separate, explicit parent or guardian consent (DPDP Act s.9).
    const needsGuardian = caseType?.guardianConsent ?? false;
    if (needsGuardian && !body.guardianConsent) throw bad('GUARDIAN_CONSENT_REQUIRED', 'Please confirm that you are the parent or lawful guardian.');
    if (!needsGuardian && body.guardianConsent) throw bad('GUARDIAN_CONSENT_NOT_ALLOWED', 'Guardian consent is only for a minor.');

    // Answers: checked against this service's own form. Field names only in errors, never values.
    const parsed = buildFormValidator(formSchema.fields).safeParse(body.answers);
    if (!parsed.success) {
      throw bad('INVALID_ANSWERS', 'Please check the highlighted fields.', {
        fields: parsed.error.issues.map((i) => ({ field: i.path.join('.') || null, message: i.message })),
      });
    }
    const answers = parsed.data;

    if (service.needsDelivery && !body.delivery) throw bad('DELIVERY_REQUIRED', 'Enter the delivery address.');
    if (!service.needsDelivery && body.delivery) throw bad('DELIVERY_NOT_ALLOWED', 'This service has no delivery.');

    // Price: always computed here, never taken from the client.
    let price;
    try {
      price = computePrice({ unitPricePaise: plan?.pricePaise ?? service.basePricePaise, gstBps: service.gstBps, rules: pricingRules, answers });
    } catch (e) {
      if (e instanceof PriceError) throw bad('INVALID_QUANTITY', e.message);
      throw e;
    }

    const db = this.prisma.db;
    const [customer, unpaid] = await Promise.all([
      db.user.findUniqueOrThrow({
        where: { id: customerId },
        select: {
          language: true,
          // index consents_active_idx (user_id, purpose) WHERE withdrawn_at IS NULL
          consents: { where: { purpose: 'PROCESSING', withdrawnAt: null }, select: { id: true }, take: 1 },
        },
      }),
      // index orders(customer_id, created_at DESC); a customer has few rows
      db.order.count({ where: { customerId, state: 'PAYMENT_PENDING' } }),
    ]);
    if (!customer.consents.length) {
      throw new ForbiddenException({ code: 'CONSENT_REQUIRED', message: 'Please accept the privacy notice to place an order.' });
    }
    if (unpaid >= MAX_UNPAID_ORDERS) {
      throw new HttpException({ code: 'TOO_MANY_UNPAID_ORDERS', message: 'Please pay for or cancel an earlier order first.' }, HttpStatus.TOO_MANY_REQUESTS);
    }

    const stages = stagesForPlan(service.config.stages, plan?.code ?? null);
    const stored: StoredForm = { answers, units: price.units };

    const order = await db.$transaction(async (tx) => {
      const o = await tx.order.create({
        data: {
          customerId,
          serviceId: service.id,
          planId: plan?.id ?? null,
          caseType: caseType?.key ?? null,
          stateCode: body.stateCode,
          stageKey: stages[0]!.key,
          stageIndex: 0,
          formDataEnc: this.crypto.encryptJson(stored, AAD.orderForm),
          deliveryMode: service.needsDelivery ? 'COURIER' : null,
          deliveryAddressEnc: body.delivery ? this.crypto.encryptJson(body.delivery, AAD.orderAddress) : null,
          gstBps: service.gstBps,
          totalPaise: price.totalPaise,
          gstPaise: price.gstPaise,
          govtFeePaise: price.govtFeePaise,
        },
        select: { id: true, caseNumber: true, state: true, stageKey: true, createdAt: true },
      });
      await tx.orderEvent.create({
        data: { orderId: o.id, type: 'ORDER_CREATED', actorId: customerId, actorRole: 'CUSTOMER', params: { serviceId: service.id, planCode: plan?.code ?? null } },
        select: { id: true },
      });
      if (needsGuardian) {
        await tx.consent.create({
          data: {
            userId: customerId,
            purpose: 'GUARDIAN',
            noticeVersion: PRIVACY_NOTICE_VERSION,
            language: customer.language,
            orderId: o.id,
            ipEnc: this.crypto.encryptString(meta.ip, AAD.consentIp),
            userAgentEnc: this.crypto.encryptString(meta.userAgent, AAD.consentUserAgent),
          },
          select: { id: true },
        });
      }
      return o;
    });

    return {
      id: order.id,
      caseNo: formatCaseNo(order.caseNumber),
      state: order.state,
      stageKey: order.stageKey,
      price,
      createdAt: order.createdAt,
    };
  }

  // ───────────── customer: one order ─────────────

  /** Unique index on case_number; the customer filter keeps someone else's case invisible. */
  findByCaseNumber(customerId: string, caseNumber: number) {
    return this.prisma.db.order.findFirst({ where: { caseNumber, customerId }, select: { id: true } });
  }

  async detailForCustomer(customerId: string, orderId: string) {
    // The ownership filter is part of the query: someone else's order looks exactly like a missing one.
    const row = await this.prisma.db.order.findFirst({
      where: { id: orderId, customerId },
      select: {
        ...DETAIL_SELECT,
        events: this.eventsSelect(true),
        // the advocate who has accepted the case (still shown once it is closed); an offer nobody has accepted is not
        lawyerTasks: { where: { workType: 'CASE', status: { in: ['ACCEPTED', 'SUBMITTED', 'APPROVED'] } }, orderBy: { createdAt: 'desc' }, take: 1, select: { lawyerId: true, lawyer: { select: { user: { select: { nameEnc: true } } } } } },
      },
    });
    if (!row) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    const [t] = row.lawyerTasks;
    // the name only: no phone, email or city of the lawyer
    return { ...(await this.present(row, row.events, 'customer')), lawyerName: t ? this.crypto.decryptOptional(t.lawyer.user.nameEnc, AAD_ROW.userName(t.lawyerId)) : null };
  }

  /** The customer gives or changes the address papers are collected from or sent to. Stored encrypted. */
  async setDelivery(customerId: string, orderId: string, address: DeliveryAddress) {
    const db = this.prisma.db;
    const o = await db.order.findFirst({ where: { id: orderId, customerId }, select: { state: true, stageKey: true, serviceId: true, plan: { select: { code: true } } } });
    if (!o) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    await assertConsent(db, customerId);
    const service = await this.catalogue.get(o.serviceId, { includeInactive: true });
    const stages = service ? stagesForPlan(service.config.stages, o.plan?.code ?? null) : [];
    if (!stages.some((s) => ADDRESS_STAGES.includes(s.key))) throw bad('DELIVERY_NOT_ALLOWED', 'This service has no delivery.');
    const n = await db.order.updateMany({
      where: { id: orderId, customerId, state: { in: [...OPEN_ORDER_STATES] } },
      data: { deliveryMode: 'COURIER', deliveryAddressEnc: this.crypto.encryptJson(address, AAD.orderAddress), lastActivityAt: new Date() },
    });
    if (!n.count) throw new ConflictException({ code: 'ORDER_CLOSED', message: 'This order is closed.' });
    // the address itself is never on the timeline
    await db.orderEvent.create({ data: { orderId, type: 'ADDRESS_SAVED', actorId: customerId, actorRole: 'CUSTOMER' }, select: { id: true } });
    if (ADDRESS_STAGES.includes(o.stageKey)) await tellCaseLawyer(db, this.notifications, orderId);
    return { saved: true };
  }

  // ───────────── admin ─────────────

  /**
   * The admin's search box: an exact mobile or email finds that customer's orders through the
   * blind index (nothing is decrypted, no partial matching on personal data); otherwise a case
   * number. `null` means nothing can match; `{}` means no search.
   * Indexes: users_mobile_bidx_key / users_email_bidx_key, then orders (customer_id, created_at) or the unique case_number.
   */
  async searchFilter(text: string | undefined): Promise<Prisma.OrderWhereInput | null> {
    if (!text) return {};
    const mobile = mobileSchema.safeParse(text);
    const email = mobile.success ? null : emailSchema.safeParse(text);
    if (mobile.success || email?.success) {
      const where = mobile.success ? { mobileBidx: this.crypto.blindIndex('mobile', mobile.data) } : { emailBidx: this.crypto.blindIndex('email', email!.data!) };
      const user = await this.prisma.db.user.findUnique({ where, select: { id: true, role: true } });
      return user?.role === 'CUSTOMER' ? { customerId: user.id } : null;
    }
    const n = parseCaseNo(text);
    return n ? { caseNumber: n } : null;
  }

  /**
   * Names to show in lists instead of codes (service, plan, current step), from the catalogue
   * cache: no extra query per row.
   */
  async listNames(rows: { serviceId: string; planCode: string | null; stageKey: string }[]) {
    const views = new Map<string, ServiceView | undefined>();
    for (const id of new Set(rows.map((r) => r.serviceId))) views.set(id, await this.catalogue.get(id, { includeInactive: true }));
    const human = (k: string) => k.charAt(0) + k.slice(1).replace(/_/g, ' ').toLowerCase();
    return (r: { serviceId: string; planCode: string | null; stageKey: string }) => {
      const v = views.get(r.serviceId);
      return {
        serviceName: v?.name.en ?? r.serviceId,
        planName: r.planCode ? (v?.plans.find((p) => p.code === r.planCode)?.name.en ?? human(r.planCode)) : null,
        stageLabel: v?.config.stages.find((st) => st.key === r.stageKey)?.label.en ?? human(r.stageKey),
      };
    };
  }

  /** Orders per state, one GROUP BY on the state index (orders_state_created_at_id_idx). */
  async countsForAdmin() {
    const rows = await this.prisma.db.order.groupBy({ by: ['state'], _count: { _all: true } });
    const byState = Object.fromEntries(rows.map((r) => [r.state, r._count._all])) as Record<string, number>;
    return { all: rows.reduce((n, r) => n + r._count._all, 0), byState };
  }

  /** Newest first, all or one state. Keyset on (created_at, id): indexes orders_created_at_id_idx / orders_state_created_at_id_idx. */
  async listForAdmin(q: AdminOrderListQuery) {
    const found = await this.searchFilter(q.q);
    if (found === null) return { items: [], nextCursor: null };
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = await this.prisma.db.order.findMany({
      where: {
        ...found,
        ...(q.state && { state: q.state as OrderState }),
        ...(q.needs === 'lawyer' && NEEDS_LAWYER),
        ...(q.needs === 'refund' && NEEDS_REFUND),
        ...(q.needs === 'fee' && { lawyerTasks: { some: { workType: 'CASE', status: 'SUBMITTED' } } }),
        ...(after && afterCursor(after, 'desc')),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      select: {
        id: true,
        caseNumber: true,
        serviceId: true,
        state: true,
        stageKey: true,
        stateCode: true,
        totalPaise: true,
        paidPaise: true,
        lastActivityAt: true,
        createdAt: true,
        plan: { select: { code: true } },
        // who has the case now (at most one row per order)
        lawyerTasks: { where: { workType: 'CASE', status: { in: ['NEW', 'ACCEPTED', 'SUBMITTED', 'APPROVED'] } }, take: 1, orderBy: { createdAt: 'desc' }, select: { status: true, lawyerId: true, lawyer: { select: { user: { select: { nameEnc: true } } } } } },
      },
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    const names = await this.listNames(page.map((o) => ({ serviceId: o.serviceId, planCode: o.plan?.code ?? null, stageKey: o.stageKey })));
    return {
      items: page.map((o) => ({
        id: o.id,
        caseNo: formatCaseNo(o.caseNumber),
        serviceId: o.serviceId,
        planCode: o.plan?.code ?? null,
        ...names({ serviceId: o.serviceId, planCode: o.plan?.code ?? null, stageKey: o.stageKey }),
        state: o.state,
        stageKey: o.stageKey,
        stateCode: o.stateCode,
        totalPaise: o.totalPaise,
        paidPaise: o.paidPaise,
        lastActivityAt: o.lastActivityAt,
        createdAt: o.createdAt,
        lawyer: o.lawyerTasks[0] ? { name: this.crypto.decryptOptional(o.lawyerTasks[0].lawyer.user.nameEnc, AAD_ROW.userName(o.lawyerTasks[0].lawyerId)), status: o.lawyerTasks[0].status } : null,
      })),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  /** Full case for the team, with the customer's contact details. Every view is audited. */
  async detailForAdmin(admin: { id: string }, orderId: string) {
    const db = this.prisma.db;
    const row = await db.order.findUnique({
      where: { id: orderId },
      select: {
        ...DETAIL_SELECT,
        events: this.eventsSelect(false),
        customer: { select: { nameEnc: true, mobileEnc: true, emailEnc: true, language: true } },
      },
    });
    if (!row) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    await db.auditLog.create({
      data: { actorId: admin.id, actorRole: 'ADMIN', action: 'ORDER_VIEWED', entity: 'order', entityId: orderId },
      select: { id: true },
    });
    const c = row.customer;
    return {
      ...(await this.present(row, row.events, 'admin')),
      customer: {
        id: row.customerId,
        name: this.crypto.decryptOptional(c.nameEnc, AAD_ROW.userName(row.customerId)),
        mobile: this.crypto.decryptOptional(c.mobileEnc, AAD_ROW.userMobile(row.customerId)),
        email: this.crypto.decryptOptional(c.emailEnc, AAD_ROW.userEmail(row.customerId)),
        language: c.language,
      },
    };
  }

  // ───────────── the case's lawyer ─────────────

  /**
   * The case for the lawyer working on it: answers, documents, drafts and steps. Its own shape, so
   * nothing slips in: no email, amounts or uploaded file names; the delivery address and mobile only at
   * a step that collects or sends papers (ADDRESS_STAGES), and any
   * number or email a customer typed into their answers is blanked. Every view is audited.
   */
  async detailForLawyer(lawyerId: string, orderId: string) {
    const db = this.prisma.db;
    const row = await db.order.findFirst({ where: { id: orderId, ...caseOf(lawyerId) }, select: { ...DETAIL_SELECT, events: this.eventsSelect(true), customer: { select: { mobileEnc: true } } } });
    if (!row) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    // the only step where a lawyer gets the address and mobile: a courier needs both
    const contactShown = ADDRESS_STAGES.includes(row.stageKey) && row.deliveryAddressEnc !== null;
    await db.auditLog.create({ data: { actorId: lawyerId, actorRole: 'LAWYER', action: 'ORDER_VIEWED', entity: 'order', entityId: orderId, ...(contactShown && { metadata: { contactShown } }) }, select: { id: true } });
    const v = await this.present(row, row.events, 'lawyer');
    const service = await this.catalogue.get(row.serviceId, { includeInactive: true });
    const needs = new Map((service?.config.stages ?? []).map((s) => [s.key, s.needs ?? null]));
    const mask = (x: unknown): unknown => (typeof x === 'string' ? maskContactDetails(x) : Array.isArray(x) ? x.map(mask) : x);
    return {
      id: v.id,
      caseNo: v.caseNo,
      service: v.service,
      plan: v.plan,
      state: v.state,
      caseType: v.caseType,
      stateCode: v.stateCode,
      createdAt: v.createdAt,
      /** at a step that collects or sends papers: where to; null = the customer has not given it yet */
      ...(ADDRESS_STAGES.includes(row.stageKey) && { delivery: v.delivery
          ? { ...Object.fromEntries(Object.entries(v.delivery.address).map(([k, a]) => [k, a && maskContactDetails(a)])), mobile: this.crypto.decryptOptional(row.customer.mobileEnc, AAD_ROW.userMobile(row.customerId)) }
          : null }),
      files: v.files,
      couriers: v.couriers,
      /** the last step cannot be finished before the customer has paid in full */
      balanceDue: row.paidPaise < row.totalPaise,
      answers: Object.fromEntries(Object.entries(v.answers).map(([k, a]) => [k, mask(a)])),
      stages: v.stages.map((s) => ({ ...s, needs: needs.get(s.key) ?? null })),
      documents: v.documents.map((d) => ({ ...d, uploads: d.uploads.map(({ fileName: _private, ...u }) => u) })),
      drafts: v.drafts.map((d) => ({ kind: d.kind, label: d.label, status: d.status, latest: d.latest && { ...d.latest, changeRequest: d.latest.changeRequest && maskContactDetails(d.latest.changeRequest) } })),
      timeline: v.timeline.filter((e) => !/^(PAYMENT|REFUND)/.test(e.type)),
    };
  }

  // ───────────── shared presentation ─────────────

  private eventsSelect(publicOnly: boolean) {
    return {
      ...(publicOnly && { where: { isPublic: true } }),
      orderBy: { createdAt: 'asc' as const },
      take: 200,
      select: { type: true, fromStage: true, toStage: true, actorRole: true, params: true, createdAt: true },
    };
  }

  private async present(
    row: DetailRow,
    events: { type: string; fromStage: string | null; toStage: string | null; actorRole: string | null; params: unknown; createdAt: Date }[],
    audience: 'customer' | 'lawyer' | 'admin',
  ) {
    const service: ServiceView | undefined = await this.catalogue.get(row.serviceId, { includeInactive: true });
    const stages = service ? stagesForPlan(service.config.stages, row.plan?.code ?? null) : [];
    const current = stages.findIndex((s) => s.key === row.stageKey);
    const paid = row.state !== 'PAYMENT_PENDING';
    const checklist = service ? documentsForCase(service.config.documents, row.caseType) : [];
    const form = this.crypto.decryptJson<StoredForm>(row.formDataEnc, AAD.orderForm);

    return {
      id: row.id,
      caseNo: formatCaseNo(row.caseNumber),
      service: service ? { id: service.id, name: service.name } : { id: row.serviceId, name: null },
      plan: row.plan ? { code: row.plan.code, name: { en: row.plan.nameEn, hi: row.plan.nameHi } } : null,
      state: row.state,
      caseType: row.caseType,
      stateCode: row.stateCode,
      answers: form.answers,
      delivery: row.deliveryAddressEnc
        ? { mode: row.deliveryMode, address: this.crypto.decryptJson<DeliveryAddress>(row.deliveryAddressEnc, AAD.orderAddress) }
        : null,
      /** this order has a step that collects or sends papers, so an address is needed */
      needsAddress: stages.some((s) => ADDRESS_STAGES.includes(s.key)),
      couriers: row.couriers.map(presentCourier),
      files: row.files
        .filter((f) => !f.deleteAfter || f.deleteAfter.getTime() > Date.now())
        .map((f) => ({ id: f.id, kind: f.kind, label: FINISHED_FILES[f.kind as FinishedFileKind] ?? FINISHED_FILES.OTHER, mimeType: f.mimeType, sizeBytes: f.sizeBytes, at: f.createdAt, until: f.deleteAfter })),
      price: {
        units: form.units,
        servicePaise: row.totalPaise - row.gstPaise - (row.govtFeePaise ?? 0),
        gstPaise: row.gstPaise,
        govtFeePaise: row.govtFeePaise,
        govtFeeNote: service?.config.pricingRules?.govtFeeNote ?? null,
        totalPaise: row.totalPaise,
        paidPaise: row.paidPaise,
      },
      // What can be paid now (same rule the payment endpoint uses).
      payNow: paymentOptions({
        state: row.state as OrderStateName,
        totalPaise: row.totalPaise,
        paidPaise: row.paidPaise,
        allowsPartialPayment: row.plan?.allowsPartialPayment ?? row.service.allowsPartialPayment,
      }),
      payments: row.payments.map((p) => ({
        id: p.id,
        kind: p.kind,
        status: p.status,
        amountPaise: p.amountPaise,
        refundedPaise: p.refundedPaise,
        method: p.method,
        ...(audience === 'admin' && { appliedToOrder: p.appliedToOrder }),
        at: p.createdAt,
      })),
      // Tracker: a stage is done when the order has moved past it (the first stage when paid).
      stages: stages.map((s, i) => ({
        key: s.key,
        label: s.label,
        status:
          row.state === 'COMPLETED' || i < current || (i === current && i === 0 && paid) ? 'done' : i === current ? 'current' : 'upcoming',
      })),
      documents: checklist.map((item) => {
        const uploads = row.documents.filter((d) => d.docTypeKey === item.key);
        return {
          key: item.key,
          label: item.label,
          hint: item.hint ?? null,
          optional: item.optional,
          status: uploads[0]?.status ?? 'MISSING',
          uploads: uploads.map((d) => ({
            id: d.id,
            revision: d.revision,
            status: d.status,
            mimeType: d.mimeType,
            sizeBytes: d.sizeBytes,
            fileName: this.crypto.decryptString(d.originalNameEnc, AAD.documentName),
            rejectReason: this.crypto.decryptOptional(d.rejectReasonEnc, AAD.documentRejectReason),
            uploadedAt: d.createdAt,
            reviewedAt: d.verifiedAt,
          })),
        };
      }),
      // Each draft kind: the newest version with its text; older versions as history only.
      drafts: (service ? draftKindsForPlan(service.config.stages, row.plan?.code ?? null) : []).map((k) => {
        const versions = row.drafts.filter((d) => d.kind === k.key);
        const latest = versions[0];
        return {
          kind: k.key,
          label: k.label,
          status: latest?.status ?? 'NOT_READY',
          latest: latest
            ? {
                id: latest.id,
                version: latest.version,
                status: latest.status,
                body: latest.bodyEnc ? this.crypto.decryptString(latest.bodyEnc, AAD.draftBody) : null,
                changeRequest: this.crypto.decryptOptional(latest.changeRequestEnc, AAD.draftChangeRequest),
                createdAt: latest.createdAt,
                approvedAt: latest.approvedAt,
              }
            : null,
          history: versions.slice(1).map((d) => ({
            version: d.version,
            status: d.status,
            changeRequest: this.crypto.decryptOptional(d.changeRequestEnc, AAD.draftChangeRequest),
            createdAt: d.createdAt,
          })),
        };
      }),
      timeline: events.map((e) => ({
        type: e.type,
        fromStage: e.fromStage,
        toStage: e.toStage,
        params: e.params,
        ...(audience === 'admin' && { actorRole: e.actorRole }),
        at: e.createdAt,
      })),
      createdAt: row.createdAt,
      lastActivityAt: row.lastActivityAt,
    };
  }
}
