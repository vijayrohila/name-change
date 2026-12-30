import type { DocumentStatus, Prisma, Role } from '@naamsaathi/db';
import { documentsForCase, stagesForPlan, type DocumentItem, type Stage } from '@naamsaathi/shared';
import type { ServiceView } from '../catalogue/catalogue.service.js';

export type Tx = Prisma.TransactionClient;
export type Actor = { id: string; role: Role } | null;

/**
 * Row lock on one order for the rest of the transaction, so two uploads or two reviews of the
 * same order run one after the other (parameterised; never string-built SQL).
 */
export async function lockOrder(tx: Tx, orderId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "orders" WHERE "id" = ${orderId}::uuid FOR UPDATE`;
}

/** Status of the newest upload of each checklist item (reads the order's few document rows once). */
export async function latestDocumentStatus(tx: Tx, orderId: string): Promise<Map<string, DocumentStatus>> {
  const rows = await tx.document.findMany({
    where: { orderId, status: { not: 'SUPERSEDED' } }, // replaced or deleted, about to be removed
    orderBy: [{ docTypeKey: 'asc' }, { revision: 'desc' }],
    select: { docTypeKey: true, status: true },
  });
  const latest = new Map<string, DocumentStatus>();
  for (const r of rows) if (!latest.has(r.docTypeKey)) latest.set(r.docTypeKey, r.status);
  return latest;
}

/** Kinds whose newest draft the customer has approved. */
export async function approvedDraftKinds(tx: Tx, orderId: string): Promise<Set<string>> {
  // index drafts(order_id, status); a handful of rows per order
  const rows = await tx.draft.findMany({
    where: { orderId },
    orderBy: [{ kind: 'asc' }, { version: 'desc' }],
    select: { kind: true, status: true },
  });
  const seen = new Set<string>();
  const approved = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.kind)) continue;
    seen.add(r.kind);
    if (r.status === 'APPROVED') approved.add(r.kind);
  }
  return approved;
}

export interface Progress {
  required: readonly DocumentItem[];
  documents: ReadonlyMap<string, DocumentStatus>;
  approvedDrafts: ReadonlySet<string>;
}

/** Is this stage's work done? Payment and manual stages are moved by their own actions. */
export function stageDone(stage: Pick<Stage, 'needs' | 'drafts'>, p: Progress): boolean {
  switch (stage.needs) {
    case 'documents':
      return p.required.every((d) => {
        const s = p.documents.get(d.key);
        return s === 'UNDER_REVIEW' || s === 'VERIFIED';
      });
    case 'verification':
      return p.required.every((d) => p.documents.get(d.key) === 'VERIFIED');
    case 'approval':
      return (stage.drafts ?? []).every((d) => p.approvedDrafts.has(d.key));
    default:
      return false;
  }
}

export async function moveStage(tx: Tx, orderId: string, from: string, to: string, index: number, actor: Actor): Promise<void> {
  await tx.order.update({
    where: { id: orderId },
    data: { stageKey: to, stageIndex: index, version: { increment: 1 }, lastActivityAt: new Date() },
    select: { id: true },
  });
  await tx.orderEvent.create({
    data: { orderId, type: 'STAGE_CHANGED', fromStage: from, toStage: to, actorId: actor?.id ?? null, actorRole: actor?.role ?? null },
    select: { id: true },
  });
}

async function orderForProgress(tx: Tx, orderId: string) {
  return tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { state: true, stageKey: true, caseType: true, plan: { select: { code: true } } },
  });
}

/**
 * Moves an IN_PROGRESS order past every stage whose work is already done (documents uploaded,
 * documents verified, drafts approved). Call inside a transaction that holds lockOrder. Returns the new stage key,
 * or null when nothing moved. Payment will call this too, for documents uploaded before paying.
 */
export async function advanceIfReady(tx: Tx, service: ServiceView, orderId: string): Promise<string | null> {
  const o = await orderForProgress(tx, orderId);
  if (o.state !== 'IN_PROGRESS') return null;
  const stages = stagesForPlan(service.config.stages, o.plan?.code ?? null);
  let i = stages.findIndex((s) => s.key === o.stageKey);
  if (i < 0) return null;
  const progress: Progress = {
    required: documentsForCase(service.config.documents, o.caseType).filter((d) => !d.optional),
    documents: await latestDocumentStatus(tx, orderId),
    approvedDrafts: await approvedDraftKinds(tx, orderId),
  };
  const from = stages[i]!.key;
  while (i < stages.length - 1 && stageDone(stages[i]!, progress)) i++;
  const to = stages[i]!.key;
  if (to === from) return null;
  await moveStage(tx, orderId, from, to, i, null);
  return to;
}

/**
 * First money received: PAYMENT_PENDING → IN_PROGRESS, the "payment" stage is done, and the order
 * moves on past anything already finished (documents uploaded before paying). Inside lockOrder.
 */
export async function startAfterPayment(tx: Tx, service: ServiceView, orderId: string): Promise<string> {
  const o = await orderForProgress(tx, orderId);
  await tx.order.update({ where: { id: orderId }, data: { state: 'IN_PROGRESS', version: { increment: 1 } }, select: { id: true } });
  const stages = stagesForPlan(service.config.stages, o.plan?.code ?? null);
  const i = stages.findIndex((s) => s.key === o.stageKey);
  let key = o.stageKey;
  if (i >= 0 && stages[i]!.needs === 'payment' && i < stages.length - 1) {
    key = stages[i + 1]!.key;
    await moveStage(tx, orderId, stages[i]!.key, key, i + 1, null);
  }
  return (await advanceIfReady(tx, service, orderId)) ?? key;
}

/**
 * After a rejection: if the order was waiting for verification, it goes back to the
 * "documents" stage before it, so the tracker shows "upload again".
 */
export async function backToDocumentsIfNeeded(tx: Tx, service: ServiceView, orderId: string, actor: Actor): Promise<string | null> {
  const o = await orderForProgress(tx, orderId);
  if (o.state !== 'IN_PROGRESS') return null;
  const stages = stagesForPlan(service.config.stages, o.plan?.code ?? null);
  const i = stages.findIndex((s) => s.key === o.stageKey);
  if (i < 0 || stages[i]!.needs !== 'verification') return null;
  for (let j = i - 1; j >= 0; j--) {
    if (stages[j]!.needs === 'documents') {
      await moveStage(tx, orderId, stages[i]!.key, stages[j]!.key, j, actor);
      return stages[j]!.key;
    }
  }
  return null;
}
