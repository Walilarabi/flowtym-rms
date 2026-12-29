import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { Badge, buttonClass, EmptyState, Panel } from '../../components/ui/primitives';
import { OBJECTIVE_LABELS } from '../../../supabase/functions/revenue-api/_shared/pricingStrategy.ts';
import { hotelGet, hotelPost, useLoad } from '../api';
import type { TabProps } from './StrategiesView';
import type { Assignment, Preview, Strategy } from './types';
import { Busy, DASH, Dialog, day, dateFr, Loaded, money, muted, Notice, num, pct, periodText, RowTh, SelectField, TableWrap, Td, Th, TextField, useAction, weekdaysText } from './ui';
import { StrategyEditor } from './StrategyEditor';
import { AssignmentEditor } from './AssignmentEditor';
import { SettingsEditor } from './SettingsEditor';
import { Journal } from './Journal';

const guards = (s: Strategy, currency: string) => {
  const p = s.params;
  if (!p) return 'Réglages illisibles';
  return [
    p.floor !== null && `min. ${money(p.floor, currency)}`, p.ceiling !== null && `max. ${money(p.ceiling, currency)}`, p.maxChangePct !== null && `variation ${pct(p.maxChangePct)} au plus`,
    p.intensity !== 1 && `amplitude × ${num(p.intensity, 2)}`, p.objective !== 'engine' && `échelle ± ${pct(p.ladderPct)}`, p.robustness === 'central' && p.objective !== 'engine' && 'scénario central seul',
  ].filter(Boolean).join(', ') || 'ceux de l\'hôtel';
};

