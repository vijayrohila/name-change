import { Fa } from '@/components/fa';
import type { Dictionary } from '@/lib/dictionaries';

/**
 * The hero picture from the approved design: an affidavit on e-stamp paper, a newspaper notice
 * and the Gazette notification of an example name change, with three status chips.
 */
export function HeroArt({ t }: { t: Dictionary }) {
  return (
    <div className="art an" style={{ '--d': '.25s' } as React.CSSProperties}>
      <div className="ringw">
        <svg className="ring" viewBox="0 0 400 400" aria-hidden="true">
          <circle cx="200" cy="200" r="194" fill="none" stroke="rgba(255,255,255,.28)" strokeWidth="2" strokeDasharray="3 12" />
        </svg>
      </div>
      <svg viewBox="0 0 520 440" role="img" aria-label={t.artLabel} className="art-svg">
        <defs>
          <linearGradient id="hero-gl" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#5a54d6" />
            <stop offset="1" stopColor="#2e2a86" />
          </linearGradient>
        </defs>
        <circle cx="270" cy="215" r="200" fill="url(#hero-gl)" opacity=".7" />
        <circle cx="270" cy="215" r="150" fill="#3a35a6" opacity=".55" />
        <g transform="rotate(-8 140 190)">
          <rect x="58" y="70" width="170" height="220" rx="10" fill="#120f45" opacity=".5" transform="translate(8 12)" />
          <rect x="58" y="70" width="170" height="220" rx="10" fill="#f6f2ff" />
          <rect x="58" y="70" width="170" height="44" rx="10" fill="#d9d2ff" />
          <rect x="58" y="100" width="170" height="14" fill="#d9d2ff" />
          <text x="143" y="98" textAnchor="middle" fontFamily="Baloo 2,sans-serif" fontWeight="800" fontSize="15" fill="#2e2a86">
            e-STAMP ₹100
          </text>
          <text x="143" y="136" textAnchor="middle" fontFamily="Georgia,serif" fontSize="13" fontWeight="700" fill="#1b1836">
            AFFIDAVIT
          </text>
          <g fill="#c9c4e8">
            <rect x="76" y="148" width="134" height="6" rx="3" />
            <rect x="76" y="162" width="120" height="6" rx="3" />
            <rect x="76" y="176" width="128" height="6" rx="3" />
            <rect x="76" y="190" width="98" height="6" rx="3" />
            <rect x="76" y="204" width="116" height="6" rx="3" />
          </g>
          <path d="M80 252c10-14 18 8 28-4s14-10 22 2 12-6 20-2" stroke="#2e2a86" strokeWidth="2.4" fill="none" strokeLinecap="round" />
          <circle cx="190" cy="250" r="22" fill="none" stroke="#ff5a3c" strokeWidth="3" />
          <circle cx="190" cy="250" r="15" fill="none" stroke="#ff5a3c" strokeWidth="1.5" />
          <text x="190" y="254" textAnchor="middle" fontSize="9" fontWeight="700" fill="#ff5a3c" fontFamily="Mukta,sans-serif">
            NOTARY
          </text>
        </g>
        <g transform="rotate(5 300 150)">
          <rect x="236" y="52" width="150" height="150" rx="8" fill="#120f45" opacity=".5" transform="translate(8 12)" />
          <rect x="236" y="52" width="150" height="150" rx="8" fill="#efece4" />
          <rect x="250" y="64" width="122" height="14" rx="2" fill="#3b3a40" />
          <g fill="#bdb9ae">
            {[86, 96, 106, 116, 126, 136, 146, 156, 166].map((y, i) => (
              <rect key={y} x="250" y={y} width={[56, 56, 50, 56, 44, 56, 52, 56, 40][i]} height="5" />
            ))}
          </g>
          <rect x="314" y="86" width="58" height="96" fill="#fff" stroke="#ff5a3c" strokeWidth="2.5" strokeDasharray="5 3" />
          <text x="343" y="104" textAnchor="middle" fontSize="9" fontWeight="700" fill="#1b1836" fontFamily="Mukta,sans-serif">
            PUBLIC
          </text>
          <text x="343" y="115" textAnchor="middle" fontSize="9" fontWeight="700" fill="#1b1836" fontFamily="Mukta,sans-serif">
            NOTICE
          </text>
          <g fill="#c9c4e8">
            {[124, 133, 142, 151, 160].map((y, i) => (
              <rect key={y} x="320" y={y} width={[46, 40, 46, 34, 44][i]} height="4" />
            ))}
          </g>
        </g>
        <rect x="268" y="196" width="196" height="206" rx="14" fill="#120f45" opacity=".55" transform="translate(10 14)" />
        <rect x="268" y="196" width="196" height="206" rx="14" fill="#ffffff" />
        <rect x="268" y="196" width="196" height="42" rx="14" fill="#ffe4dc" />
        <rect x="268" y="224" width="196" height="14" fill="#ffe4dc" />
        <text x="366" y="223" textAnchor="middle" fontFamily="Baloo 2,Mukta,sans-serif" fontWeight="700" fontSize="15" fill="#1b1836">
          {t.artGz}
        </text>
        <text x="290" y="264" fontFamily="Mukta,sans-serif" fontSize="13" fill="#5d5a7a">
          {t.artOld}
        </text>
        <text x="290" y="284" fontFamily="Baloo 2,sans-serif" fontSize="17" fontWeight="700" fill="#8a87a3">
          Priya Kumari
        </text>
        <line x1="290" y1="278" x2="392" y2="278" stroke="#8a87a3" strokeWidth="1.5" />
        <text x="290" y="312" fontFamily="Mukta,sans-serif" fontSize="13" fill="#5d5a7a">
          {t.artNew}
        </text>
        <text x="290" y="336" fontFamily="Baloo 2,sans-serif" fontSize="24" fontWeight="800" fill="#2e2a86">
          Priya Sharma
        </text>
        <g transform="rotate(-12 410 366)">
          <rect x="350" y="350" width="112" height="34" rx="8" fill="none" stroke="#137a52" strokeWidth="3" />
          <text x="406" y="373" textAnchor="middle" fontFamily="Baloo 2,Mukta,sans-serif" fontWeight="800" fontSize="16" fill="#137a52">
            {t.artPub}
          </text>
        </g>
      </svg>
      <div className="chip a" style={{ '--d': '0s' } as React.CSSProperties} aria-hidden="true">
        <span className="ck">
          <Fa name="check" />
        </span>
        <div>
          {t.chA}
          <small>{t.chAs}</small>
        </div>
      </div>
      <div className="chip b" style={{ '--d': '1.6s' } as React.CSSProperties} aria-hidden="true">
        <span className="ck">
          <Fa name="pen-nib" />
        </span>
        <div>
          {t.chB}
          <small>{t.chBs}</small>
        </div>
      </div>
      <div className="chip c" style={{ '--d': '3.2s' } as React.CSSProperties} aria-hidden="true">
        <span className="ck">
          <Fa name="file-circle-check" />
        </span>
        <div>
          {t.chC}
          <small>{t.chCs}</small>
        </div>
      </div>
    </div>
  );
}
