import React, { useState } from 'react';
import { Copy } from 'lucide-react';
import { invitationLink } from '../../auth/invitation';
import { Badge, buttonClass, EmptyState, Panel, type Tone } from '../../components/ui/primitives';
import { orgGet, orgPost, useLoad } from '../api';
import { dangerButton, formatDate, formatDateTime, HOTEL_ROLES, HUMAN_HOTEL_ROLES, inputClass, Load, Notice, ORG_ROLES, SelectField, tdClass, TextField, thClass, useAction, type TabProps } from './shared';

type Invitation = { id: string; email: string; org_role: string; status: 'pending' | 'accepted' | 'revoked' | 'expired'; expires_at: string; created_by_email: string | null; created_at: string; hotels: Array<{ hotelId: string; role: string }> };
const STATUS: Record<Invitation['status'], [string, Tone]> = { pending: ['En attente', 'accent'], accepted: ['Acceptée', 'positive'], revoked: ['Révoquée', 'neutral'], expired: ['Expirée', 'warning'] };

export const InvitationsTab: React.FC<TabProps> = ({ supabase, organizationId, hotels, showToast }) => {
  const list = useLoad(() => orgGet<{ invitations: Invitation[] }>(supabase, 'admin/invitations', { organizationId }), [supabase, organizationId]);
  const create = useAction(), revoke = useAction();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('analyst');
  const [days, setDays] = useState('7');
  const [access, setAccess] = useState<Record<string, string>>({});
  const [issued, setIssued] = useState<{ email: string; link: string; expiresAt: string } | null>(null);
  const scoped = role === 'gm' || role === 'analyst';
  const hotelName = (id: string) => hotels.find((h) => h.id === id)?.name ?? 'Hôtel supprimé';
  const chosen = Object.entries(access).filter(([, r]) => r).map(([hotelId, r]) => ({ hotelId, role: r }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const done = await create.run(() => orgPost<{ token: string; expiresAt: string }>(supabase, 'admin/invitations', { organizationId, email, role, days: Number(days), hotels: scoped ? chosen : [] }));
    if (!done) return;
    setIssued({ email: email.trim(), link: invitationLink(done.token), expiresAt: done.expiresAt });
    setEmail(''); setAccess({});
    list.reload();
  };
  const copy = async () => {
    if (!issued) return;
    try { await navigator.clipboard.writeText(issued.link); showToast('Lien copié'); }
    catch { showToast('Copie refusée par le navigateur : sélectionnez le lien et copiez-le à la main'); }
  };
  const onRevoke = async (i: Invitation) => {
    if (await revoke.run(() => orgPost(supabase, 'admin/invitations/revoke', { organizationId, invitationId: i.id }))) { showToast('Invitation révoquée'); list.reload(); }
  };

  return (
    <>
      <Panel title="Inviter une personne" subtitle="FLOWTYM n’envoie pas d’e-mail : l’envoi n’est pas connecté. Vous copiez le lien et le transmettez vous-même.">
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField label="Adresse e-mail" type="email" required value={email} onChange={setEmail} autoComplete="off" />
            <SelectField label="Rôle" value={role} onChange={setRole} options={['admin', 'revenue_manager', 'gm', 'analyst'].map((r) => [r, ORG_ROLES[r].label])} hint={ORG_ROLES[role].scope} />
            <SelectField label="Validité du lien" value={days} onChange={setDays} options={[['1', '1 jour'], ['3', '3 jours'], ['7', '7 jours'], ['14', '14 jours'], ['30', '30 jours']]} />
          </div>
          {scoped && (
            <fieldset>
              <legend className="mb-1 text-xs font-semibold text-slate-600 dark:text-slate-300">Hôtels accessibles (au moins un)</legend>
              {hotels.length === 0 ? <Notice tone="warning">Créez d’abord un hôtel.</Notice> : <ul className="max-h-60 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-700">{hotels.filter((h) => h.is_active).map((h) => (
                <li key={h.id} className="flex flex-col gap-1.5 py-2 sm:flex-row sm:items-center sm:justify-between"><span className="text-sm">{h.name}</span>
                  <select aria-label={`Accès à ${h.name}`} className={`${inputClass} sm:w-60`} value={access[h.id] ?? ''} onChange={(e) => setAccess((a) => ({ ...a, [h.id]: e.target.value }))}><option value="">Aucun accès</option>{HUMAN_HOTEL_ROLES.map((r) => <option key={r} value={r}>{HOTEL_ROLES[r]}</option>)}</select></li>))}</ul>}
            </fieldset>
          )}
          {create.error && <Notice tone="error">{create.error}</Notice>}
          <button type="submit" className={buttonClass.primary} disabled={create.busy || (scoped && chosen.length === 0)}>{create.busy ? 'Création…' : 'Créer le lien d’invitation'}</button>
        </form>
        {issued && (
          <div role="status" className="mt-5 space-y-3 border-t border-slate-100 pt-5 dark:border-slate-800">
            <p className="text-sm font-semibold">Lien pour {issued.email}, valable jusqu’au {formatDateTime(issued.expiresAt)}</p>
            <div className="flex flex-col gap-2 sm:flex-row"><input readOnly aria-label="Lien d’invitation" value={issued.link} onFocus={(e) => e.target.select()} className={inputClass} /><button type="button" className={buttonClass.secondary} onClick={() => void copy()}><Copy size={15} /> Copier</button></div>
            <Notice>Ce lien ne sera plus affiché. Il ne fonctionne que pour un compte FLOWTYM ouvert avec cette adresse confirmée ; si la personne n’a pas encore de compte, faites-le créer dans Supabase Auth.</Notice>
          </div>
        )}
      </Panel>
      <Panel title="Invitations" bodyClassName="">
        {revoke.error && <div className="p-4"><Notice tone="error">{revoke.error}</Notice></div>}
        <Load state={list}>{({ invitations }) => invitations.length === 0 ? <EmptyState title="Aucune invitation" /> : (
          <div className="relative overflow-x-auto"><table className="w-full min-w-[760px]">
            <thead className="border-b border-slate-100 dark:border-slate-800"><tr>{['Adresse', 'Rôle', 'Hôtels', 'État', 'Expire le', 'Créée par'].map((h) => <th key={h} scope="col" className={thClass}>{h}</th>)}<th scope="col" className={thClass}><span className="sr-only">Action</span></th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{invitations.map((i) => (
              <tr key={i.id}><td className={tdClass}>{i.email}</td><td className={tdClass}>{ORG_ROLES[i.org_role]?.label ?? i.org_role}</td>
                <td className={`${tdClass} text-xs`}>{i.hotels.length ? i.hotels.map((h) => <p key={h.hotelId}>{hotelName(h.hotelId)} : {HOTEL_ROLES[h.role]}</p>) : 'Tous'}</td>
                <td className={tdClass}><Badge tone={STATUS[i.status][1]}>{STATUS[i.status][0]}</Badge></td><td className={`${tdClass} whitespace-nowrap tabular-nums`}>{formatDate(i.expires_at)}</td><td className={`${tdClass} text-xs`}>{i.created_by_email ?? '-'}</td>
                <td className={`${tdClass} text-right`}>{i.status === 'pending' && <button type="button" className={dangerButton} disabled={revoke.busy} aria-label={`Révoquer l’invitation de ${i.email}`} onClick={() => void onRevoke(i)}>Révoquer</button>}</td></tr>))}</tbody>
          </table></div>
        )}</Load>
      </Panel>
    </>
  );
};
