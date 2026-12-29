import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Badge, buttonClass, cx, EmptyState, Skeleton } from '../../components/ui/primitives';
import { formatDateLong, formatDateTime, ORIGIN_LABEL } from '../../components/planning/planningUi';
import { hotelGet, hotelPost, useLoad } from '../api';
import type { EditScope } from './EditDrawer';
import RejectDrawer from './RejectDrawer';
import type { NightDetail } from './types';
import { Alert, Drawer, errorText, field, MARKER_LABELS, money, muted, pct, restrictionTags, shortDate, signed, SOURCE_LABELS, td, th } from './calendarUi';

const Section: React.FC<{ title: string; note?: React.ReactNode; children: React.ReactNode }> = ({ title, note, children }) => (
  <section className="border-t border-slate-200 pt-4 first:border-0 first:pt-0 dark:border-slate-800"><h3 className="text-sm font-semibold">{title}</h3><div className="mt-2 space-y-2 text-sm">{children}</div>{note && <p className={cx('mt-2', muted)}>{note}</p>}</section>
);
const Facts: React.FC<{ items: Array<[string, React.ReactNode, React.ReactNode?]> }> = ({ items }) => (
  <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">{items.map(([l, v, h]) => <div key={l}><dt className={muted}>{l}</dt><dd className="font-semibold tabular-nums">{v}</dd>{h && <dd className={muted}>{h}</dd>}</div>)}</dl>
);
const ACTION: Record<string, string> = { accept: 'Acceptée', modify: 'Modifiée', reject: 'Refusée', postpone: 'Reportée', apply_requested: 'Application demandée', apply_confirmed: 'Application confirmée', apply_failed: 'Application échouée' };
const QUALITY: Record<string, string> = { valid: 'données valides', degraded: 'données dégradées', insufficient: 'données insuffisantes', stale: 'données périmées', conflicted: 'données contradictoires' };
const snapshot = (x: Record<string, unknown> | null, currency: string) => {
  if (!x) return '—';
  const rate = x.rate_amount ?? x.rate, tags = restrictionTags({ minStay: Number(x.min_stay) || null, maxStay: Number(x.max_stay) || null, cta: !!x.closed_to_arrival, ctd: !!x.closed_to_departure, stop: !!x.stop_sell });
  return [rate == null ? 'sans tarif' : money(Number(rate), currency), ...tags.map((t) => t.text)].join(', ');
};
const src = (s: string | null, at: string | null) => s ? `Source : ${s}${at ? `, ${formatDateTime(at)}` : ''}.` : 'Source non disponible.';

