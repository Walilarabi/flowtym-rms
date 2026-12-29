import React, { useState } from 'react';
import { Badge, buttonClass, EmptyState, Panel } from '../../components/ui/primitives';
import type { RestrictionsData, Rule } from './types';
import { dateFr, Dialog, muted, periodText, RowTh, TableWrap, Td, Th, weekdaysText } from './ui';
import { originLabel, restrictionText, SimulationResult } from './RestrictionForm';

export function RulesPanel({ data, currency, decide, edit, actions }: { data: RestrictionsData; currency: string; decide: (r: Rule, a: 'accept' | 'reject' | 'lift') => void; edit: (r: Rule) => void; actions: React.ReactNode }) {
  const [detail, setDetail] = useState<Rule | null>(null);
  const scope = (r: Rule) => [data.roomTypes.find((x) => x.id === r.roomTypeId)?.name ?? (r.roomTypeId ? 'typologie inactive' : 'toutes typologies'), data.ratePlans.find((x) => x.id === r.ratePlanId)?.code ?? (r.ratePlanId ? 'plan inactif' : 'tous plans'), r.channel ?? 'tous canaux'].join(', ');
  return (
    <Panel title="Propositions et restrictions acceptées" bodyClassName="p-0" subtitle="Toutes celles dont la période n'est pas terminée, quel que soit le filtre ci-dessus." actions={actions}>
      {data.rules.length ? (
        <TableWrap label="Propositions et restrictions acceptées">
          <thead><tr><Th>Restriction</Th><Th>Effet</Th><Th>Période</Th><Th>Portée</Th><Th>Statut</Th><Th>Réexamen</Th><Th>Actions</Th></tr></thead>
          <tbody>{data.rules.map((r) => (
            <tr key={r.id}>
              <RowTh><span className="block min-w-40">{r.label}</span><span className={`block font-normal ${muted}`}>{originLabel(r.origin)}</span></RowTh>
              <Td className="min-w-36">{restrictionText(r)}</Td>
              <Td className="whitespace-nowrap">{periodText(r.dateFrom, r.dateTo)}<span className={`block ${muted}`}>{weekdaysText(r.weekdays)}</span></Td>
              <Td className="min-w-40">{scope(r)}</Td>
              <Td>{r.status === 'accepted' ? <><Badge tone="positive">Acceptée</Badge><span className={`mt-1 block ${muted}`}>{r.storage === 'calendar' ? 'au calendrier tarifaire' : 'règle conservée ici'}</span></> : <Badge tone="warning">À décider</Badge>}</Td>
              <Td className="whitespace-nowrap">{dateFr(r.reviewDate)}{r.reviewDue && <span className="block"><Badge tone="warning">À réexaminer</Badge></span>}</Td>
              <Td><div className="flex flex-wrap gap-x-3 gap-y-1">
                <button type="button" className={buttonClass.link} onClick={() => setDetail(r)} aria-label={`Détail ${r.label}`}>Détail</button>
                {data.canEdit && (r.status === 'proposed' ? <>
                  <button type="button" className={buttonClass.link} onClick={() => decide(r, 'accept')} aria-label={`Accepter ${r.label}`}>Accepter</button>
                  <button type="button" className={buttonClass.link} onClick={() => edit(r)} aria-label={`Modifier ${r.label}`}>Modifier</button>
                  <button type="button" className={buttonClass.link} onClick={() => decide(r, 'reject')} aria-label={`Rejeter ${r.label}`}>Rejeter</button>
                </> : <button type="button" className={buttonClass.link} onClick={() => decide(r, 'lift')} aria-label={`Lever ${r.label}`}>Lever</button>)}
              </div></Td>
            </tr>
          ))}</tbody>
        </TableWrap>
      ) : <EmptyState compact title="Aucune restriction en cours" description="Partez d'une suggestion ou créez-en une." />}
      {detail && <Dialog wide title={detail.label} subtitle={`${restrictionText(detail)}, ${periodText(detail.dateFrom, detail.dateTo)}, ${scope(detail)}. Version ${detail.version}.`} onClose={() => setDetail(null)}>
        <div className="space-y-4"><p className="text-sm">{detail.reason}</p>
          {detail.evidence?.simulation ? <SimulationResult s={detail.evidence.simulation} orphaned={detail.evidence.orphaned} currency={currency} /> : <p className={muted}>Aucune simulation enregistrée.</p>}
          <p className={muted}>Simulation figée à l'enregistrement de la proposition.</p></div>
      </Dialog>}
    </Panel>
  );
}
