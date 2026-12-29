import React, { useState } from 'react';
import { Badge, buttonClass, KpiTile, Panel } from '../../components/ui/primitives';
import { hotelGet, useLoad } from '../api';
import type { TabProps } from './StrategiesView';
import type { OverbookingData } from './types';
import { dateFr, day, Loaded, money, muted, Notice, num, pct, periodText, RowTh, SelectField, TableWrap, Td, Th, TextField, WEEKDAYS } from './ui';
import { RestrictionForm, type RestrictionTarget } from './RestrictionForm';
import { SettingsEditor } from './SettingsEditor';

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function OverbookingTab({ supabase, hotel, showToast, ov, reloadOverview }: TabProps) {
  const [from, setFrom] = useState(ov.today), [length, setLength] = useState('31'), [settings, setSettings] = useState(false), [target, setTarget] = useState<RestrictionTarget | null>(null);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && from >= ov.today, to = valid ? addDays(from, Number(length) - 1) : '';
  const state = useLoad(() => valid ? hotelGet<OverbookingData>(supabase, hotel.id, 'restrictions/overbooking', { from, to }) : Promise.reject(new Error('Choisissez une date à partir d\'aujourd\'hui.')), [supabase, hotel.id, from, to]);
  const d = state.data;
  return (
    <div className="space-y-5">
      <Panel>
        <div className="flex flex-wrap items-end gap-3">
          <TextField label="À partir du" type="date" value={from} min={ov.today} onChange={setFrom} className="w-40" />
          <SelectField label="Durée" value={length} onChange={setLength} className="w-36" options={[['14', '2 semaines'], ['31', '1 mois'], ['62', '2 mois']].map(([value, label]) => ({ value, label }))} />
          {ov.canEdit && <button type="button" className={buttonClass.secondary} onClick={() => setSettings(true)}>Coûts et plafonds</button>}
        </div>
      </Panel>
      <Loaded state={state} lines={10}>{(data) => <Body data={data} canEdit={data.canEdit} close={(date) => {
        const plan = data.discountedPlans[0], n = data.nights.find((x) => x.date === date)!;
        setTarget({ key: `protection:${date}:${plan.id}`, draft: { label: `Fermer ${plan.code} pour garder ${n.protect} chambre(s)`, origin: 'room_protection', dateFrom: date, dateTo: date, ratePlanId: plan.id, stopSell: true, reason: `Il reste ${n.roomsLeft} chambre(s). D'après 26 semaines d'historique, ${n.protect} sont à garder pour les ventes des ${data.protectionLeadDays} derniers jours, en moyenne mieux payées.` } });
      }} />}</Loaded>
      {settings && <SettingsEditor ov={ov} supabase={supabase} hotelId={hotel.id} onClose={() => setSettings(false)} onSaved={() => { setSettings(false); showToast('Hypothèses enregistrées'); reloadOverview(); state.reload(); }} />}
      {target && d && <RestrictionForm target={target} scope={{ roomTypes: ov.roomTypes, ratePlans: d.discountedPlans, channels: [], today: ov.today }} currency={ov.currency} supabase={supabase} hotelId={hotel.id} onClose={() => setTarget(null)} onSaved={() => { setTarget(null); showToast('Proposition enregistrée : à accepter dans l\'onglet Restrictions'); }} />}
    </div>
  );
}

