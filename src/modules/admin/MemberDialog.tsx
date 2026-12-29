import React, { useState } from 'react';
import { Dialog } from '../../components/auth/Dialog';
import { buttonClass } from '../../components/ui/primitives';
import { orgPost } from '../api';
import { ASSIGNABLE_ROLES, dangerButton, HOTEL_ROLES, HUMAN_HOTEL_ROLES, inputClass, Notice, ORG_ROLES, SelectField, TextField, useAction, type Member, type TabProps } from './shared';

export const MemberDialog: React.FC<TabProps & { member: Member; onClose: () => void; onChanged: () => void }> = ({ supabase, organizationId, hotels, member, onClose, onChanged, showToast }) => {
  const { busy, error, run } = useAction();
  const [role, setRole] = useState(member.role);
  const [reason, setReason] = useState('');
  const current = Object.fromEntries(member.memberships.map((m) => [m.hotelId, m.role]));
  const [access, setAccess] = useState<Record<string, string>>(current);
  const [confirmOff, setConfirmOff] = useState(false);
  const base = { organizationId, userId: member.id, reason };
  const isTechnical = member.role === 'integration';
  const orgWide = ['admin', 'revenue_manager'].includes(member.role);
  const changed = hotels.filter((h) => (access[h.id] ?? '') !== (current[h.id] ?? ''));

  const saveRole = async () => {
    const done = await run(() => orgPost<{ revokedInvitations?: number }>(supabase, 'admin/members/role', { ...base, role, expectedRole: member.role }));
    if (!done) return;
    showToast(`Rôle modifié : ${ORG_ROLES[role]?.label ?? role}${done.revokedInvitations ? `. ${done.revokedInvitations} invitation(s) révoquée(s)` : ''}`);
    onChanged(); onClose();
  };
  const saveAccess = async () => {
    // Chaque hôtel est une écriture journalisée ; un échec s'arrête sur l'hôtel en cause.
    const done = await run(async () => { for (const h of changed) await orgPost(supabase, 'admin/members/hotel-access', { ...base, hotelId: h.id, role: access[h.id] || null }); return true; });
    if (done) showToast('Accès par hôtel enregistrés');
    onChanged();
    if (done) onClose();
  };
  const setActive = async (active: boolean) => {
    const done = await run(() => orgPost(supabase, 'admin/members/active', { ...base, active }));
    if (!done) return;
    showToast(active ? 'Compte réactivé' : 'Compte désactivé, accès coupé immédiatement');
    onChanged(); onClose();
  };

  return (
    <Dialog wide title={member.fullName || member.email} onClose={onClose}>
      <div className="space-y-6">
        <p className="text-xs text-slate-500 dark:text-slate-400">{member.email}</p>
        {error && <Notice tone="error">{error}</Notice>}
        <TextField label="Motif (facultatif, conservé au journal)" value={reason} onChange={setReason} maxLength={300} />
        <section className="space-y-3">
          <h3 className="text-sm font-semibold">Rôle dans l’organisation</h3>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <SelectField className="flex-1" label="Rôle" value={role} onChange={setRole} options={ASSIGNABLE_ROLES.map((r) => [r, ORG_ROLES[r].label])} hint={ORG_ROLES[role]?.scope} />
            <button type="button" className={`${buttonClass.primary} sm:mt-5`} disabled={busy || role === member.role} onClick={() => void saveRole()}>Changer le rôle</button>
          </div>
        </section>
        <section className="space-y-3 border-t border-slate-100 pt-5 dark:border-slate-800">
          <h3 className="text-sm font-semibold">Accès par hôtel</h3>
          {orgWide && <Notice>Ce rôle couvre déjà tous les hôtels. Les accès ci-dessous ne serviront que si vous passez la personne Directeur ou Analyste.</Notice>}
          {hotels.length === 0 ? <p className="text-sm text-slate-500">Aucun hôtel dans l’organisation.</p> : (
            <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">{hotels.map((h) => (
              <li key={h.id} className="flex flex-col gap-1.5 py-2 sm:flex-row sm:items-center sm:justify-between">
                <span className="min-w-0 text-sm">{h.name}{!h.is_active && <span className="text-xs text-slate-500"> (archivé)</span>}</span>
                <select aria-label={`Accès à ${h.name}`} className={`${inputClass} sm:w-60`} value={access[h.id] ?? ''} disabled={busy} onChange={(e) => setAccess((a) => ({ ...a, [h.id]: e.target.value }))}>
                  <option value="">Aucun accès</option>
                  {(isTechnical ? ['integration'] : HUMAN_HOTEL_ROLES).map((r) => <option key={r} value={r}>{HOTEL_ROLES[r]}</option>)}
                </select>
              </li>))}</ul>
          )}
          <button type="button" className={buttonClass.primary} disabled={busy || changed.length === 0} onClick={() => void saveAccess()}>{changed.length ? `Enregistrer ${changed.length} accès` : 'Enregistrer les accès'}</button>
        </section>
        <section className="space-y-3 border-t border-slate-100 pt-5 dark:border-slate-800">
          <h3 className="text-sm font-semibold">{member.deactivatedAt ? 'Compte désactivé' : 'Désactiver le compte'}</h3>
          <p className="text-xs text-slate-600 dark:text-slate-300">{member.deactivatedAt ? 'La réactivation rend le rôle et les accès affichés ci-dessus.' : 'L’accès est coupé immédiatement, même si la personne est connectée. Son historique est conservé et le compte peut être réactivé.'}</p>
          {member.deactivatedAt ? <button type="button" className={buttonClass.secondary} disabled={busy} onClick={() => void setActive(true)}>Réactiver</button>
            : confirmOff ? <div className="flex flex-wrap gap-2"><button type="button" className={dangerButton} disabled={busy} onClick={() => void setActive(false)}>Confirmer la désactivation</button><button type="button" className={buttonClass.secondary} onClick={() => setConfirmOff(false)}>Annuler</button></div>
            : <button type="button" className={dangerButton} disabled={busy} onClick={() => setConfirmOff(true)}>Désactiver</button>}
        </section>
      </div>
    </Dialog>
  );
};
