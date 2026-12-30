'use client';

import { useState } from 'react';

export interface ChecklistCase {
  key: string;
  label: string;
  hint: string;
  icon: React.ReactNode;
  tile: React.ReactNode;
  docs: { key: string; label: string; hint: string; icon: React.ReactNode; extra: boolean; optional: boolean }[];
}

/**
 * "Documents you will need" from the approved design: pick a case on the left, see its exact
 * checklist on the right (from the live catalogue). Works without JavaScript too: the chosen
 * case's list is in the page; the buttons only switch it.
 */
export function DocsChecklist({
  cases,
  initial,
  labels,
}: {
  cases: ChecklistCase[];
  initial: string;
  labels: {
    group: string;
    forCase: string;
    /** "document" / "documents" */
    docOne: string;
    docMany: string;
    common: string;
    extra: string;
    optional: string;
    tip1: string;
    tip2: string;
    start: string;
    /** the order page; the case is added as ?case= */
    startBase: string;
    icons: { chevron: React.ReactNode; list: React.ReactNode; check: React.ReactNode; plus: React.ReactNode; camera: React.ReactNode; upload: React.ReactNode; arrow: React.ReactNode };
  };
}) {
  const [sel, setSel] = useState(initial);
  const c = cases.find((x) => x.key === sel) ?? cases[0]!;
  const ic = labels.icons;
  const docs = (n: number) => `${n} ${n === 1 ? labels.docOne : labels.docMany}`;
  return (
    <div className="dwrap rv">
      <div className="dtypes" role="group" aria-label={labels.group}>
        {cases.map((x) => (
          <button key={x.key} type="button" aria-pressed={x.key === c.key} onClick={() => setSel(x.key)}>
            <span className="ti">{x.icon}</span>
            <span>
              <b>{x.label}</b>
              <small>{docs(x.docs.length)}</small>
            </span>
            {ic.chevron}
          </button>
        ))}
      </div>
      <div className="dcard" key={c.key} aria-live="polite">
        <div className="dch">
          {c.tile}
          <div>
            <span className="small mut">{labels.forCase}</span>
            <h3>{c.label}</h3>
            <span className="mut small">{c.hint}</span>
          </div>
          <span className="pill cor cnt">
            {ic.list} {docs(c.docs.length)}
          </span>
        </div>
        <ul className="ditems">
          {c.docs.map((d) => (
            <li key={d.key} className={`ditem${d.extra ? ' x' : ''}`}>
              <span className="di">{d.icon}</span>
              <div>
                <b>{d.label}</b>
                {d.hint ? <span className="h">{d.hint}</span> : null}
              </div>
              <span className={`pill ${d.extra ? 'cor' : 'ok'}`}>
                {d.extra ? ic.plus : ic.check} {d.optional ? labels.optional : d.extra ? labels.extra : labels.common}
              </span>
            </li>
          ))}
        </ul>
        <div className="dtips">
          <span>
            {ic.camera} {labels.tip1}
          </span>
          <span>
            {ic.upload} {labels.tip2}
          </span>
          <a className="btn sm" href={`${labels.startBase}?case=${encodeURIComponent(c.key)}`}>
            {labels.start} {ic.arrow}
          </a>
        </div>
      </div>
    </div>
  );
}
