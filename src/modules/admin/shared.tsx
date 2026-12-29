import React, { useCallback, useId, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { StepUpCancelledError, useStepUp } from '../../auth/StepUp';
import { buttonClass, EmptyState, Skeleton } from '../../components/ui/primitives';
import type { Loadable } from '../api';

export type AdminMe = {
  userId: string; email: string | null; role: string; aal: 'aal1' | 'aal2'; organization: { id: string; name: string } | null;
  canAdmin: boolean; isPlatformAdmin: boolean; hotelRoles: Array<{ hotelId: string; role: string }>;
};
export type OrgHotel = { id: string; name: string; city: string | null; country: string | null; room_count: number | null; timezone: string; currency: string; is_active: boolean };
export type Member = {
  id: string; email: string; fullName: string | null; role: string; createdAt: string; deactivatedAt: string | null;
  memberships: Array<{ hotelId: string; hotelName: string; role: string }>;
};
export type TabProps = { supabase: SupabaseClient; me: AdminMe; organizationId: string; organizationName: string; hotels: OrgHotel[]; reloadHotels: () => void; showToast: (m: string) => void };

export const ORG_ROLES: Record<string, { label: string; scope: string }> = {
  super_admin: { label: 'Équipe FLOWTYM', scope: 'Toutes les organisations. Ne s’attribue pas depuis cet écran.' },
  admin: { label: 'Administrateur', scope: 'Gère tous les hôtels, les membres, les invitations et les données de l’organisation.' },
  revenue_manager: { label: 'Revenue manager (groupe)', scope: 'Voit et gère tous les hôtels de l’organisation. Aucun droit sur les membres.' },
  gm: { label: 'Directeur', scope: 'Voit seulement les hôtels qui lui sont attribués.' },
  analyst: { label: 'Analyste', scope: 'Voit seulement les hôtels qui lui sont attribués.' },
  integration: { label: 'Compte technique', scope: 'Dépose des imports sur ses hôtels. Ne lit ni tarifs, ni décisions.' },
};
export const HOTEL_ROLES: Record<string, string> = {
  revenue_manager: 'Revenue manager de l’hôtel', hotel_gm: 'Directeur (lecture)', analyst: 'Analyste (lecture)', viewer: 'Lecteur', integration: 'Compte technique',
};
export const HUMAN_HOTEL_ROLES = ['revenue_manager', 'hotel_gm', 'analyst', 'viewer'];
export const ASSIGNABLE_ROLES = ['admin', 'revenue_manager', 'gm', 'analyst', 'integration'];

export const formatDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '-');
export const formatDateTime = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
export const formatNumber = (n: number) => n.toLocaleString('fr-FR');

export const inputClass = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-violet-500 focus:outline-2 focus:outline-violet-500/30 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
export const thClass = 'whitespace-nowrap px-4 py-2.5 text-left text-xs font-semibold text-slate-600 dark:text-slate-300';
export const tdClass = 'px-4 py-2.5 align-top text-sm text-slate-700 dark:text-slate-200';
export const dangerButton = 'inline-flex items-center gap-2 rounded-xl border border-rose-300 bg-white px-3 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-rose-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-rose-900 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-rose-950/40';

export const Field: React.FC<{ label: string; hint?: React.ReactNode; className?: string; children: (id: string, describedBy: string | undefined) => React.ReactNode }> = ({ label, hint, className, children }) => {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">{label}</label>
      {children(id, hint ? `${id}-h` : undefined)}
      {hint && <p id={`${id}-h`} className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
};
export const TextField: React.FC<{ label: string; value: string; onChange: (v: string) => void; hint?: React.ReactNode; className?: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'className'>> = ({ label, value, onChange, hint, className, ...rest }) => (
  <Field label={label} hint={hint} className={className}>{(id, d) => <input id={id} aria-describedby={d} className={inputClass} value={value} onChange={(e) => onChange(e.target.value)} {...rest} />}</Field>
);
export const SelectField: React.FC<{ label: string; value: string; onChange: (v: string) => void; options: Array<[string, string]>; hint?: React.ReactNode; className?: string; disabled?: boolean }> = ({ label, value, onChange, options, hint, className, disabled }) => (
  <Field label={label} hint={hint} className={className}>{(id, d) => <select id={id} aria-describedby={d} disabled={disabled} className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>
);

export const Notice: React.FC<{ tone?: 'info' | 'warning' | 'error'; children: React.ReactNode }> = ({ tone = 'info', children }) => (
  <div role={tone === 'error' ? 'alert' : undefined} className={`rounded-xl border p-3 text-xs leading-relaxed ${{
    info: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300',
    warning: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100',
    error: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200',
  }[tone]}`}>{children}</div>
);

/** États chargement, erreur et contenu d'un bloc. */
export function Load<T>({ state, children }: { state: Loadable<T>; children: (data: T) => React.ReactNode }) {
  if (state.error) return <EmptyState title="Chargement impossible" description={state.error} action={<button type="button" className={buttonClass.secondary} onClick={state.reload}>Réessayer</button>} />;
  if (!state.data) return <div role="status" aria-label="Chargement" className="space-y-2 p-5"><Skeleton className="h-5 w-1/3" /><Skeleton className="h-24" /></div>;
  return <>{children(state.data)}</>;
}

/** Exécute une action avec état occupé, erreur lisible et double authentification à la demande. */
export function useAction() {
  const { withStepUp } = useStepUp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | null> => {
    setBusy(true); setError(null);
    try { return await withStepUp(action); }
    catch (e) { setError(e instanceof StepUpCancelledError ? e.message : e instanceof Error ? e.message : 'Action impossible'); return null; }
    finally { setBusy(false); }
  }, [withStepUp]);
  return { busy, error, run, clearError: () => setError(null) };
}

export function downloadJson(fileName: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value)], { type: 'application/json;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = fileName; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