function Body({ data, canEdit, close }: { data: OverbookingData; canEdit: boolean; close: (date: string) => void }) {
  const e = data.estimate, m = data.margin, cur = data.currency, max = Math.max(0, ...data.nights.map((n) => n.overbooking.rooms));
  const missing = [m.commissionPct === null && 'commission', m.variableCost === null && 'coût variable', m.adr === null && 'prix moyen'].filter(Boolean).join(', ');
  return (
    <div className="space-y-5">
      {data.unavailable.length > 0 && <Notice tone="warning">{data.unavailable.map((u) => `${u.field[0].toUpperCase()}${u.field.slice(1)} : ${u.reason}`).join(' ')}</Notice>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label="Absences et annulations de dernière minute" value={e.rate === null ? null : pct(100 * e.rate)} unavailableReason="Aucune réservation jugeable sur 12 mois."
          hint={e.rate === null ? undefined : `${num(e.noShows)} absences et ${num(e.lateCancellations)} annulations sur ${num(e.judged)} chambres encore réservées la veille, ${periodText(e.from, e.to)}. Borne basse retenue : ${pct(100 * (e.low ?? 0))}.`} />
        <KpiTile label="Marge d'une chambre vendue" value={m.value === null ? null : money(m.value, cur)} unavailableReason={`Manque : ${missing}.`} hint={`Prix moyen ${money(m.adr, cur)} moins commission ${pct(m.commissionPct, 2)} et coût variable ${money(m.variableCost, cur)}.`} />
        <KpiTile label="Coût de délogement" value={data.settings.walkCost === null ? null : money(data.settings.walkCost, cur)} unavailableReason="À saisir dans « Coûts et plafonds »." hint="Par client qu'il faudrait reloger." />
        <KpiTile label="Surréservation conseillée au plus" value={num(max)} hint={`Chambres au-delà de la capacité sur une nuit. Plafond : ${pct(data.settings.maxPct)}.`} />
      </div>
      <Panel title="Surréservation et protection par nuit" bodyClassName="p-0" subtitle="La surréservation porte sur tout l'hôtel. Elle reste à zéro dès qu'une donnée manque ou que la demande prévue ne remplit pas l'hôtel. Conseil à appliquer vous-même dans le PMS.">
        <TableWrap label="Surréservation et protection par nuit" className="max-h-[32rem] overflow-y-auto">
          <thead className="sticky top-0 bg-white dark:bg-slate-900"><tr><Th>Nuit</Th><Th right>Capacité</Th><Th right>Réservées</Th><Th right>Demande prévue</Th><Th right>Surréserver</Th><Th>Raison</Th><Th right>Risque de délogement</Th><Th>Protection tardive</Th></tr></thead>
          <tbody>{data.nights.map((n) => (
            <tr key={n.date}><RowTh><span className="whitespace-nowrap">{day(n.date)}</span></RowTh><Td right>{num(n.capacity)}</Td><Td right>{num(n.booked)}</Td><Td right>{num(n.unconstrained)}</Td>
              <Td right className="font-semibold">{num(n.overbooking.rooms)}</Td><Td className="min-w-64">{n.overbooking.reason}</Td>
              <Td right>{n.overbooking.rooms > 0 && n.overbooking.walkProbability !== null ? `${pct(100 * n.overbooking.walkProbability)}, soit ${num(n.overbooking.expectedWalked, 2)} client(s)` : '—'}</Td>
              <Td className="min-w-40">{n.protectionTriggered ? <div className="space-y-1"><Badge tone="warning">Garder {n.protect}, reste {num(n.roomsLeft)}</Badge>{canEdit && data.discountedPlans.length > 0 && <button type="button" className={`block ${buttonClass.link}`} onClick={() => close(n.date)}>Proposer de fermer {data.discountedPlans[0].code}</button>}</div> : n.protect > 0 ? <span className={muted}>Seuil {n.protect}, non atteint</span> : <span className={muted}>Sans objet</span>}</Td></tr>
          ))}</tbody>
        </TableWrap>
      </Panel>
      <Panel title="Chambres à garder pour la demande tardive" bodyClassName="p-0" subtitle={`Compare, sur 26 semaines, le revenu net des ventes des ${data.protectionLeadDays} derniers jours à celui des ventes plus anciennes. Une chambre n'est gardée que si l'attente rapporte en moyenne davantage.`}>
        <TableWrap label="Protection par jour de semaine">
          <thead><tr><Th>Nuit de</Th><Th right>Ventes tardives par nuit</Th><Th right>Net tardif</Th><Th right>Net anticipé</Th><Th right>À garder</Th><Th>Raison</Th></tr></thead>
          <tbody>{WEEKDAYS.map(([w, l]) => { const p = data.protection.find((x) => x.weekday === w)!; return <tr key={w}><RowTh>{l}</RowTh><Td right>{num(p.lateMean, 1)}</Td><Td right>{money(p.lateNet, cur, 0)}</Td><Td right>{money(p.earlyNet, cur, 0)}</Td><Td right className="font-semibold">{num(p.rooms)}</Td><Td className="min-w-56">{p.reason} <span className={muted}>({num(p.sampleNights)} nuits)</span></Td></tr>; })}</tbody>
        </TableWrap>
        {!data.discountedPlans.length && <p className={`px-5 py-3 ${muted}`}>Aucun plan tarifaire à prix réduit actif : il n'y a rien à fermer pour protéger ces chambres.</p>}
      </Panel>
      <p className={muted}>Calcul du {dateFr(data.asOf.slice(0, 10))}. Conseils seulement : rien n'est transmis au PMS.</p>
    </div>
  );
}
