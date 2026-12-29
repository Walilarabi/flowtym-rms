/**
 * Rejeu à l'aveugle du carnet attendu et du filtre des profils non fiables.
 *
 *   npx tsx scripts/calibration/replayExpected.ts --reservations backtest-data/hotel/reservations.csv \
 *     --from 2026-10-01 --to 2026-12-28 [--step 3] [--screening reglages.json]
 *
 * Même fichier ANONYMISÉ que prepare.ts (rate_plan_label facultatif). À chaque date d'origine, seules
 * les réservations et annulations déjà connues sont lues ; on compare ensuite le carnet attendu aux
 * chambres de ce même carnet qui n'ont finalement pas été annulées (les ventes ultérieures sont hors
 * mesure). Avec --screening, un quatrième modèle « tri » écarte d'abord les réservations visées par ces
 * réglages (docs/BOOKING_SCREENING.md) puis applique la v2 au reste. Affiche des agrégats seulement. Protocole et critères : docs/EXPECTED_ON_THE_BOOKS.md §7.
 */
import { readFileSync } from "node:fs";
import { parseScreeningSettings, screenReservations } from "../../supabase/functions/revenue-api/_shared/bookingScreening.ts";
import { computeExpectedOnTheBooks, unreliableBookingFilter, type ExpectedBookingRow } from "../../supabase/functions/revenue-api/_shared/expectedOnTheBooks.ts";

const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`), v = i < 0 ? fallback : process.argv[i + 1];
  if (!v) throw new Error(`--${name} requis`);
  return v;
};
const [header, ...lines] = readFileSync(arg("reservations"), "utf8").trim().split(/\r?\n/);
const cols = header.split(",").map((c) => c.trim());
if (cols.some((c) => /name|nom|mail|phone|tel|adresse|address/i.test(c))) throw new Error("Colonnes nominatives refusées : anonymiser l'export avant.");
const rows = lines.filter(Boolean).map((l) => {
  const v = l.split(",");
  return Object.fromEntries(cols.map((c, i) => [c, (v[i] ?? "").trim() || null])) as unknown as ExpectedBookingRow;
});
const DAY = 86_400_000, from = arg("from"), to = arg("to"), step = Number(arg("step", "3"));
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const HORIZONS = [1, 3, 7, 14, 30, 60];
const screeningFile = process.argv.includes("--screening") ? arg("screening") : null;
const screening = screeningFile ? parseScreeningSettings(JSON.parse(readFileSync(screeningFile, "utf8"))) : null;
if (screening && !screening.ok) throw new Error(screening.errors.join(" ; "));
const models = ["brut", "channel", "profile", ...(screening ? ["tri"] : [])];
const acc = new Map<string, { expected: number; actual: number; abs: number; n: number; within: number }>();

for (let t = Date.parse(`${from}T07:00:00Z`); day(t) <= to; t += step * DAY) {
  const asOf = new Date(t).toISOString();
  // État tel qu'il était : une annulation postérieure à l'origine n'existe pas encore.
  const known = rows.filter((r) => r.booked_at && Date.parse(r.booked_at) <= t)
    .map((r) => (r.status === "cancelled" && r.cancelled_at && Date.parse(r.cancelled_at) > t ? { ...r, status: "confirmed", cancelled_at: null } : r));
  const survivors = rows.filter((r) => r.status !== "cancelled" && r.booked_at && Date.parse(r.booked_at) <= t);
  const actual = (d: string) => survivors.reduce((s, r) => s + (r.arrival_date <= d && r.departure_date > d ? Number(r.rooms_count ?? 1) : 0), 0);
  const range = { asOf, startDate: day(t), endDate: day(t + 60 * DAY) };
  // deno-lint-ignore no-explicit-any
  const events = known.map((r, i) => ({ source_system: "dedge", external_reservation_id: `E${i}`, observed_at: asOf, ...r, reservation_key: `K${i}` })) as any[];
  const kept = screening?.ok ? screenReservations(events, { asOf, today: day(t), settings: screening.value, decisions: [], referenceSource: null, exports: [] }).events : [];
  const byModel: Record<string, ReturnType<typeof computeExpectedOnTheBooks>> = { tri: computeExpectedOnTheBooks(kept, { ...range, model: "profile" }), channel: computeExpectedOnTheBooks(known, range), profile: computeExpectedOnTheBooks(known, { ...range, model: "profile" }) };
  for (const h of HORIZONS) {
    const d = day(t + h * DAY);
    if (d > to) continue;
    const a = actual(d);
    for (const m of models) {
      const night = byModel[m === "brut" ? "channel" : m].nights.find((n) => n.stayDate === d)!;
      const e = m === "brut" ? night.rawRoomsOtb : night.expectedRoomsOtb;
      const x = acc.get(`${m}|${h}`) ?? { expected: 0, actual: 0, abs: 0, n: 0, within: 0 };
      x.expected += e; x.actual += a; x.abs += Math.abs(e - a); x.n++; if (Math.abs(e - a) <= 2 * night.standardDeviationRooms) x.within++;
      acc.set(`${m}|${h}`, x);
    }
  }
}
console.log(`Origines du ${from} au ${to}, tous les ${step} jours`);
console.table([...acc].map(([k, x]) => ({ modele: k.split("|")[0], horizon: `J-${k.split("|")[1]}`, nuits: x.n,
  biais_pct: x.actual ? Math.round((x.expected / x.actual - 1) * 100) : null, erreur_abs_moyenne: Math.round(x.abs / x.n * 10) / 10,
  dans_2_ecarts_types_pct: k.startsWith("brut") ? null : Math.round(x.within / x.n * 100) })));

// Filtre : chaque mois, classement appris avant le 1er, appliqué aux arrivées du mois.
const out = { arrivees: 0, annulees: 0, ecartees: 0, ecarteesHonorees: 0, gardeesAnnulees: 0 };
for (let m = from.slice(0, 8) + "01"; m <= to; m = day(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1))) {
  const next = day(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1));
  const f = unreliableBookingFilter(rows, { asOf: `${m}T00:00:00Z` });
  for (const r of rows) {
    if (r.arrival_date < m || r.arrival_date >= next || r.arrival_date > to) continue;
    const x = r.status === "cancelled";
    out.arrivees++; if (x) out.annulees++;
    if (f.isUnreliable(r)) { out.ecartees++; if (!x) out.ecarteesHonorees++; } else if (x) out.gardeesAnnulees++;
  }
}
const pct = (a: number, b: number) => (b ? Math.round(a / b * 1000) / 10 : null);
console.log({ ...out, taux_annulation_pct: pct(out.annulees, out.arrivees), taux_hors_profils_pct: pct(out.gardeesAnnulees, out.arrivees - out.ecartees),
  honorees_ecartees_a_tort_pct: pct(out.ecarteesHonorees, out.arrivees - out.annulees) });