export default function NightDrawer({ supabase, hotelId, date, roomTypeId, ratePlanId, canEdit, onClose, onChanged, onDone, onEdit }: {
  supabase: SupabaseClient; hotelId: string; date: string; roomTypeId: string; ratePlanId: string; canEdit: boolean; onClose: () => void; onChanged: (m: string) => void; onDone: (m: string) => void; onEdit: (s: EditScope) => void;
}) {
  const { data: d, error, reload } = useLoad(() => hotelGet<NightDetail>(supabase, hotelId, 'rate-calendar/night', { date, roomTypeId, ratePlanId }), [supabase, hotelId, date, roomTypeId, ratePlanId]);
  const [rejecting, setRejecting] = useState(false), [release, setRelease] = useState<{ id: string; reason: string } | null>(null), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState(false);
  if (rejecting && d?.recommendation) return <RejectDrawer supabase={supabase} hotelId={hotelId} ids={[d.recommendation.id]} onClose={() => setRejecting(false)} onDone={onDone} />;
  const cells = [{ roomTypeId, stayDate: date }], locked = d?.constraints.locks.some((l) => l.active), editable = canEdit && !!d && date >= d.today;
  const unlock = async () => {
    if (!release) return;
    setBusy(true); setProblem(null);
    try { await hotelPost(supabase, hotelId, `rate-calendar/locks/${release.id}/release`, { reason: release.reason }); setRelease(null); onChanged('Verrou levé.'); reload(); }
    catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  const plan = d?.plans.find((p) => p.id === ratePlanId);
  return (
    <Drawer title={formatDateLong(date)} subtitle={d ? `${d.roomType.name} · ${plan ? `${plan.code}, ${plan.name}` : 'plan'}` : undefined} onClose={onClose}
      footer={editable && <button type="button" className={buttonClass.primary} disabled={locked} title={locked ? 'Nuit verrouillée' : undefined} onClick={() => onEdit({ kind: 'cells', cells, value: d.rate.current ?? undefined })}>Modifier cette nuit</button>}>
      {error ? <Alert>{error} <button type="button" className={buttonClass.link} onClick={reload}>Réessayer</button></Alert> : !d ? <div aria-busy="true" aria-label="Chargement de la nuit" className="space-y-4"><Skeleton className="h-20" /><Skeleton className="h-32" /><Skeleton className="h-32" /></div> : <>
        <Section title="Tarif" note={d.rate.pms ? `Dernier relevé PMS : ${d.rate.pms.rate === null ? d.rate.pms.status : money(d.rate.pms.rate, d.currency)}, ${formatDateTime(d.rate.pms.observedAt)} (${d.rate.pms.source}).` : 'Aucun tarif relevé dans le PMS pour cette nuit.'}>
          <Facts items={[['Tarif actuel', money(d.rate.current, d.currency), d.rate.source ? SOURCE_LABELS[d.rate.source] : 'aucun tarif connu'], ['Tarif précédent', money(d.rate.previous, d.currency), d.rate.previousAt ? `jusqu'au ${formatDateTime(d.rate.previousAt)}` : undefined], ['Dernière modification', formatDateTime(d.rate.updatedAt), d.rate.origin ? ORIGIN_LABEL[d.rate.origin] ?? d.rate.origin : undefined]]} />
          <p className="flex flex-wrap items-center gap-1.5"><span className={muted}>Restrictions :</span>{restrictionTags(d.rate).length ? restrictionTags(d.rate).map((t) => <Badge key={t.text}>{t.title}</Badge>) : <span>aucune</span>}</p>
          {!!d.markers.length && <ul className="space-y-0.5">{d.markers.map((m) => <li key={m.kind + m.label}><Badge tone="accent">{MARKER_LABELS[m.kind]}</Badge> {m.label}{m.detail && <span className={muted}> {m.detail}</span>}</li>)}</ul>}
        </Section>
        <Section title="Recommandation" note={d.recommendation ? `Moteur ${d.recommendation.engine ?? 'inconnu'}, calculée le ${formatDateTime(d.recommendation.calculatedAt)}.` : undefined}>
          {!d.recommendation ? <p className={muted}>Aucune recommandation en attente pour cette nuit et ce plan.</p> : <>
            <Facts items={[['Tarif recommandé', money(d.recommendation.rate, d.currency), d.rate.current ? `${signed(d.recommendation.rate - d.rate.current, 2)} par rapport au tarif actuel` : undefined], ['Confiance', pct(d.recommendation.confidence), QUALITY[d.recommendation.quality ?? ''] ?? d.recommendation.quality]]} />
            {d.recommendation.explanation && <p>{d.recommendation.explanation}</p>}
            {!!d.recommendation.reasons.length && <ul className="list-disc space-y-0.5 pl-4">{d.recommendation.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
            {editable && <div className="flex flex-wrap gap-2 pt-1"><button type="button" disabled={locked} className={buttonClass.primary} onClick={() => onEdit({ kind: 'cells', cells, preset: 'accept' })}>Accepter</button><button type="button" disabled={locked} className={buttonClass.secondary} onClick={() => onEdit({ kind: 'cells', cells, preset: 'modify', value: d.recommendation!.rate })}>Modifier</button><button type="button" className={buttonClass.secondary} onClick={() => setRejecting(true)}>Refuser</button></div>}</>}
        </Section>
        <Section title="Demande" note={`${src(d.demand.hotel.source, d.demand.hotel.asOf)}${d.demand.forecast?.version ? ` Prévision : ${d.demand.forecast.version}, une estimation.` : ''}`}>
          <Facts items={[["Occupation de l'hôtel", pct(d.demand.hotel.occupancyPct), d.demand.hotel.rooms !== null ? `${d.demand.hotel.rooms} sur ${d.demand.hotel.capacity ?? '—'} chambres` : undefined], [`Occupation ${d.roomType.code}`, pct(d.demand.roomType.occupancyPct), d.demand.roomType.sold !== null ? `${d.demand.roomType.sold} sur ${d.demand.roomType.capacity ?? '—'} chambres` : undefined],
            ['Occupation prévue', pct(d.demand.forecast?.pct), d.demand.forecast?.p50 != null ? `${Math.round(d.demand.forecast.p50)} chambres, entre ${Math.round(d.demand.forecast.p10 ?? 0)} et ${Math.round(d.demand.forecast.p90 ?? 0)}` : d.demand.forecast?.reason ?? undefined],
            ['Variation 24 h', signed(d.demand.hotel.pickup1), 'chambres nettes'], ['Variation 7 jours', signed(d.demand.hotel.pickup7), 'chambres nettes'], ['Variation 30 jours', signed(d.demand.hotel.pickup30), 'chambres nettes'],
            ['Même nuit N-1', d.demand.hotel.lastYear?.rooms ?? '—', d.demand.hotel.lastYear ? `chambres, le ${shortDate(d.demand.hotel.lastYear.date)}` : undefined]]} />
        </Section>
        <Section title="Concurrents" note={[d.compset.label && `Comparaison : ${d.compset.label.replace(/\.$/, '')}.`, d.compset.observedAt && `Relevé le ${formatDateTime(d.compset.observedAt)}.`, !d.compset.comparable && "Ce relevé vise une autre typologie : ne le comparez pas directement à ce tarif."].filter(Boolean).join(' ')}>
          {d.compset.reason && <p className={muted}>{d.compset.reason}</p>}
          {d.compset.median !== null && <p>Médiane <strong className="tabular-nums">{money(d.compset.median, d.currency)}</strong> sur {d.compset.count} hôtels</p>}
          {!!d.compset.rates.length && <ul className="space-y-0.5">{d.compset.rates.map((r) => <li key={r.name} className="flex justify-between gap-3"><span className="truncate">{r.name}</span><span className="tabular-nums">{money(r.rate, d.currency)}</span></li>)}</ul>}
        </Section>
        <Section title="Limites et verrous" note={d.constraints.maxChangePct ? `Variation maximale du moteur : ${d.constraints.maxChangePct} % par recommandation.` : undefined}>
          {problem && <Alert>{problem}</Alert>}
          {d.constraints.bounds.length ? <ul className="space-y-0.5">{d.constraints.bounds.map((b) => <li key={b.id}>{b.label} : plancher {money(b.floor, d.currency)}, plafond {money(b.ceiling, d.currency)}</li>)}</ul> : <p className={muted}>Aucun plancher ni plafond.</p>}
          {d.constraints.locks.map((l) => <div key={l.id} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <p className="flex flex-wrap items-center gap-2"><Badge tone={l.active ? 'warning' : 'neutral'}>{l.active ? 'Verrou actif' : l.releasedAt ? 'Verrou levé' : 'Verrou expiré'}</Badge><span>{l.reason}</span></p>
            <p className={cx('mt-1', muted)}>Du {shortDate(l.stayFrom)} au {shortDate(l.stayTo)}, posé le {formatDateTime(l.createdAt)}{l.by && ` par ${l.by}`}{l.expiresOn && `, expire le ${shortDate(l.expiresOn)}`}.{l.releasedAt && ` Levé le ${formatDateTime(l.releasedAt)}${l.releasedBy ? ` par ${l.releasedBy}` : ''} : ${l.releaseReason}.`}</p>
            {l.active && canEdit && (release?.id === l.id ? <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void unlock(); }}><label className="min-w-40 flex-1"><span className="mb-1 block text-xs font-medium">Motif de la levée</span><input autoFocus required minLength={3} className={field} value={release.reason} onChange={(e) => setRelease({ ...release, reason: e.target.value })} /></label><button type="submit" disabled={busy} className={buttonClass.primary}>Lever le verrou</button><button type="button" className={buttonClass.secondary} onClick={() => setRelease(null)}>Annuler</button></form>
              : <button type="button" className={cx('mt-1.5', buttonClass.link)} onClick={() => setRelease({ id: l.id, reason: '' })}>Lever ce verrou</button>)}
          </div>)}
        </Section>
        <Section title="Tous les plans"><ul className="space-y-0.5">{d.plans.map((p) => <li key={p.id} className="flex justify-between gap-3"><span><strong className="font-medium">{p.code}</strong> <span className={muted}>{p.formula}{p.source && `, ${SOURCE_LABELS[p.source]}`}</span></span><span className="tabular-nums">{money(p.rate, d.currency)}</span></li>)}</ul></Section>
        <Section title="Historique du tarif">{!d.history.length ? <EmptyState compact title="Aucune modification dans Flowtym" /> : <div className="relative overflow-x-auto"><table className="w-full min-w-[30rem]"><caption className="sr-only">Modifications de cette nuit</caption><thead><tr>{['Date', 'Avant', 'Après', 'Origine et motif'].map((h) => <th key={h} scope="col" className={cx(th, 'pl-0')}>{h}</th>)}</tr></thead><tbody>{d.history.map((h) => <tr key={h.id} className="border-t border-slate-100 align-top dark:border-slate-800"><td className={cx(td, 'whitespace-nowrap pl-0 text-xs')}>{formatDateTime(h.at)}</td><td className={cx(td, 'pl-0 tabular-nums')}>{snapshot(h.before, d.currency)}</td><td className={cx(td, 'pl-0 font-medium tabular-nums')}>{snapshot(h.after, d.currency)}</td><td className={cx(td, 'pl-0 text-xs')}>{ORIGIN_LABEL[h.origin] ?? h.origin}{h.by && `, ${h.by}`}{h.reason && <span className="block text-slate-500">{h.reason}</span>}</td></tr>)}</tbody></table></div>}</Section>
        <Section title="Décisions sur les recommandations">{!d.decisions.length ? <p className={muted}>Aucune décision enregistrée.</p> : <ul className="space-y-1.5">{d.decisions.map((x) => <li key={x.id}><Badge tone={/^reject/.test(x.action) ? 'negative' : 'positive'}>{ACTION[x.action] ?? x.action}</Badge> recommandé {money(x.suggested, d.currency)}{x.final !== null && `, retenu ${money(x.final, d.currency)}`} <span className={muted}>{formatDateTime(x.at)}{x.by && `, ${x.by}`}{x.reason && ` : ${x.reason}`}</span></li>)}</ul>}</Section>
        {!!d.unavailable.length && <Section title="Données manquantes"><ul className={cx('list-disc pl-4', muted)}>{d.unavailable.map((u) => <li key={u.field}>{u.field} : {u.reason}</li>)}</ul></Section>}
      </>}
    </Drawer>
  );
}
