import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass, EmptyState, Panel } from '../../components/ui/primitives';
import { hotelGet, useLoad } from '../api';
import type { JournalEntry } from './types';
import { instant, Loaded, RowTh, TableWrap, Td, Th } from './ui';

const TYPES: Record<string, string> = { strategy: 'Stratégie', assignment: 'Affectation', settings: 'Hypothèses', restriction: 'Restriction' };
const FIELDS: Record<string, string> = {
  name: 'nom', kind: 'modèle', params: 'réglages', is_archived: 'archivage', strategy_id: 'stratégie', room_type_id: 'typologie', date_from: 'début', date_to: 'fin', weekdays: 'jours', priority: 'priorité', is_active: 'activité',
  variable_cost_per_room: 'coût variable', commission_pct: 'commission', walk_cost: 'coût de délogement', elasticity_low: 'élasticité basse', elasticity_central: 'élasticité centrale', elasticity_high: 'élasticité haute',
  overbooking_max_pct: 'plafond de surréservation', overbooking_min_sample: 'effectif minimal', status: 'statut', label: 'intitulé', rate_plan_id: 'plan', channel: 'canal', min_stay_arrival: 'durée min. à l\'arrivée',
  min_stay_through: 'durée min. tout séjour', max_stay: 'durée max.', closed_to_arrival: 'arrivées fermées', closed_to_departure: 'départs fermés', stop_sell: 'vente fermée', reason: 'motif', review_date: 'réexamen',
};
const STATUS: Record<string, string> = { proposed: 'proposée', accepted: 'acceptée', rejected: 'rejetée', lifted: 'levée' };
const show = (k: string, v: unknown): string => v === null || v === undefined ? 'vide' : k === 'status' ? STATUS[String(v)] ?? String(v) : typeof v === 'boolean' ? (v ? 'oui' : 'non') : typeof v === 'number' ? String(v).replace('.', ',') : typeof v === 'object' ? 'modifiés' : String(v);
function change(e: JournalEntry) {
  if (!e.before) return 'Création';
  if (e.after?.is_archived === true && e.before.is_archived !== true) return 'Archivage';
  if (e.after?.is_active === false && e.before.is_active !== false) return 'Retrait';
  const keys = Object.keys(FIELDS).filter((k) => JSON.stringify(e.before?.[k]) !== JSON.stringify(e.after?.[k]));
  return keys.length ? keys.map((k) => k.endsWith('_id') || k === 'params' || k === 'weekdays' ? `${FIELDS[k]} (changement)` : `${FIELDS[k]} : ${show(k, e.before?.[k])} → ${show(k, e.after?.[k])}`).join(' ; ') : 'Enregistrement sans changement';
}

export function Journal({ supabase, hotelId, path, title }: { supabase: SupabaseClient; hotelId: string; path: string; title: string }) {
  const [all, setAll] = useState(false);
  const state = useLoad(() => hotelGet<{ data: JournalEntry[] }>(supabase, hotelId, path), [supabase, hotelId, path]);
  return (
    <Panel title={title} bodyClassName="p-0" subtitle="Inaltérable : qui a changé quoi, quand et pourquoi. 100 dernières écritures.">
      <Loaded state={state}>{({ data }) => data.length ? (
        <>
          <TableWrap label={title}>
            <thead><tr><Th>Date</Th><Th>Objet</Th><Th>Changement</Th><Th>Motif</Th><Th>Auteur</Th></tr></thead>
            <tbody>{(all ? data : data.slice(0, 6)).map((e) => {
              const s = e.after ?? e.before;
              return <tr key={e.id}><RowTh><span className="whitespace-nowrap tabular-nums">{instant(e.at)}</span></RowTh><Td>{TYPES[e.type] ?? e.type}{(s?.name || s?.label) ? ` « ${String(s.name ?? s.label)} »` : ''}, v{e.version}</Td><Td className="min-w-56">{change(e)}</Td><Td>{e.reason ?? '—'}</Td><Td>{e.author ?? 'Utilisateur supprimé'}</Td></tr>;
            })}</tbody>
          </TableWrap>
          {data.length > 6 && <div className="px-5 py-3"><button type="button" className={buttonClass.link} aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Réduire' : `Voir les ${data.length} écritures`}</button></div>}
        </>
      ) : <EmptyState compact title="Aucune écriture" />}</Loaded>
    </Panel>
  );
}
