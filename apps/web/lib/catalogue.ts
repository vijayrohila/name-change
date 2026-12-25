import 'server-only';
import type { BiText, DocumentItem, FormField, PricingRules, Stage } from '@naamsaathi/shared';

/**
 * Server-side reads of the public catalogue from the API. Responses are cached for 60 seconds
 * (the API caches for 60 seconds too), so page renders do not call the API on every request.
 */

export interface CatalogueItem {
  id: string;
  group: 'NAME_CHANGE' | 'LEGAL_DOCUMENTS';
  name: BiText;
  description: BiText;
  fromPricePaise: number;
  gstBps: number;
  unitLabel: BiText | null;
  needsDelivery: boolean;
}

export interface PlanInfo {
  code: string;
  name: BiText;
  pricePaise: number;
  allowsPartialPayment: boolean;
  features: { label: BiText; included: boolean }[];
  timeline: BiText;
}

export interface ServiceDetail {
  id: string;
  group: 'NAME_CHANGE' | 'LEGAL_DOCUMENTS';
  name: BiText;
  description: BiText;
  basePricePaise: number;
  gstBps: number;
  needsDelivery: boolean;
  caseTypes: { key: string; label: BiText; hint?: BiText; guardianConsent: boolean }[];
  fields: FormField[];
  stages: Stage[];
  documents: DocumentItem[];
  pricingRules: PricingRules | null;
  plans: PlanInfo[];
}

const API = (process.env['API_INTERNAL_URL'] ?? process.env['API_URL'] ?? 'http://localhost:4000').replace(/\/$/, '');

async function get<T>(path: string): Promise<T | null> {
  const res = await fetch(`${API}/api${path}`, { next: { revalidate: 60, tags: ['catalogue'] }, signal: AbortSignal.timeout(5_000) });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`Catalogue request failed (${res.status})`);
  return (await res.json()) as T;
}

export async function listServices(): Promise<CatalogueItem[]> {
  return (await get<{ items: CatalogueItem[] }>('/catalogue/services'))?.items ?? [];
}

export function getService(id: string): Promise<ServiceDetail | null> {
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(id)) return Promise.resolve(null);
  return get<ServiceDetail>(`/catalogue/services/${id}`);
}

/** Price shown on cards: "From ₹3,999 + GST" (our fee before GST). */
export const fromPrice = (s: Pick<CatalogueItem, 'fromPricePaise'>) => s.fromPricePaise;
