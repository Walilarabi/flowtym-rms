import React from 'react';
import { Badge, EmptyState, Panel, buttonClass } from '../../components/ui/primitives';
import { sourceLabel } from '../../components/ingestion/ingestionUi';
import { FEED_LABEL, age, moment, td, th, type Overview } from './connectorsApi';

const FRESH = { fresh: { label: 'À jour', tone: 'positive' }, late: { label: 'En retard', tone: 'warning' }, no_sla: { label: 'Sans échéance', tone: 'neutral' }, unknown: { label: 'Date inconnue', tone: 'neutral' } } as const;
const TRANSPORT: Record<string, string> = { file: 'Fichier', manual: 'Saisie', api: 'API', n8n: 'n8n', pull: 'Connecteur', dedicated_import: 'Import dédié', other: 'Autre' };
const CONNECTION: Record<string, string> = { not_configured: 'non configurée', configured: 'configurée, jamais vérifiée', connected: 'déclarée connectée', degraded: 'dégradée', error: 'en erreur', disabled: 'désactivée' };

export const FeedsPanel: React.FC<{ data: Overview; onImport: () => void }> = ({ data, onImport }) => (
  <div className="space-y-6">
    <Panel title="Données réelles de l'hôtel" subtitle="Dernière alimentation réussie par source, quel que soit le moyen : fichier, saisie ou API." bodyClassName="p-0">
      {!data.feeds.length ? <EmptyState title="Aucune alimentation réussie" description="Importez un fichier ou saisissez des données pour alimenter l'hôtel." action={<button className={buttonClass.secondary} onClick={onImport}>Importer des données</button>} /> : (
        <div className="overflow-x-auto"><table className="w-full"><thead className="bg-slate-50 dark:bg-slate-800/60"><tr>{['Données', 'Source', 'Moyen', 'Extraites le', 'Âge', 'Fraîcheur', 'Dernière erreur'].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.feeds.map((f) => <tr key={`${f.sourceSystem}${f.dataset}`}>
            <td className={td}>{FEED_LABEL[f.dataset] ?? f.dataset}</td><td className={td}>{sourceLabel(f.sourceSystem)}</td><td className={td}>{TRANSPORT[f.lastTransport] ?? f.lastTransport}</td><td className={`${td} whitespace-nowrap`}>{moment(f.lastObservedAt)}</td><td className={`${td} whitespace-nowrap`}>{age(f.ageHours)}</td>
            <td className={td}><Badge tone={FRESH[f.freshness].tone}>{FRESH[f.freshness].label}</Badge></td><td className={td}>{f.lastFailure ? `${moment(f.lastFailure.at)} : ${f.lastFailure.error ?? 'sans détail'}` : 'Aucune depuis'}</td></tr>)}</tbody></table></div>
      )}
    </Panel>
    <Panel title="Dernières simulations réussies" subtitle="Elles prouvent le code des connecteurs, pas la fraîcheur des données de l'hôtel." bodyClassName="p-0">
      {!data.simulatedFreshness.length ? <EmptyState title="Aucune simulation réussie" /> : <div className="overflow-x-auto"><table className="w-full"><thead className="bg-slate-50 dark:bg-slate-800/60"><tr>{['Fournisseur', 'Flux', 'Sens', 'Dernier succès', 'Âge'].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.simulatedFreshness.map((f) => <tr key={`${f.provider}${f.flow}${f.direction}`}><td className={td}>{f.provider}</td><td className={td}>{f.flowLabel}</td><td className={td}>{f.direction === 'read' ? 'Lecture' : 'Envoi simulé'}</td><td className={`${td} whitespace-nowrap`}>{moment(f.lastSuccessAt)}</td><td className={td}>{age(f.ageHours)}</td></tr>)}</tbody></table></div>}
    </Panel>
    <Panel title="Connexions déclarées" subtitle="FLOWTYM ne demande et ne conserve aucun mot de passe ni clé : seule une référence vers un coffre-fort est admise.">
      {data.connections.length ? <ul className="space-y-1 text-sm text-slate-800 dark:text-slate-200">{data.connections.map((c) => <li key={c.id}>{c.name} ({c.provider}) : {CONNECTION[c.status] ?? c.status}, {c.hasSecretReference ? 'référence de secret enregistrée' : 'aucun secret référencé'}, dernier succès {c.lastSuccessAt ? `le ${moment(c.lastSuccessAt)}` : 'jamais'}{c.lastErrorCode && `, dernière erreur ${c.lastErrorCode}`}</li>)}</ul>
        : <p className="text-sm text-slate-700 dark:text-slate-200">Aucune connexion. Un branchement réel demande un accord avec le fournisseur puis une mise en service par un administrateur technique.</p>}
    </Panel>
  </div>
);
