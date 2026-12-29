import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { currentLevel, listTotpFactors, removeFactor } from '../../auth/mfa';
import { Dialog } from '../../components/auth/Dialog';
import { MfaChallengeForm, MfaEnrollForm } from '../../components/auth/MfaForms';
import { Badge, buttonClass, Panel } from '../../components/ui/primitives';
import { useLoad } from '../api';
import { dangerButton, formatDate, Load, Notice, ORG_ROLES, type AdminMe } from './shared';

export const SecurityTab: React.FC<{ supabase: SupabaseClient; me: AdminMe; showToast: (m: string) => void }> = ({ supabase, me, showToast }) => {
  const state = useLoad(async () => ({ factors: await listTotpFactors(supabase), level: await currentLevel(supabase) }), [supabase]);
  const [dialog, setDialog] = useState<'enroll' | 'verify' | { remove: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const done = (text: string) => { setDialog(null); showToast(text); state.reload(); };
  const remove = async (id: string) => {
    setBusy(true); setError(null);
    try { await removeFactor(supabase, id); done('Second facteur retiré'); }
    catch (e) { setDialog(null); setError(e instanceof Error ? e.message : 'Suppression impossible.'); }
    finally { setBusy(false); }
  };
  return (
    <>
      <Panel title="Double authentification" subtitle="Exigée pour les rôles, les invitations, l’archivage d’un hôtel, l’export et la demande de suppression.">
        <Load state={state}>{({ factors, level }) => (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {factors.length ? <Badge tone="positive">Activée</Badge> : <Badge tone="warning">Non activée</Badge>}
              <span className="text-slate-600 dark:text-slate-300">{level === 'aal2' ? 'Cette session est vérifiée : les actions sensibles sont ouvertes.' : factors.length ? 'Cette session n’est pas encore vérifiée.' : 'Les actions sensibles sont bloquées tant qu’aucun second facteur n’est activé.'}</span>
            </div>
            {error && <Notice tone="error">{error}</Notice>}
            {factors.length > 0 && <ul className="divide-y divide-slate-100 dark:divide-slate-800">{factors.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5"><span className="text-sm">{f.name}<span className="block text-xs text-slate-500 dark:text-slate-400">Ajouté le {formatDate(f.createdAt)}</span></span>
                <button type="button" className={dangerButton} disabled={busy} aria-label={`Retirer ${f.name}`} onClick={() => setDialog({ remove: f.id })}>Retirer</button></li>))}</ul>}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={factors.length ? buttonClass.secondary : buttonClass.primary} onClick={() => setDialog('enroll')}>{factors.length ? 'Ajouter un second appareil' : 'Activer'}</button>
              {factors.length > 0 && level === 'aal1' && <button type="button" className={buttonClass.primary} onClick={() => setDialog('verify')}>Vérifier cette session</button>}
            </div>
            {factors.length === 1 && <Notice>Un seul appareil enregistré : s’il est perdu, seul FLOWTYM peut réinitialiser votre accès. Ajoutez-en un second.</Notice>}
          </div>
        )}</Load>
      </Panel>
      <Panel title="Votre compte"><dl className="grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-xs text-slate-500 dark:text-slate-400">Adresse</dt><dd className="break-all">{me.email}</dd></div><div><dt className="text-xs text-slate-500 dark:text-slate-400">Rôle</dt><dd>{ORG_ROLES[me.role]?.label ?? me.role}. {ORG_ROLES[me.role]?.scope}</dd></div></dl></Panel>
      {dialog === 'enroll' && <Dialog title="Activer la double authentification" onClose={() => { setDialog(null); state.reload(); }}><MfaEnrollForm supabase={supabase} onVerified={() => done('Double authentification activée')} /></Dialog>}
      {dialog === 'verify' && <Dialog title="Vérifier cette session" onClose={() => setDialog(null)}><MfaChallengeForm supabase={supabase} onVerified={() => done('Session vérifiée')} /></Dialog>}
      {dialog && typeof dialog === 'object' && <Dialog title="Retirer ce second facteur ?" onClose={() => setDialog(null)}><div className="space-y-4 text-sm"><p>Sans second facteur, vous ne pourrez plus modifier les accès ni exporter les données.</p><div className="flex justify-end gap-2"><button type="button" className={buttonClass.secondary} onClick={() => setDialog(null)}>Annuler</button><button type="button" className={dangerButton} disabled={busy} onClick={() => void remove(dialog.remove)}>Retirer</button></div></div></Dialog>}
    </>
  );
};