export function StrategiesTab({ supabase, hotel, showToast, ov, reloadOverview }: TabProps) {
  const [editing, setEditing] = useState<Strategy | 'new' | null>(null);
  const [assigning, setAssigning] = useState<Partial<Assignment> | null>(null);
  const [settings, setSettings] = useState(false);
  const [removing, setRemoving] = useState<{ title: string; text: string; path: string; body: Record<string, unknown>; done: string } | null>(null);
  const [stamp, setStamp] = useState(0);
  const nameOf = (id: string) => ov.strategies.find((s) => s.id === id)?.name ?? 'Stratégie archivée';
  const roomOf = (id: string | null) => id ? ov.roomTypes.find((r) => r.id === id)?.name ?? 'Typologie inactive' : 'Tout l\'hôtel';
  const done = (message: string) => { showToast(message); setStamp((s) => s + 1); reloadOverview(); };
  const { economics: e, elasticity } = ov, cur = ov.currency;
  return (
    <div className="space-y-5">
      <Panel title="Stratégies de l'hôtel" bodyClassName="p-0"
        subtitle="Une stratégie règle le moteur de recommandation : objectif, amplitude, garde-fous. Elle peut seulement resserrer les limites de l'hôtel."
        actions={ov.canEdit && <button type="button" className={buttonClass.primary} onClick={() => setEditing('new')}><Plus size={14} aria-hidden />Nouvelle</button>}>
        {ov.strategies.length ? (
          <TableWrap label="Stratégies enregistrées">
            <thead><tr><Th>Stratégie</Th><Th>Objectif</Th><Th>Garde-fous</Th><Th right>Affectations</Th><Th>Modifiée</Th>{ov.canEdit && <Th>Actions</Th>}</tr></thead>
            <tbody>{ov.strategies.map((s) => {
              const model = ov.catalog.find((c) => c.kind === s.kind), used = ov.assignments.filter((a) => a.strategyId === s.id).length;
              return (
                <tr key={s.id}>
                  <RowTh>{s.name}<span className={`block font-normal ${muted}`}>{model?.label ?? s.kind}, version {s.version}</span></RowTh>
                  <Td>{s.params ? OBJECTIVE_LABELS[s.params.objective] : <Badge tone="warning">À corriger</Badge>}</Td>
                  <Td className="min-w-44">{guards(s, cur)}</Td>
                  <Td right>{used || 'aucune'}</Td>
                  <Td className="whitespace-nowrap">{dateFr(s.updatedAt.slice(0, 10))}</Td>
                  {ov.canEdit && <Td><div className="flex flex-wrap gap-x-3 gap-y-1">
                    <button type="button" className={buttonClass.link} onClick={() => setAssigning({ strategyId: s.id })} aria-label={`Affecter ${s.name}`}>Affecter</button>
                    <button type="button" className={buttonClass.link} onClick={() => setEditing(s)} aria-label={`Modifier ${s.name}`}>Modifier</button>
                    <button type="button" className={buttonClass.link} aria-label={`Archiver ${s.name}`} onClick={() => setRemoving({ title: 'Archiver la stratégie', text: `« ${s.name} » ne sera plus proposée. Son historique reste consultable.`, path: 'strategies/save', body: { id: s.id, expectedVersion: s.version, archived: true }, done: 'Stratégie archivée' })}>Archiver</button>
                  </div></Td>}
                </tr>
              );
            })}</tbody>
          </TableWrap>
        ) : <EmptyState title="Aucune stratégie" description="Sans stratégie, le moteur applique les réglages tarifaires de l'hôtel. Créez-en une pour viser un objectif ou resserrer les limites sur certaines dates." />}
      </Panel>

      <Panel title="Affectations" bodyClassName="p-0" subtitle="À chaque nuit et typologie, une seule stratégie s'applique : priorité la plus haute, puis la plus précise, puis la période la plus courte."
        actions={ov.canEdit && ov.strategies.length > 0 && <button type="button" className={buttonClass.secondary} onClick={() => setAssigning({})}>Affecter</button>}>
        {ov.ambiguousOverlaps.length > 0 && <div className="px-5 pt-4"><Notice tone="warning">
          {ov.ambiguousOverlaps.map(([a, b]) => { const x = ov.assignments.find((q) => q.id === a), y = ov.assignments.find((q) => q.id === b); return x && y ? `« ${nameOf(x.strategyId)} » et « ${nameOf(y.strategyId)} » se croisent à égalité` : ''; }).filter(Boolean).join(' ; ')}. La plus récente l'emporte : donnez-leur des priorités différentes pour en décider.
        </Notice></div>}
        {ov.assignments.length ? (
          <TableWrap label="Affectations actives">
            <thead><tr><Th>Stratégie</Th><Th>Portée</Th><Th>Période</Th><Th>Jours</Th><Th right>Priorité</Th>{ov.canEdit && <Th>Actions</Th>}</tr></thead>
            <tbody>{ov.assignments.map((a) => (
              <tr key={a.id}>
                <RowTh>{nameOf(a.strategyId)}</RowTh><Td>{roomOf(a.roomTypeId)}</Td><Td className="whitespace-nowrap">{periodText(a.dateFrom, a.dateTo)}</Td><Td>{weekdaysText(a.weekdays)}</Td><Td right>{a.priority}</Td>
                {ov.canEdit && <Td><div className="flex gap-3">
                  <button type="button" className={buttonClass.link} onClick={() => setAssigning(a)}>Modifier</button>
                  <button type="button" className={buttonClass.link} onClick={() => setRemoving({ title: 'Retirer l\'affectation', text: `« ${nameOf(a.strategyId)} » ne s'appliquera plus (${periodText(a.dateFrom, a.dateTo)}, ${roomOf(a.roomTypeId).toLowerCase()}).`, path: 'strategies/assignments/save', body: { id: a.id, expectedVersion: a.version, isActive: false }, done: 'Affectation retirée' })}>Retirer</button>
                </div></Td>}
              </tr>
            ))}</tbody>
          </TableWrap>
        ) : <EmptyState compact title="Aucune affectation" description="Le moteur suit les réglages de l'hôtel sur toutes les dates." />}
      </Panel>

      <EffectivePanel key={stamp} supabase={supabase} hotelId={hotel.id} today={ov.today} />

      <Panel title="Hypothèses économiques" subtitle="Servent à estimer l'effet d'un prix, d'une restriction ou d'une surréservation. Une valeur inconnue reste inconnue."
        actions={ov.canEdit && <button type="button" className={buttonClass.secondary} onClick={() => setSettings(true)}>Modifier</button>}>
        <dl className="grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {([
            ['Sensibilité au prix (élasticité)', `${num(elasticity.low, 2)} / ${num(elasticity.central, 2)} / ${num(elasticity.high, 2)}`, `${elasticity.basis === 'measured' ? 'Mesurée' : 'Hypothèse'}. ${elasticity.source}. −1,2 : 10 % plus cher fait perdre environ 11 % de la demande.`],
            ['Commission moyenne', pct(e.commissionPct, 2), e.sources.commission ?? 'Inconnue : le revenu net n\'est pas calculé.'],
            ['Coût variable par chambre occupée', money(e.variableCostPerRoom, cur), e.sources.variableCost ?? 'Non saisi : la stratégie Rentabilité et la surréservation sont indisponibles.'],
            ['Dépenses annexes par chambre', money(e.ancillaryPerRoom, cur), e.sources.ancillary ?? 'Non mesurées : le revenu total se limite à l\'hébergement.'],
            ['Coût de délogement', money(ov.settings.walkCost, cur), ov.settings.walkCost === null ? 'Non saisi : aucune surréservation proposée.' : 'Saisi : relogement, transport et geste commercial.'],
            ['Surréservation', `${pct(ov.settings.overbookingMaxPct)} de la capacité au plus`, `À partir de ${num(ov.settings.overbookingMinSample)} réservations observées.`],
          ] as const).map(([label, value, hint]) => <div key={label}><dt className={muted}>{label}</dt><dd className="mt-0.5 font-medium tabular-nums">{value === DASH ? 'Inconnu' : value}</dd><dd className={`mt-0.5 ${muted}`}>{hint}</dd></div>)}
        </dl>
      </Panel>
      <Journal key={`j${stamp}`} supabase={supabase} hotelId={hotel.id} path="strategies/history" title="Journal des stratégies" />

      {editing && <StrategyEditor ov={ov} strategy={editing === 'new' ? null : editing} supabase={supabase} hotelId={hotel.id} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); done('Stratégie enregistrée'); }} />}
      {assigning && <AssignmentEditor ov={ov} initial={assigning} supabase={supabase} hotelId={hotel.id} onClose={() => setAssigning(null)} onSaved={() => { setAssigning(null); done('Affectation enregistrée'); }} />}
      {settings && <SettingsEditor ov={ov} supabase={supabase} hotelId={hotel.id} onClose={() => setSettings(false)} onSaved={() => { setSettings(false); done('Hypothèses enregistrées'); }} />}
      {removing && <ConfirmDialog {...removing} confirm={removing.title.split(' ')[0]} onClose={() => setRemoving(null)}
        onConfirm={async (reason) => { await hotelPost(supabase, hotel.id, removing.path, { ...removing.body, reason }); const m = removing.done; setRemoving(null); done(m); }} />}
    </div>
  );
}

