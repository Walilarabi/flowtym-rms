import React from 'react';
import { fmtStamp } from '../alerts/ui';
import { MODES, RUN_STATUS, type AutomationResponse, type Mode } from './types';

const mode = (v: unknown) => MODES[v as Mode]?.label ?? String(v);
const quoted = (v: unknown) => v ? ` : ${String(v)}` : '';
function describe(action: string, d: Record<string, unknown>, limits: AutomationResponse['limits']): string {
  const list = (v: unknown) => Array.isArray(v) ? v as Array<{ label?: string }> : [];
  switch (action) {
    case 'settings_created': return `Réglages créés, mode ${mode(d.mode)}`;
    case 'mode_changed': return `Mode ${mode(d.from)} remplacé par ${mode(d.to)}`;
    case 'guardrails_changed': {
      const a = (d.from ?? {}) as Record<string, unknown>, b = (d.to ?? {}) as Record<string, unknown>, names: Record<string, string> = { lockedPeriods: 'Périodes verrouillées', sensitiveDates: 'Dates sensibles' };
      const changes = Object.keys(b).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => { const label = names[k] ?? limits[k as keyof typeof limits]?.label ?? k; return Array.isArray(b[k]) ? `${label} (${(b[k] as unknown[]).length})` : a[k] === undefined ? `${label} ${b[k]}` : `${label} ${a[k]} vers ${b[k]}`; });
      return `Garde-fous modifiés${changes.length ? ` : ${changes.join(', ')}` : ''}`;
    }
    case 'emergency_stop': return `Arrêt d'urgence${quoted(d.reason)}`;
    case 'restart': return `Reprise après arrêt${quoted(d.note)}`;
    case 'autopilot_refused': return `Autopilote refusé, manquait : ${list(d.missing).map((m) => m.label).join(', ')}`;
    case 'simulation_run': { const c = (d.counts ?? {}) as Record<string, number>; return `Simulation ${(RUN_STATUS[String(d.status)]?.label ?? '').toLowerCase()} : ${c.wouldApply ?? 0} autorisées, ${c.blocked ?? 0} bloquées`; }
    case 'simulation_rollback': return `Retour arrière simulé : ${((d.counts ?? {}) as Record<string, number>).restored ?? 0} tarifs rétablis`;
    case 'decisions_accepted': return `Validation groupée : ${String(d.accepted)} acceptée(s), ${String(d.refused)} refusée(s)`;
    case 'simulated_channel_reset': return `Canal simulé remis à zéro : ${String(d.rates)} tarif(s) effacé(s)`;
    default: return action;
  }
}
export const AuditJournal: React.FC<{ data: AutomationResponse }> = ({ data }) => data.events.length ? (
  <ol className="max-h-96 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800" tabIndex={0} aria-label="Journal d'audit">{data.events.map((e) => <li key={e.id} className="px-5 py-2.5"><p className="text-sm text-slate-800 dark:text-slate-200">{describe(e.action, e.detail, data.limits)}</p><p className="text-xs text-slate-500 dark:text-slate-400">{fmtStamp(e.created_at)}, {e.actorName ?? 'auteur inconnu'}</p></li>)}</ol>
) : <p className="p-5 text-sm text-slate-600 dark:text-slate-400">Aucune action enregistrée.</p>;
