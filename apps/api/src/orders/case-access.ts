import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@naamsaathi/db';
import type { NotificationService } from '../messaging/notification.service.js';

/** Statuses in which an order "has a lawyer": nobody else can be given it, the admin does not act on it. */
export const WITH_LAWYER = ['NEW', 'ACCEPTED'] as const;

/** The customer still agrees to the processing of their data (index consents_active_idx). */
export const consented = { customer: { consents: { some: { purpose: 'PROCESSING', withdrawnAt: null } } } } satisfies Prisma.OrderWhereInput;

/**
 * Refuses new personal data (a document, an address, courier details) from a customer who has
 * withdrawn consent. They can still read, delete and download, and can give consent again.
 */
export async function assertConsent(db: Prisma.TransactionClient, customerId: string): Promise<void> {
  const c = await db.consent.findFirst({ where: { userId: customerId, purpose: 'PROCESSING', withdrawnAt: null }, select: { id: true } });
  if (!c) throw new ForbiddenException({ code: 'CONSENT_REQUIRED', message: 'You have withdrawn your consent. Give it again under My orders → Privacy and consent to continue.' });
}

/**
 * The ownership filter for everything a lawyer does or sees on an order: they were given it and
 * have accepted it. It ends when the admin takes the case back, and when the order closes. It is
 * shut while the customer has withdrawn their consent (DPDP): nothing can be read or changed.
 * Goes into the query itself, so someone else's order looks exactly like a missing one.
 */
export const caseOf = (lawyerId: string) => ({ lawyerTasks: { some: { lawyerId, workType: 'CASE', status: 'ACCEPTED' } }, ...consented }) satisfies Prisma.OrderWhereInput;

/** Throws 404 unless this lawyer is working on the order. Call inside the transaction that changes it. */
export async function assertCaseOf(db: Prisma.TransactionClient, lawyerId: string, orderId: string): Promise<void> {
  // index lawyer_tasks(order_id)
  const ok = await db.order.findFirst({ where: { id: orderId, ...caseOf(lawyerId) }, select: { id: true } });
  if (!ok) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
}

/** The order is finished or cancelled: the lawyer's part ends and their fee waits for the admin. */
export async function closeCase(tx: Prisma.TransactionClient, orderId: string, now: Date): Promise<void> {
  await tx.lawyerTask.updateMany({ where: { orderId, workType: 'CASE', status: 'ACCEPTED' }, data: { status: 'SUBMITTED', submittedAt: now } });
}

/** Email to the lawyer: the customer did something and the case waits for them. Never throws. */
export async function tellCaseLawyer(db: PrismaClient, notifications: Pick<NotificationService, 'accountUpdate'>, orderId: string): Promise<void> {
  const t = await db.lawyerTask.findFirst({ where: { orderId, workType: 'CASE', status: 'ACCEPTED' }, select: { lawyerId: true, order: { select: { caseNumber: true } } } }).catch(() => null);
  if (t) await notifications.accountUpdate(t.lawyerId, 'CASE_NEEDS_YOU', t.order.caseNumber);
}
