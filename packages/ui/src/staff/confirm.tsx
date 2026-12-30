'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

/**
 * One confirmation popup for the staff panels (SweetAlert-like look), built on the browser's own
 * modal <dialog>: focus stays inside, Esc and a click on the backdrop cancel, and focus returns
 * to the button that opened it. No third-party script or injected <style>, so the strict CSP holds.
 *
 *   const confirm = useConfirm();
 *   if (!(await confirm({ title: 'Switch off Rakesh Mehta?', text: '…', confirmLabel: 'Yes, switch off', tone: 'danger' }))) return;
 */

export type ConfirmTone = 'danger' | 'warning' | 'question' | 'success' | 'error' | 'info';

export interface ConfirmOptions {
  title: string;
  text?: React.ReactNode;
  /** the button that goes ahead, e.g. "Yes, switch off" */
  confirmLabel?: string;
  /** null: no Cancel button (a plain message, see useAlert) */
  cancelLabel?: string | null;
  /** danger: red button, the focus starts on Cancel (a stray Enter never destroys anything) */
  tone?: ConfirmTone;
}

type Ask = (o: ConfirmOptions | string) => Promise<boolean>;

const Ctx = createContext<Ask | null>(null);

/** Ask before a risky change; resolves true only when the person confirms. */
export function useConfirm(): Ask {
  const ask = useContext(Ctx);
  if (!ask) throw new Error('useConfirm outside ConfirmProvider');
  return ask;
}

export interface AlertOptions {
  title: string;
  text?: React.ReactNode;
  tone?: 'success' | 'error' | 'info' | 'warning';
  /** the only button, "OK" by default */
  okLabel?: string;
}

/**
 * A message in the same popup, with one button: the result of something the person did.
 *   const alert = useAlert();
 *   void alert({ title: 'Uploaded', text: 'We will check it soon.', tone: 'success' });
 */
export function useAlert(): (o: AlertOptions) => Promise<void> {
  const ask = useConfirm();
  return useCallback(
    async (o: AlertOptions) => {
      await ask({ title: o.title, text: o.text, tone: o.tone ?? 'info', confirmLabel: o.okLabel ?? 'OK', cancelLabel: null });
    },
    [ask],
  );
}

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState<(ConfirmOptions & { tone: ConfirmTone }) | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const ask = useCallback<Ask>((o) => {
    // a second question while one is open answers the first with "no"
    resolver.current?.(false);
    const opts = typeof o === 'string' ? { title: o } : o;
    setOpen({ ...opts, tone: opts.tone ?? 'warning' });
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const close = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOpen(null);
  }, []);

  return (
    <Ctx.Provider value={ask}>
      {children}
      {open ? <ConfirmDialog o={open} close={close} /> : null}
    </Ctx.Provider>
  );
}

const ICON: Record<ConfirmTone, string> = { danger: '!', warning: '!', question: '?', success: '✓', error: '✕', info: 'i' };

function ConfirmDialog({ o, close }: { o: ConfirmOptions & { tone: ConfirmTone }; close: (ok: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const opener = document.activeElement as HTMLElement | null;
    d.showModal();
    (o.tone === 'danger' && cancelRef.current ? cancelRef : okRef).current?.focus();
    return () => {
      if (d.open) d.close();
      opener?.focus?.();
    };
  }, [o]);

  return (
    <dialog
      ref={ref}
      className={`swal swal-${o.tone}`}
      role={o.tone === 'error' || o.tone === 'danger' ? 'alertdialog' : undefined}
      aria-labelledby="swal-title"
      aria-describedby={o.text ? 'swal-text' : undefined}
      // Esc
      onCancel={(e) => {
        e.preventDefault();
        close(false);
      }}
      // a click on the backdrop (outside the box) cancels
      onMouseDown={(e) => {
        if (e.target === ref.current) close(false);
      }}
    >
      <div className="swal-box">
        <span className="swal-icon" aria-hidden>
          {ICON[o.tone]}
        </span>
        <h2 id="swal-title" className="swal-title">
          {o.title}
        </h2>
        {o.text ? (
          <div id="swal-text" className="swal-text">
            {o.text}
          </div>
        ) : null}
        <div className="swal-actions">
          {o.cancelLabel !== null ? (
            <button ref={cancelRef} type="button" className="btn light swal-cancel" disabled={busy} onClick={() => close(false)}>
              {o.cancelLabel ?? 'Cancel'}
            </button>
          ) : null}
          <button
            ref={okRef}
            type="button"
            className={`btn swal-ok${o.tone === 'danger' ? ' danger' : ''}`}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              close(true);
            }}
          >
            {o.confirmLabel ?? 'Yes, go ahead'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
