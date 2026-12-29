import React, { useState } from 'react';
import { Badge, buttonClass, EmptyState, Panel } from '../../components/ui/primitives';
import { orgPost } from '../api';
import type { ModuleViewProps } from '../types';
import { HotelProfileFields, emptyProfile, profilePayload } from './HotelProfileFields';
import { OnboardingWizard } from './OnboardingWizard';
import { dangerButton, formatNumber, Notice, tdClass, TextField, thClass, useAction, type OrgHotel, type TabProps } from './shared';

type Props = TabProps & { currentHotelId: string; visibleHotelIds: string[]; onOrganizationCreated: (id: string) => void } & Pick<ModuleViewProps, 'onNavigate' | 'onSelectHotel'>;

export const HotelsTab: React.FC<Props> = (props) => {
  const { supabase, me, hotels, organizationId, reloadHotels, showToast, currentHotelId, visibleHotelIds, onOrganizationCreated } = props;
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const state = useAction();
  const manageable = (h: OrgHotel) => me.canAdmin || me.role === 'revenue_manager' || me.hotelRoles.some((r) => r.hotelId === h.id && r.role === 'revenue_manager');
  const open = hotels.find((h) => h.id === openId);

  const setActive = async (h: OrgHotel, active: boolean) => {
    const done = await state.run(() => orgPost(supabase, 'admin/hotels/active', { organizationId, hotelId: h.id, active }));
    setConfirm(null);
    if (done) { showToast(active ? 'Hôtel restauré' : 'Hôtel archivé, données conservées'); reloadHotels(); }
  };
  if (open) return <OnboardingWizard {...props} hotel={open} onClose={() => { setOpenId(null); reloadHotels(); }} />;

  const missing = hotels.some((h) => h.is_active && !visibleHotelIds.includes(h.id)) && !me.isPlatformAdmin;
  return (
    <>
      {me.isPlatformAdmin && <CreateOrganization {...props} onCreated={onOrganizationCreated} />}
      {creating && <CreateHotel {...props} onCancel={() => setCreating(false)} onCreated={(id) => { setCreating(false); reloadHotels(); setOpenId(id); }} />}
      <Panel title="Hôtels" subtitle="Le démarrage se reprend là où vous l’avez laissé. Son avancement vient des données enregistrées." bodyClassName=""
        actions={me.canAdmin && !creating ? <button type="button" className={buttonClass.primary} disabled={!organizationId} onClick={() => setCreating(true)}>Ajouter un hôtel</button> : undefined}>
        {(state.error || missing) && <div className="space-y-2 p-4">{state.error && <Notice tone="error">{state.error}</Notice>}
          {missing && <Notice tone="warning">Un hôtel ajouté n’apparaît dans le sélecteur du haut qu’après rechargement. <button type="button" className="font-semibold underline" onClick={() => window.location.reload()}>Recharger l’application</button></Notice>}</div>}
        {hotels.length === 0 ? <EmptyState title="Aucun hôtel" description={me.canAdmin ? 'Ajoutez un premier hôtel pour commencer.' : 'Demandez un accès à votre administrateur.'} /> : (
          <div className="relative overflow-x-auto"><table className="w-full min-w-[640px]">
            <thead className="border-b border-slate-100 dark:border-slate-800"><tr>{['Hôtel', 'Ville', 'Chambres', 'État'].map((h) => <th key={h} scope="col" className={thClass}>{h}</th>)}<th scope="col" className={thClass}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{hotels.map((h) => (
              <tr key={h.id}><td className={`${tdClass} font-semibold`}>{h.name}{h.id === currentHotelId && <span className="font-normal text-slate-500"> (ouvert)</span>}</td><td className={tdClass}>{h.city ?? '-'}</td><td className={`${tdClass} tabular-nums`}>{h.room_count === null ? 'Non renseigné' : formatNumber(h.room_count)}</td>
                <td className={tdClass}><Badge tone={h.is_active ? 'positive' : 'neutral'}>{h.is_active ? 'Actif' : 'Archivé'}</Badge></td>
                <td className={tdClass}><div className="flex flex-wrap justify-end gap-2">
                  {h.is_active && <button type="button" className={buttonClass.secondary} aria-label={`Démarrage de ${h.name}`} onClick={() => setOpenId(h.id)}>{manageable(h) ? 'Démarrage' : 'Voir le démarrage'}</button>}
                  {me.canAdmin && (!h.is_active ? <button type="button" className={buttonClass.secondary} disabled={state.busy} aria-label={`Restaurer ${h.name}`} onClick={() => void setActive(h, true)}>Restaurer</button>
                    : confirm === h.id ? <><button type="button" className={dangerButton} disabled={state.busy} onClick={() => void setActive(h, false)}>Confirmer l’archivage</button><button type="button" className={buttonClass.secondary} onClick={() => setConfirm(null)}>Annuler</button></>
                    : <button type="button" className={dangerButton} aria-label={`Archiver ${h.name}`} onClick={() => setConfirm(h.id)}>Archiver</button>)}
                </div></td></tr>))}</tbody>
          </table></div>
        )}
      </Panel>
    </>
  );
};

const CreateHotel: React.FC<Props & { onCancel: () => void; onCreated: (id: string) => void }> = ({ supabase, organizationId, onCancel, onCreated, showToast }) => {
  const [profile, setProfile] = useState(emptyProfile);
  const [rooms, setRooms] = useState('');
  const { busy, error, run } = useAction();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const done = await run(() => orgPost<{ hotel: { id: string; name: string } }>(supabase, 'admin/hotels', { organizationId, fields: { ...profilePayload(profile), roomCount: rooms ? Number(rooms) : null } }));
    if (done) { showToast(`${done.hotel.name} créé`); onCreated(done.hotel.id); }
  };
  return (
    <Panel title="Nouvel hôtel" subtitle="Le nombre d’hôtels est limité par votre offre.">
      <form onSubmit={submit} className="space-y-4">
        <HotelProfileFields value={profile} onChange={setProfile} />
        <TextField className="max-w-xs" label="Nombre de chambres" type="number" min={1} max={10000} value={rooms} onChange={setRooms} hint="Nécessaire au taux d’occupation. Peut être complété ensuite." />
        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex flex-wrap gap-2"><button type="submit" className={buttonClass.primary} disabled={busy}>{busy ? 'Création…' : 'Créer et poursuivre'}</button><button type="button" className={buttonClass.secondary} onClick={onCancel}>Annuler</button></div>
      </form>
    </Panel>
  );
};

const CreateOrganization: React.FC<Props & { onCreated: (id: string) => void }> = ({ supabase, showToast, onCreated }) => {
  const [name, setName] = useState('');
  const [trial, setTrial] = useState('');
  const { busy, error, run } = useAction();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const done = await run(() => orgPost<{ organization: { id: string; name: string } }>(supabase, 'admin/organizations', { name, trialDays: trial ? Number(trial) : null }));
    if (done) { showToast(`Organisation ${done.organization.name} créée`); onCreated(done.organization.id); }
  };
  return (
    <Panel title="Nouvelle organisation" subtitle="Réservé à l’équipe FLOWTYM. Créez ensuite son premier hôtel, puis invitez son administrateur.">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-[1fr_12rem_auto] sm:items-start">
        <TextField label="Nom" required minLength={2} maxLength={120} value={name} onChange={setName} />
        <TextField label="Essai, en jours (facultatif)" type="number" min={1} max={365} value={trial} onChange={setTrial} />
        <button type="submit" className={`${buttonClass.primary} sm:mt-5`} disabled={busy}>Créer</button>
      </form>
      {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
    </Panel>
  );
};
