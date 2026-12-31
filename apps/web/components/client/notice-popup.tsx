'use client';

import { useAlert } from '@naamsaathi/ui/staff/confirm';
import { useCallback } from 'react';
import type { Dictionary } from '@/lib/dictionaries';
import type { ApiResult } from './api-context';

export type Notice = { kind: 'ok' | 'bad' | 'warn'; text: string } | null;

/**
 * The result of something the customer did, shown in the SweetAlert-like popup
 * (success / error / note) instead of a line in the page. `null` shows nothing.
 */
export function useNoticePopup(t: Dictionary): (n: Notice) => void {
  const alert = useAlert();
  return useCallback(
    (n: Notice) => {
      if (!n) return;
      void alert({
        title: n.kind === 'ok' ? t.popOk : n.kind === 'bad' ? t.popBad : t.popWarn,
        text: n.text,
        tone: n.kind === 'ok' ? 'success' : n.kind === 'bad' ? 'error' : 'info',
        okLabel: t.okBtn,
      });
    },
    [alert, t],
  );
}

/** A plain-language reason for a failed call: a known cause where there is one, else the general line. */
export function failText(t: Dictionary, r: ApiResult<unknown>): string {
  if (r.ok) return '';
  if (r.code === 'STORAGE_UNAVAILABLE') return t.uploadsOff;
  if (r.code === 'CONSENT_REQUIRED') return t.eConsGone;
  if (r.code === 'PAYMENTS_UNAVAILABLE') return t.paymentsOff;
  if (r.code === 'FILE_TYPE_NOT_ALLOWED') return t.fileType;
  if (r.code === 'FILE_TOO_LARGE') return t.tBig;
  if (r.status === 429) return t.tooMany;
  return t.errorP;
}