export function ConfirmDialog({ title, text, confirm, onClose, onConfirm }: { title: string; text: string; confirm: string; onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState(''), { busy, error, run } = useAction();
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="space-y-4" onSubmit={(ev) => { ev.preventDefault(); void run(() => onConfirm(reason)); }}>
        <p className="text-sm">{text}</p>
        <TextField label="Motif (facultatif, conservé au journal)" value={reason} onChange={setReason} maxLength={500} />
        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex justify-end gap-2"><button type="button" className={buttonClass.secondary} onClick={onClose}>Annuler</button><button type="submit" disabled={busy} className={buttonClass.primary}><Busy on={busy} />{confirm}</button></div>
      </form>
    </Dialog>
  );
}

function EffectivePanel({ supabase, hotelId, today }: { supabase: TabProps['supabase']; hotelId: string; today: string }) {
  const [from, setFrom] = useState(today), [length, setLength] = useState('14');
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && from >= today;
  const to = valid ? new Date(Date.parse(`${from}T00:00:00Z`) + (Number(length) - 1) * 86_400_000).toISOString().slice(0, 10) : '';
  const state = useLoad(() => valid ? hotelGet<Preview>(supabase, hotelId, 'strategies/preview', { from, to }) : Promise.reject(new Error('Choisissez une date à partir d\'aujourd\'hui.')), [supabase, hotelId, from, to]);
  return (
    <Panel title="Stratégie appliquée par nuit" bodyClassName="p-0" subtitle="Résultat des règles de priorité, avec la raison du choix quand plusieurs affectations se croisent.">
      <div className="flex flex-wrap items-end gap-3 px-5 py-4">
        <TextField label="À partir du" type="date" value={from} min={today} onChange={setFrom} className="w-40" />
        <SelectField label="Durée" value={length} onChange={setLength} className="w-36" options={[['14', '2 semaines'], ['31', '1 mois'], ['92', '3 mois']].map(([value, label]) => ({ value, label }))} />
      </div>
      <Loaded state={state}>{(p) => (
        <TableWrap label="Stratégie appliquée par nuit et typologie" className="max-h-96 overflow-y-auto">
          <thead className="sticky top-0 bg-white dark:bg-slate-900"><tr><Th>Nuit</Th>{p.roomTypes.map((r) => <Th key={r.id}>{r.name}</Th>)}</tr></thead>
          <tbody>{p.nights.map((n) => (
            <tr key={n.date}><RowTh><span className="whitespace-nowrap">{day(n.date)}</span></RowTh>
              {n.cells.map((c) => <Td key={c.roomTypeId}>{c.strategy ? <><span>{c.strategy.name}</span>{c.strategy.overridden > 0 && <span className={`block ${muted}`}>{c.strategy.reason}</span>}</> : <span className={muted}>Réglages de l'hôtel</span>}</Td>)}</tr>
          ))}</tbody>
        </TableWrap>
      )}</Loaded>
    </Panel>
  );
}
