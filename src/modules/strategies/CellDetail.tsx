import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass, cx } from '../../components/ui/primitives';
import { humanizeEngineText, missingReasonLabel, qualityLabel, signalLabel, strategyLabel } from '../../domain/engineLabels';
import { hotelPost } from '../api';
import type { ImpactEstimate, SimCell, Simulation, WhatIf } from './types';
import { Busy, day, Dialog, instant, money, muted, Notice, num, numberText, parseNumber, pct, rangeText, RowTh, signed, TableWrap, Td, Th, TextField, useAction } from './ui';

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => <section><h3 className="mb-2 text-sm font-semibold">{title}</h3>{children}</section>;

export function ImpactTable({ impact, currency, label }: { impact: ImpactEstimate; currency: string; label: string }) {
  const eur = (n: number) => money(n, currency, 0), one = (n: number) => num(n, 1);
  const rows = [['Nuitées restant à vendre', 'rooms', one], ['Revenu hébergement', 'revenue', eur], ['Revenu net de commission', 'netRevenue', eur], ['Contribution après coût variable', 'contribution', eur]] as const;
  return (
    <TableWrap label={label}>
      <thead><tr><Th>Estimation (hypothèse)</Th><Th right>Au tarif actuel</Th><Th right>Au tarif étudié</Th><Th right>Écart central</Th><Th right>Fourchette</Th></tr></thead>
      <tbody>{rows.map(([l, k, f]) => {
        const a = impact.current[k], b = impact.proposed[k], d = impact.delta[k];
        return <tr key={k}><RowTh>{l}</RowTh>{a === null || b === null || d === null
          ? <td colSpan={4} className={cx('border-b border-slate-100 px-3 py-2 dark:border-slate-800', muted)}>Indisponible : {k === 'contribution' ? 'commission ou coût variable non renseigné' : 'commission inconnue'}</td>
          : <><Td right>{f(a)}</Td><Td right>{f(b)}</Td><Td right className="font-semibold">{signed(d.central, f)}</Td><Td right>{rangeText(d, f)}</Td></>}</tr>;
      })}</tbody>
    </TableWrap>
  );
}

