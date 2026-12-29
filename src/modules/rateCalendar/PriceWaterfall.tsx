import React, { useState } from 'react';
import { derivationChain, priceWaterfall, type PlanSettings } from '../../../supabase/functions/revenue-api/_shared/ratePlanPricing.ts';
import { cx } from '../../components/ui/primitives';
import { parseOptionalNumber } from '../../components/planning/planningUi';
import type { RatePlanRule } from '../../domain/tariffRules';
import type { PlansData } from './types';
import { Alert, Field, field, money, muted, shortDate } from './calendarUi';

/** Aperçu du prix, recalculé à chaque frappe par le même calcul que le serveur. */
export const PriceWaterfall: React.FC<{ data: PlansData; planId: string; rules: RatePlanRule[]; settings: PlanSettings; roomTypeId: string | null }> = ({ data: d, planId, rules, settings, roomTypeId }) => {
  const rooms = d.roomTypes.filter((r) => r.isActive), known = settings.channels.filter((c) => c !== 'direct');
  const [room, setRoom] = useState(roomTypeId ?? rooms[0]?.id ?? ''), [guests, setGuests] = useState({ adults: 2, children: 0, nights: 1 }), [channel, setChannel] = useState(known[0] ?? 'direct'), [typed, setTyped] = useState('');
  const chain = derivationChain(planId, rules), root = chain.ok ? chain.chain[0] : null;
  const diff = d.differentials.find((x) => x.roomTypeId === room && x.isActive && x.referenceRoomTypeId && x.mode && x.value !== null);
  const baseRoom = diff?.referenceRoomTypeId ?? room, sample = root?.ratePlanId === d.referencePlanId ? d.samples.find((s) => s.roomTypeId === baseRoom) : undefined;
  const parsed = parseOptionalNumber(typed), base = typeof parsed === 'number' ? parsed : sample?.rate ?? 0;
  const w = chain.ok ? priceWaterfall({
    baseRate: base, decimals: d.decimals, chain: chain.chain, settings, adults: guests.adults, children: guests.children, nights: guests.nights, taxes: d.taxes, directSale: channel === 'direct',
    commission: d.commissions.find((c) => c.code === channel && c.isActive) ?? null,
    differential: diff ? { roomTypeId: room, referenceRoomTypeId: diff.referenceRoomTypeId!, mode: diff.mode!, value: diff.value!, rounding: diff.rounding } : null,
  }) : null;
  const max = Math.max(1, ...(w?.steps.map((s) => Math.max(s.total ?? 0, (s.total ?? 0) - (s.delta ?? 0))) ?? [])), code = (id: string) => rooms.find((r) => r.id === id)?.code;
  const count = (k: keyof typeof guests, label: string, from: number, to: number) => <Field label={label}><select className={field} value={guests[k]} onChange={(e) => setGuests({ ...guests, [k]: Number(e.target.value) })}>{Array.from({ length: to - from + 1 }, (_, i) => <option key={i}>{from + i}</option>)}</select></Field>;
  return (
    <section aria-label="Aperçu du prix" className="space-y-3">
      <h3 className="text-sm font-semibold">Aperçu du prix par nuit</h3>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="Typologie"><select className={field} value={room} onChange={(e) => setRoom(e.target.value)}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.code}</option>)}</select></Field>
        <Field label="Canal"><select className={field} value={channel} onChange={(e) => setChannel(e.target.value)}><option value="direct">Direct</option>{d.commissions.filter((c) => c.isActive).map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select></Field>
        <Field label={`Tarif de départ${root ? ` ${root.code}` : ''}`}><input inputMode="decimal" className={field} placeholder={sample?.rate ? String(sample.rate) : 'À saisir'} value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
        {count('adults', 'Adultes', 1, 6)}{count('children', 'Enfants', 0, 4)}{count('nights', 'Nuits', 1, 14)}
      </div>
      <p className={muted}>{typeof parsed === 'number' ? 'Départ : tarif saisi pour cet essai.' : sample?.rate ? `Départ : ${root?.code} ${code(baseRoom)} du ${shortDate(sample.stayDate!)}, ${money(sample.rate, d.currency)}.` : 'Aucun tarif de référence à venir : saisissez un tarif de départ pour voir le calcul.'}</p>
      {!chain.ok ? <Alert>{chain.reason}</Alert> : !w ? null : !w.ok ? (base > 0 ? <Alert>{w.error}</Alert> : null) : <>
        <table className="w-full"><caption className="sr-only">Décomposition du prix, étape par étape</caption><thead className="sr-only"><tr><th scope="col">Étape</th><th scope="col">Variation</th><th scope="col">Montant</th></tr></thead>
          <tbody>{w.steps.map((s) => { const total = s.delta === null, to = s.total ?? 0, from = total ? 0 : to - s.delta!, left = Math.min(from, to) / max * 100, width = Math.max(1, Math.abs(to - from) / max * 100); return (
            <tr key={s.key} className={cx('border-b border-slate-100 dark:border-slate-800', total && 'font-semibold')}><th scope="row" className={cx('w-2/5 py-1.5 pr-2 text-left text-sm', total ? 'font-semibold' : 'font-normal')}>{s.label}</th>
              <td className="relative hidden w-1/3 py-1.5 sm:table-cell" aria-hidden>{s.total !== null && <span className={cx('absolute top-1/2 h-2.5 -translate-y-1/2 rounded-sm', total ? 'bg-violet-600 dark:bg-violet-500' : s.delta! < 0 ? 'bg-slate-400' : 'bg-violet-300 dark:bg-violet-400')} style={{ left: `${left}%`, width: `${width}%` }} />}</td>
              <td className="whitespace-nowrap py-1.5 pl-2 text-right text-sm tabular-nums text-slate-600 dark:text-slate-300">{s.delta ? `${s.delta > 0 ? '+' : ''}${money(s.delta, d.currency)}` : ''}</td><td className="whitespace-nowrap py-1.5 pl-3 text-right text-sm tabular-nums">{money(s.total, d.currency)}</td></tr>); })}</tbody></table>
        <p className="text-sm">Taxe de séjour, en plus : <strong className="tabular-nums">{money(w.touristTax, d.currency)}</strong>{w.guestTotal !== null && <>. Total payé par le client : <strong className="tabular-nums">{money(w.guestTotal, d.currency)}</strong> par nuit</>}.</p>
        {!!w.unavailable.length && <ul className={cx('list-disc space-y-0.5 pl-4', muted)}>{w.unavailable.map((u) => <li key={u.field + u.reason}>{u.field} : {u.reason}</li>)}</ul>}
      </>}
    </section>
  );
};
