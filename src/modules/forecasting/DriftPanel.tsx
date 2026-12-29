import React from 'react';
import { AlertTriangle, CheckCircle2, CircleDashed } from 'lucide-react';
import { Badge, EmptyState, Panel, Skeleton, buttonClass, type Tone } from '../../components/ui/primitives';
import type { DriftStatus } from '../../../supabase/functions/revenue-api/_shared/forecastDrift.ts';
import type { Loadable } from '../api';
import type { Drift } from './types';
import { BUCKET_LABELS, pct, rooms, shortDay, signed } from './format';
import { RowHead, Td, Th, tableClass, tbodyClass } from './Tables';

const STATUS: Record<DriftStatus, { label: string; tone: Tone; Icon: typeof CheckCircle2 }> = {
  normal: { label: 'Normal', tone: 'positive', Icon: CheckCircle2 },
  derive: { label: 'Dérive', tone: 'negative', Icon: AlertTriangle },
  effectif_insuffisant: { label: 'Effectif insuffisant', tone: 'neutral', Icon: CircleDashed },
  reference_absente: { label: 'Sans référence', tone: 'warning', Icon: CircleDashed },
};
const Status: React.FC<{ status: DriftStatus; title?: string }> = ({ status, title }) => { const s = STATUS[status]; return <Badge tone={s.tone} title={title}><s.Icon size={12} aria-hidden />{s.label}</Badge>; };

export const DriftPanel: React.FC<{ drift: Loadable<Drift> }> = ({ drift }) => (
  <Panel title="Contrôle de dérive" bodyClassName="p-0" actions={drift.data ? <Status status={drift.data.status} /> : undefined}
    subtitle={drift.data ? `Prévisions réellement émises, face au réalisé du ${shortDay(drift.data.from)} au ${shortDay(drift.data.to)} (dérive : erreur supérieure à 1,5 fois celle du backtest, sur 20 nuits au moins).` : 'Prévisions réellement émises, face au réalisé des 30 derniers jours.'}>
    {drift.loading && !drift.data ? <div className="space-y-2 p-5"><Skeleton className="h-6" /><Skeleton className="h-6" /></div>
      : drift.error || !drift.data ? <EmptyState compact title="Contrôle indisponible" description={drift.error} action={<button type="button" className={buttonClass.secondary} onClick={drift.reload}>Réessayer</button>} />
      : drift.data.issuedForecasts === 0 ? <EmptyState compact title="Aucune prévision émise à vérifier" description="Le contrôle démarre quand des nuits déjà prévues par une prévision émise sont réalisées. Il faut 20 nuits par délai : émettez la prévision chaque jour." />
      : (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Contrôle de dérive, tableau défilant">
          <table className={tableClass}>
            <thead className="bg-slate-50 dark:bg-slate-800"><tr><Th left>Délai</Th><Th left>État</Th><Th>Erreur récente</Th><Th>Backtest</Th><Th>Biais</Th><Th>Couverture</Th><Th>Nuits</Th><Th left>Explication</Th></tr></thead>
            <tbody className={tbodyClass}>{drift.data.buckets.map((b) => (
              <tr key={b.bucket}><RowHead>{BUCKET_LABELS[b.bucket]}</RowHead><Td left><Status status={b.status} /></Td><Td strong>{pct(b.wape)}</Td><Td>{pct(b.referenceWape)}</Td><Td>{signed(b.biasPct, '%')}</Td><Td>{pct(b.coveragePct)}</Td><Td>{rooms(b.nights)}</Td><Td left>{b.explanation}</Td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
  </Panel>
);
