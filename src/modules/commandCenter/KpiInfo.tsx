/** Définition d'un indicateur : au clic, au clavier et au toucher. Feuille en bas d'écran sur mobile. */
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { Badge, cx } from '../../components/ui/primitives';
import { KPIS, NATURE_LABELS, type KpiKey, type KpiValue } from '../../../supabase/functions/revenue-api/_shared/commandCenterKpis.ts';
import { stamp } from './format';

const Row: React.FC<{ term: string; children: React.ReactNode }> = ({ term, children }) => (
  <div><dt className="text-xs text-slate-500 dark:text-slate-400">{term}</dt><dd className="mt-0.5 text-slate-800 dark:text-slate-200">{children}</dd></div>
);

export const KpiLabel: React.FC<{ id: KpiKey; value?: KpiValue | null; label?: string; className?: string }> = ({ id, value, label, className }) => {
  const [open, setOpen] = useState(false), [box, setBox] = useState<React.CSSProperties>({ visibility: 'hidden' });
  const button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null), titleId = useId(), k = KPIS[id];
  const close = (focus = true) => { setOpen(false); if (focus) button.current?.focus(); };
  useLayoutEffect(() => {
    if (!open || !panel.current || !button.current) return;
    const place = () => {
      const b = button.current!.getBoundingClientRect(), p = panel.current!.getBoundingClientRect(), w = window.innerWidth, h = window.innerHeight;
      if (w < 640) { setBox({ left: 0, right: 0, bottom: 0 }); return; }
      const below = b.bottom + 8 + p.height <= h - 8;
      setBox({ left: Math.max(8, Math.min(b.left, w - p.width - 8)), top: Math.max(8, below ? b.bottom + 8 : b.top - p.height - 8) });
    };
    place(); panel.current.focus({ preventScroll: true });
    // La page défile : la définition suit son libellé, et se ferme quand il quitte l'écran.
    const scroll = (e: Event) => { if (panel.current?.contains(e.target as Node)) return; const b = button.current?.getBoundingClientRect(); if (!b || (window.innerWidth >= 640 && (b.bottom < 0 || b.top > window.innerHeight))) setOpen(false); else place(); };
    window.addEventListener('resize', place); window.addEventListener('scroll', scroll, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', scroll, true); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { const t = e.target as Node; if (!panel.current?.contains(t) && !button.current?.contains(t)) close(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape, true); };
  }, [open]);
  return (
    <>
      <button ref={button} type="button" aria-haspopup="dialog" aria-expanded={open} title="Voir la définition" onClick={() => setOpen((o) => !o)}
        className={cx('min-h-6 rounded text-left underline decoration-slate-300 decoration-dotted underline-offset-4 hover:decoration-violet-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 dark:decoration-slate-600', className)}>
        {label ?? k.label}
      </button>
      {open && createPortal(
        <>
          <div aria-hidden className="fixed inset-0 z-[90] bg-slate-950/40 sm:hidden" />
          <div ref={panel} role="dialog" aria-labelledby={titleId} tabIndex={-1} style={box}
            onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node) && e.relatedTarget !== button.current) close(false); }}
            className="fixed z-[100] max-h-[80vh] overflow-y-auto rounded-t-2xl border border-slate-200 bg-white p-5 text-left text-sm leading-relaxed shadow-xl outline-none sm:w-88 sm:rounded-xl sm:p-4 dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <h3 id={titleId} className="font-semibold text-slate-900 dark:text-white">{k.label}</h3>
              <button type="button" onClick={() => close()} aria-label="Fermer la définition" className="-mr-1.5 -mt-1.5 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-violet-500 dark:hover:bg-slate-800"><X size={16} /></button>
            </div>
            <p className="mt-1 text-slate-700 dark:text-slate-300">{k.definition}</p>
            <dl className="mt-3 space-y-2.5 border-t border-slate-100 pt-3 dark:border-slate-800">
              <Row term="Calcul">{k.formula}</Row>
              <Row term="Source">{k.source}</Row>
              {value && <Row term="Nature et fraîcheur">{NATURE_LABELS[value.nature]}, {value.asOf ? `données du ${stamp(value.asOf)}` : 'sans date de source'}</Row>}
              {value?.note && <Row term="Précision">{value.note}</Row>}
              <Row term={value && value.value === null ? 'Pourquoi indisponible' : 'Indisponible si'}>{value && value.value === null ? value.reason : k.unavailable}</Row>
            </dl>
          </div>
        </>, document.body)}
    </>
  );
};
/** Pastille affichée seulement quand le chiffre n'est pas observé. */
export const NatureBadge: React.FC<{ value?: Pick<KpiValue, 'value' | 'nature'> | null }> = ({ value }) =>
  value && value.value !== null && value.nature !== 'observed' ? <Badge tone={value.nature === 'forecast' ? 'accent' : 'warning'}>{NATURE_LABELS[value.nature]}</Badge> : null;
