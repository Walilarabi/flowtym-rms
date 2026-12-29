import React from 'react';
import { ArrowRight } from 'lucide-react';
import { buttonClass, EmptyState, Panel } from '../../components/ui/primitives';
import type { NavTab } from '../../components/layout/Sidebar';
import { fmtDay, fmtMoney, fmtNumber, fmtSigned, fmtStamp, PriorityBadge, td, th } from '../alerts/ui';
import { PERIOD_NATURE, type MeetingSnapshot } from './types';

const num = `${td} text-right tabular-nums whitespace-nowrap`, numHead = `${th} text-right whitespace-nowrap`;
const Go: React.FC<{ tab: NavTab; label: string; onNavigate: (t: NavTab) => void }> = ({ tab, label, onNavigate }) => <button type="button" className={buttonClass.link} onClick={() => onNavigate(tab)}>{label}<ArrowRight size={13} /></button>;
const pct = (v: number | null) => v === null ? 'n. d.' : `${fmtNumber(v, 1)} %`;

export const SnapshotSections: React.FC<{ snapshot: MeetingSnapshot; onNavigate: (t: NavTab) => void }> = ({ snapshot: s, onNavigate }) => (
  <>
    <Panel title="Position et rythme" bodyClassName="p-0" subtitle={`Chiffres figés le ${fmtStamp(s.preparedAt)}. Réservations au ${fmtStamp(s.sources.reservationsAsOf)}.`}>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tableau des positions par période">
        <table className="w-full min-w-[60rem]"><thead className="border-b border-slate-100 dark:border-slate-800"><tr>
          <th scope="col" className={`${th} pl-5`}>Période</th><th scope="col" className={numHead}>Chambres</th><th scope="col" className={numHead}>Occupation</th><th scope="col" className={numHead}>ADR</th><th scope="col" className={numHead}>RevPAR</th><th scope="col" className={numHead}>CA hébergement</th>
          <th scope="col" className={numHead}>Pickup 1 j</th><th scope="col" className={numHead}>Pickup 7 j</th><th scope="col" className={numHead}>Occupation vs N-1</th><th scope="col" className={numHead}>CA vs N-1</th></tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{s.periods.map((p) => (
            <tr key={p.key}><th scope="row" className={`${td} pl-5 text-left font-medium`}><span className="block first-letter:uppercase">{p.label}</span><span className="block text-xs font-normal text-slate-500 dark:text-slate-400">{PERIOD_NATURE[p.nature]} · {fmtDay(p.from)}{p.to !== p.from ? ` au ${fmtDay(p.to)}` : ''}</span>{p.reason && <span className="block text-xs font-normal text-amber-800 dark:text-amber-300">{p.reason}</span>}</th>
              <td className={num}>{fmtNumber(p.rooms)}</td><td className={num}>{pct(p.occupancyPct)}</td><td className={num}>{fmtMoney(p.adr, s.currency)}</td><td className={num}>{fmtMoney(p.revpar, s.currency)}</td><td className={num}>{fmtMoney(p.revenue, s.currency)}</td>
              <td className={num}>{p.nature === 'observed' ? 'sans objet' : fmtSigned(p.pickup1)}</td><td className={num}>{p.nature === 'observed' ? 'sans objet' : fmtSigned(p.pickup7)}</td>
              <td className={num}>{fmtSigned(p.comparison?.occupancyPoints, 1, ' pts')}{p.comparison && p.comparison.nights < p.nights && <span className="block text-xs text-slate-500 dark:text-slate-400">sur {p.comparison.nights} nuits</span>}</td><td className={num}>{fmtSigned(p.comparison?.revenuePct, 1, ' %')}</td></tr>))}</tbody></table>
      </div>
      <p className="border-t border-slate-100 px-5 py-3 text-xs leading-relaxed text-slate-500 dark:border-slate-800 dark:text-slate-400">Pickup : chambres nettes gagnées ou perdues depuis 1 ou 7 jours, nuits à venir. N-1 : pour les nuits passées, le réalisé ; pour les nuits à venir, le carnet de l'an dernier à la même avance, sur les seules nuits comparables. n. d. : non disponible.</p>
    </Panel>
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel title="Alertes" subtitle={s.alerts.evaluatedAt ? `${s.alerts.total} en cours, évaluées le ${fmtStamp(s.alerts.evaluatedAt)}` : 'Jamais évaluées pour cet hôtel'} actions={<Go tab="alerts" label="Ouvrir" onNavigate={onNavigate} />}>
        {s.alerts.items.length ? <ul className="space-y-3">{s.alerts.items.map((a) => <li key={a.id}><div className="flex items-start gap-2"><PriorityBadge value={a.priority} /><p className="text-sm font-medium text-slate-900 dark:text-white">{a.title}</p></div><p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{a.suggestedAction}</p></li>)}</ul>
          : <p className="text-sm text-slate-600 dark:text-slate-400">{s.alerts.evaluatedAt ? 'Aucune alerte en cours.' : 'Ouvrez Alertes pour lancer une évaluation, puis recalculez.'}</p>}
      </Panel>
      <Panel title="Recommandations en attente" subtitle={`${s.recommendations.pending} en attente, dont ${s.recommendations.changes} proposent un changement de tarif`} actions={<Go tab="opportunities" label="Ouvrir" onNavigate={onNavigate} />}>
        {s.recommendations.items.length ? <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Recommandations"><table className="w-full"><thead><tr><th scope="col" className={th}>Nuit</th><th scope="col" className={th}>Typologie</th><th scope="col" className={numHead}>Actuel</th><th scope="col" className={numHead}>Proposé</th><th scope="col" className={numHead}>Écart</th></tr></thead>
          <tbody>{s.recommendations.items.map((r) => <tr key={r.id}><td className={`${td} whitespace-nowrap`}>{fmtDay(r.stayDate)}</td><td className={td}>{r.roomType}</td><td className={num}>{fmtMoney(r.current, s.currency)}</td><td className={num}>{fmtMoney(r.suggested, s.currency)}</td><td className={num}>{fmtSigned(r.deltaPct, 1, ' %')}</td></tr>)}</tbody></table></div>
          : <p className="text-sm text-slate-600 dark:text-slate-400">Aucun changement de tarif proposé.</p>}
      </Panel>
      <Panel title="Écart au budget" subtitle="Atterrissage : réalisé, carnet et prévision du reste du mois" actions={<Go tab="budgets" label="Ouvrir" onNavigate={onNavigate} />}>
        {s.budget.length ? <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Écart au budget"><table className="w-full"><thead><tr><th scope="col" className={th}>Mois</th><th scope="col" className={numHead}>Budget</th><th scope="col" className={numHead}>Atterrissage</th><th scope="col" className={numHead}>Écart</th></tr></thead>
          <tbody>{s.budget.map((b) => <tr key={b.month}><th scope="row" className={`${td} text-left font-medium`}>{b.label}{b.reason && <span className="block text-xs font-normal text-slate-500 dark:text-slate-400">{b.reason}</span>}</th><td className={num}>{fmtMoney(b.target, s.currency)}</td><td className={num}>{fmtMoney(b.landing, s.currency)}</td><td className={num}>{fmtSigned(b.gapPct, 1, ' %')}</td></tr>)}</tbody></table></div>
          : <p className="text-sm text-slate-600 dark:text-slate-400">Aucun budget de chiffre d'affaires saisi pour ces mois.</p>}
      </Panel>
      <Panel title="Événements validés" subtitle="Impact validé par votre équipe, sur l'horizon de la réunion" actions={<Go tab="calendar" label="Ouvrir" onNavigate={onNavigate} />}>
        {s.events.length ? <ul className="space-y-2">{s.events.map((e, i) => <li key={i} className="flex items-baseline justify-between gap-3 text-sm text-slate-800 dark:text-slate-200"><span>{e.title}<span className="block text-xs text-slate-500 dark:text-slate-400">{fmtDay(e.from)}{e.to !== e.from ? ` au ${fmtDay(e.to)}` : ''}</span></span><span className="shrink-0 text-xs tabular-nums">impact {e.score ?? 'n. d.'} sur 100</span></li>)}</ul>
          : <EmptyState compact title="Aucun événement validé" />}
      </Panel>
    </div>
    {s.unavailable.length > 0 && <Panel title="Ce qui manque à ces chiffres"><ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-300">{s.unavailable.map((u, i) => <li key={i}><span className="inline-block font-medium first-letter:uppercase">{u.field}</span> : {u.reason}</li>)}</ul></Panel>}
  </>
);
