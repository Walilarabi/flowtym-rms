import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { clearInvitation, pendingInvitation } from '../../auth/invitation';
import { buttonClass } from '../ui/primitives';
import { Dialog } from './Dialog';

const REASONS: Record<string, string> = {
  INVITATION_INVALID: 'Ce lien n’est pas valable pour le compte connecté. Vérifiez l’adresse, ou demandez une nouvelle invitation.',
  INVITATION_EXPIRED: 'Cette invitation a expiré : demandez-en une nouvelle.',
  INVITATION_REVOKED: 'Cette invitation a été révoquée.',
  INVITATION_ACCEPTED: 'Cette invitation a déjà été utilisée.',
  EMAIL_NOT_CONFIRMED: 'Confirmez d’abord votre adresse e-mail.',
  ACCOUNT_DEACTIVATED: 'Ce compte est désactivé : demandez sa réactivation.',
  ALREADY_MEMBER: 'Vous êtes déjà membre de cette organisation.',
  ALREADY_IN_ORGANIZATION: 'Votre compte appartient déjà à une autre organisation.',
  PROTECTED_ACCOUNT: 'Un compte FLOWTYM ne rejoint pas une organisation cliente.',
  QUOTA_EXCEEDED: 'Le nombre d’utilisateurs de l’offre est atteint : contactez votre administrateur.',
  SUBSCRIPTION_INACTIVE: 'L’abonnement de cette organisation est suspendu : contactez votre administrateur.',
};

/** Appel direct de la RPC : un compte sans profil FLOWTYM ne passe pas encore par l'API. */
export const InvitationGate: React.FC<{ supabase: SupabaseClient; email: string | null }> = ({ supabase, email }) => {
  const [token, setToken] = useState(pendingInvitation);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState<string | null>(null);
  if (!token || !email) return null;
  const dismiss = () => { clearInvitation(); setToken(null); if (joined) window.location.reload(); };
  const accept = async () => {
    setBusy(true); setError(null);
    const { data, error: rpcError } = await supabase.rpc('accept_invitation', { p_token: token });
    setBusy(false);
    if (rpcError) { setError(REASONS[rpcError.message] ?? 'L’invitation n’a pas pu être acceptée. Réessayez plus tard.'); return; }
    clearInvitation();
    setJoined((data as { organizationName?: string } | null)?.organizationName ?? 'votre organisation');
  };
  return (
    <Dialog title={joined ? 'Invitation acceptée' : 'Rejoindre une organisation'} onClose={dismiss}>
      <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300">
        {joined
          ? <p>Vous faites maintenant partie de <strong>{joined}</strong>.</p>
          : <p>Vous êtes connecté avec <strong className="break-all">{email}</strong>. Accepter l’invitation donnera à ce compte les accès prévus par l’administrateur.</p>}
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}
        <div className="flex justify-end gap-2">
          {joined ? <button type="button" className={buttonClass.primary} onClick={dismiss}>Ouvrir FLOWTYM</button> : <>
            <button type="button" className={buttonClass.secondary} onClick={dismiss}>Ignorer</button>
            {!error && <button type="button" className={buttonClass.primary} disabled={busy} onClick={() => void accept()}>{busy ? 'Validation…' : 'Accepter'}</button>}
          </>}
        </div>
      </div>
    </Dialog>
  );
};