export function CellDetail({ cell: c, sim, supabase, hotelId, onClose }: { cell: SimCell; sim: Simulation; supabase: SupabaseClient; hotelId: string; onClose: () => void }) {
  const cur = sim.currency, objective = c.strategy && c.strategy.candidates.length > 0;
  return (
    <Dialog wide title={`${c.roomType.name}, ${day(c.stayDate)}`} subtitle={`Moteur ${c.engineVersion}${c.strategy ? `, stratégie « ${c.strategy.name} » version ${c.strategy.version}` : ', sans stratégie'}. Calcul du ${instant(sim.asOf)}.`} onClose={onClose}>
      <div className="space-y-6">
        <div>
          <p className="flex flex-wrap items-baseline gap-x-3 text-2xl font-semibold tabular-nums">{money(c.proposed, cur)}
            <span className="text-sm font-normal text-slate-600 dark:text-slate-300">{c.status === 'hold' ? `maintien du tarif actuel` : `${signed(c.deltaAmount, (n) => money(n, cur))} (${signed(c.deltaPct, (n) => pct(n))}) contre ${money(c.current, cur)} aujourd'hui`}</span>
          </p>
          <p className="mt-1 text-sm font-medium">{strategyLabel(c.strategyCode)}</p>
          <p className="mt-1 text-sm leading-relaxed text-slate-700 dark:text-slate-200">{humanizeEngineText(c.explanation)}</p>
        </div>
        <Section title={`Signaux du moteur${c.score === null ? '' : `, score ${num(c.score, 1)} / 100`}`}>
          <TableWrap label="Signaux et poids">
            <thead><tr><Th>Signal</Th><Th right>Valeur sur 100</Th><Th right>Poids</Th><Th right>Points apportés</Th></tr></thead>
            <tbody>{c.factors.map((f) => <tr key={f.key}><RowTh>{signalLabel(f.key)}{f.value === null && <span className={`block font-normal ${muted}`}>{missingReasonLabel(f.missingReason)}</span>}</RowTh><Td right>{f.value === null ? 'absent' : num(f.value)}</Td><Td right>{num(f.weight, 1)}</Td><Td right>{f.contribution === null ? '—' : num(f.contribution, 1)}</Td></tr>)}</tbody>
          </TableWrap>
          {c.reasons.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-200">{c.reasons.map((r) => <li key={r}>{humanizeEngineText(r)}</li>)}</ul>}
          <p className={`mt-3 ${muted}`}>{qualityLabel(c.quality)}, confiance {num(c.confidence)} / 100. Tarif relevé le {instant(c.data.rateAt)}, carnet du {instant(c.data.bookingsAt)}, inventaire du {instant(c.data.inventoryAt)}.</p>
        </Section>
        {objective && <Section title="Prix étudiés par la stratégie">
          <TableWrap label="Prix étudiés">
            <thead><tr><Th>Prix</Th><Th right>Clientèle peu sensible</Th><Th right>Centrale</Th><Th right>Très sensible</Th><Th>Décision</Th></tr></thead>
            <tbody>{c.strategy!.candidates.map((x) => <tr key={x.price} className={cx(x.price === c.proposed && 'bg-violet-50 dark:bg-violet-950/30')}>
              <RowTh><span className="tabular-nums">{money(x.price, cur)}</span></RowTh><Td right>{num(x.low, 2)}</Td><Td right>{num(x.central, 2)}</Td><Td right>{num(x.high, 2)}</Td>
              <Td>{x.price === c.proposed ? 'Retenu' : x.price === c.strategy!.engineBar ? 'Proposition du moteur' : x.rejected ? `Écarté : ${x.rejected}` : 'Moins bon ou équivalent'}</Td></tr>)}</tbody>
          </TableWrap>
          <p className={`mt-2 ${muted}`}>Résultat attendu selon l'objectif de la stratégie, pour la demande centrale. Affectation : {c.strategy!.selectedBecause}.</p>
        </Section>}
        <Section title="Contraintes appliquées"><ul className="list-disc space-y-1 pl-5 text-sm">{c.constraints.map((x) => <li key={x}>{x}</li>)}</ul></Section>
        <Section title="Effet estimé">
          {c.impact ? <><ImpactTable impact={c.impact} currency={cur} label="Effet estimé de la proposition" /><Hypotheses impact={c.impact} /></> : <Notice>Effet non calculé : prévision de demande ou carnet indisponible pour cette nuit.</Notice>}
        </Section>
        <WhatIfForm cell={c} currency={cur} supabase={supabase} hotelId={hotelId} />
      </div>
    </Dialog>
  );
}
const Hypotheses = ({ impact }: { impact: ImpactEstimate }) => (
  <details className={`mt-2 ${muted}`}><summary className="cursor-pointer font-medium focus-visible:outline-2 focus-visible:outline-violet-500">Hypothèses de l'estimation</summary>
    <ul className="mt-1 list-disc space-y-0.5 pl-5">{impact.hypotheses.map((h) => <li key={h}>{h}</li>)}</ul></details>
);

function WhatIfForm({ cell, currency, supabase, hotelId }: { cell: SimCell; currency: string; supabase: SupabaseClient; hotelId: string }) {
  const [rate, setRate] = useState(numberText(cell.proposed)), [result, setResult] = useState<WhatIf | null>(null), { busy, error, setError, run } = useAction();
  const submit = () => {
    const v = parseNumber(rate);
    if (v === null || !(v > 0)) return setError('Saisissez un tarif positif.');
    void run(async () => setResult(await hotelPost<WhatIf>(supabase, hotelId, 'strategies/what-if', { stayDate: cell.stayDate, roomTypeId: cell.roomType.id, rate: v })));
  };
  return (
    <Section title="Essayer un autre tarif">
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <TextField label={`Tarif à essayer (${currency})`} numeric value={rate} onChange={setRate} className="w-44" />
        <button type="submit" disabled={busy} className={buttonClass.secondary}><Busy on={busy} />Estimer</button>
      </form>
      <div className="mt-3 space-y-3" aria-live="polite">
        {error && <Notice tone="error">{error}</Notice>}
        {result && <>
          {result.warnings.length > 0 && <Notice tone="warning">{result.warnings.join(' ')}</Notice>}
          <p className="text-sm">{money(result.rate, currency)} à l'essai, {money(result.engineProposal, currency)} proposés avec les affectations en vigueur. Rien n'est enregistré.</p>
          {result.impact ? <ImpactTable impact={result.impact} currency={currency} label="Effet estimé du tarif essayé" /> : <Notice>{result.unavailable.map((u) => u.reason).join(' ')}</Notice>}
        </>}
      </div>
    </Section>
  );
}
