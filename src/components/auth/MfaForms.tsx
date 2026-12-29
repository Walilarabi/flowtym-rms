import React, { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { listTotpFactors, startEnrollment, verifyCode, type TotpEnrollment, type TotpFactor } from '../../auth/mfa';
import { buttonClass } from '../ui/primitives';

const message = (e: unknown) => (e instanceof Error ? e.message : 'Opération impossible.');

const CodeField: React.FC<{ value: string; onChange: (v: string) => void; autoFocus?: boolean }> = ({ value, onChange, autoFocus }) => (
  <label className="block">
    <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">Code à 6 chiffres</span>
    <input
      autoFocus={autoFocus} required inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-lg tabular-nums tracking-[0.3em] text-slate-900 focus:border-violet-500 focus:outline-2 focus:outline-violet-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
    />
  </label>
);
const FormError: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">{children}</p>
);

/** Demande le code d'un second facteur déjà activé. */
export const MfaChallengeForm: React.FC<{ supabase: SupabaseClient; onVerified: () => void; factors?: TotpFactor[] }> = ({ supabase, onVerified, factors: given }) => {
  const [factors, setFactors] = useState<TotpFactor[] | null>(given ?? null);
  const [factorId, setFactorId] = useState(given?.[0]?.id ?? '');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (given) return;
    let live = true;
    listTotpFactors(supabase).then((f) => { if (live) { setFactors(f); setFactorId(f[0]?.id ?? ''); } }, (e) => { if (live) setError(message(e)); });
    return () => { live = false; };
  }, [supabase, given]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await verifyCode(supabase, factorId, code); onVerified(); }
    catch (err) { setError(message(err)); setCode(''); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-slate-600 dark:text-slate-300">Ouvrez votre application d’authentification et saisissez le code affiché pour FLOWTYM.</p>
      {factors && factors.length > 1 && (
        <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">Appareil</span>
          <select value={factorId} onChange={(e) => setFactorId(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">{factors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      )}
      <CodeField value={code} onChange={setCode} autoFocus />
      {error && <FormError>{error}</FormError>}
      <button type="submit" disabled={busy || !factorId || code.length !== 6} className={`${buttonClass.primary} w-full justify-center`}>{busy ? 'Vérification…' : 'Vérifier'}</button>
    </form>
  );
};

/** Active un second facteur : QR code, saisie manuelle possible, puis contrôle d'un premier code. */
export const MfaEnrollForm: React.FC<{ supabase: SupabaseClient; onVerified: () => void }> = ({ supabase, onVerified }) => {
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const begin = async () => {
    setBusy(true); setError(null);
    try { setEnrollment(await startEnrollment(supabase)); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollment) return;
    setBusy(true); setError(null);
    try { await verifyCode(supabase, enrollment.factorId, code); onVerified(); }
    catch (err) { setError(message(err)); setCode(''); }
    finally { setBusy(false); }
  };
  if (!enrollment) return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600 dark:text-slate-300">Un second facteur protège les actions sensibles : rôles, invitations, export et suppression de données. Il vous faut une application d’authentification sur votre téléphone (Google Authenticator, Microsoft Authenticator, 1Password…).</p>
      {error && <FormError>{error}</FormError>}
      <button type="button" onClick={() => void begin()} disabled={busy} className={buttonClass.primary}>{busy ? 'Préparation…' : 'Activer la double authentification'}</button>
    </div>
  );
  return (
    <form onSubmit={submit} className="space-y-4">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-300">
        <li>Scannez ce code avec votre application d’authentification.</li>
        <li>Saisissez le code à 6 chiffres qu’elle affiche.</li>
      </ol>
      <img src={enrollment.qrCode} alt="QR code à scanner avec l’application d’authentification" width={176} height={176} className="mx-auto rounded-xl border border-slate-200 bg-white p-2" />
      <details className="text-xs text-slate-600 dark:text-slate-300"><summary className="cursor-pointer font-semibold">Impossible de scanner ?</summary>
        <p className="mt-2">Saisissez cette clé dans l’application : <code className="break-all rounded bg-slate-100 px-1 py-0.5 dark:bg-slate-800">{enrollment.secret}</code></p></details>
      <CodeField value={code} onChange={setCode} autoFocus />
      {error && <FormError>{error}</FormError>}
      <button type="submit" disabled={busy || code.length !== 6} className={`${buttonClass.primary} w-full justify-center`}>{busy ? 'Vérification…' : 'Confirmer'}</button>
    </form>
  );
};
