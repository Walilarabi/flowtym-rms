/** Outils RMS : prix, concurrents, alertes, restrictions, groupes, canaux, événements. Lecture seule. */
import { type Fact, type Missing, type Quote, type ToolKey } from "../../_shared/assistantTools.ts";
import { rankBy } from "../../_shared/assistantSummary.ts";
import { detectRateChanges, summarizePositioning } from "../../_shared/compset.ts";
import { daysBetween, shiftDate } from "../../_shared/demandForecast.ts";
import { currentStates } from "../../_shared/importedData.ts";
import { calculateVariationPct } from "../../_shared/kpi.ts";
import { loadDemandWindow } from "../../_shared/demandWindow.ts";
import { untrusted } from "../../_shared/assistantText.ts";
import { alertsModule } from "../alerts.ts";
import { compsetModule } from "../compset.ts";
import { groupsModule } from "../groups.ts";
import { rateCalendarModule } from "../rateCalendar.ts";
import { restrictionsModule } from "../restrictions.ts";
import { fail, facts, missingOf, moduleGet, quote, reservationLabel, shared, type Executor, type Json, type Run } from "./assistantToolKit.ts";
import { configuredReservationSource } from "./nightly.ts";
import { LoadError } from "./operations.ts";
import { markersFor } from "./rateNights.ts";
import { loadRateWindow } from "./rateWindow.ts";
import { loadYieldContext } from "./yieldContext.ts";

const clampStart = (run: Run) => run.input.from < run.today ? run.today : run.input.from;
const window = (run: Run, from: string, to: string) => shared(run.cache, `rates/${from}/${to}`, async () => {
  const r = await loadRateWindow(run.ctx, from, to, { market: true });
  return r.ok ? r.value : fail(r.result);
});

const recommendations: Executor = async (run) => {
  const from = clampStart(run), to = run.input.to, w = await window(run, from, to), names = new Map(w.config.roomTypes.map((r) => [r.id, untrusted(r.name)])), plans = new Map(w.config.plans.map((p) => [p.id, untrusted(p.code)]));
  const list = [...w.recommendations].map(([key, r]) => { const [room, plan, date] = key.split("|"); return { ...r, date, room: names.get(room) ?? "Typologie", plan: plans.get(plan) ?? "Plan", current: r.current ?? w.cells.get(key)?.rate ?? null }; })
    .filter((r) => r.rate !== null && r.date >= from && r.date <= to).map((r) => ({ ...r, delta: calculateVariationPct(r.rate, r.current) })).sort((a, b) => a.date.localeCompare(b.date) || a.room.localeCompare(b.room));
  const moves = list.filter((r) => r.delta === null || r.delta !== 0), newest = list.reduce<string | null>((m, r) => !m || r.at > m ? r.at : m, null);
  const f = facts(run, { source: "Moteur tarifaire FLOWTYM", as_of: newest, from, to, tab: "opportunities", nature: "recommendation" }), none = "Aucune recommandation en attente";
  const out = [f("reco.count", "Recommandations en attente", list.length, "count", { nature: "observed" }), f("reco.moves", "Changements de prix proposés", moves.length, "count", { nature: "observed" }), f("reco.nights", "Nuits concernées par un changement", new Set(moves.map((r) => r.date)).size, "nights", { nature: "computed" })];
  const quotes: Quote[] = [];
  const add = (prefix: string, r: (typeof list)[number]) => {
    const at = { from: r.date, to: r.date, reason: none };
    out.push(f(`${prefix}.current`, `Prix actuel, ${r.room} ${r.plan}`, r.current, "money", { ...at, nature: "observed", source: "Calendrier tarifaire" }), f(`${prefix}.rate`, `Prix proposé, ${r.room} ${r.plan}`, r.rate, "money", at), f(`${prefix}.delta`, "Écart proposé", r.delta, "pct", at), f(`${prefix}.confidence`, "Couverture des sources", r.confidence, "pct", { ...at, digits: 0, nature: "computed" }));
    quotes.push(quote(`${prefix}.room`, `${r.room} ${r.plan}`, "external"));
  };
  rankBy(moves, (r) => Math.abs(r.delta ?? 0), "desc", 5).forEach((r, i) => add(`reco.top.${i + 1}`, r));
  if (from === to) list.slice(0, 6).forEach((r, i) => add(`reco.night.${i + 1}`, r));
  return { period: { from, to }, facts: out, quotes, rows: list.slice(0, 400).map((r) => ({ date: r.date, room_type: r.room, current_rate: r.current, recommended_rate: r.rate, delta_pct: r.delta, confidence: r.confidence })), tabs: ["opportunities", "ratecalendar"],
    unavailable: [...(list.length ? [] : [{ field: "recommandations", reason: `${none} sur la période. Le calcul se lance depuis Décisions RM.` }]), ...(list.length > 400 ? [{ field: "détail", reason: "400 lignes au plus sont détaillées ; les totaux portent sur toutes les recommandations." }] : [])],
    proposals: moves.length ? [{ label: "Examiner et décider les recommandations de prix", tab: "opportunities", requires_human_approval: true as const }] : [] };
};

const priceExplanation: Executor = async (run) => {
  const date = run.input.date as string, w = await window(run, date, date), plan = w.config.referencePlanId, active = w.config.roomTypes.filter((r) => r.isActive);
  if (!plan) throw new LoadError("Aucun plan tarifaire de référence : définissez-le dans les plans tarifaires.", 422);
  const wanted = run.input.room_type?.toLowerCase(), ranked = [...active].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || (b.roomsCount ?? 0) - (a.roomsCount ?? 0)), room = wanted ? ranked.find((r) => r.code.toLowerCase() === wanted) : ranked[0];
  if (!room) throw new LoadError(wanted ? "Typologie inconnue pour cet hôtel" : "Aucune typologie active", 404);
  const n = await moduleGet(run, "rate-calendar", rateCalendarModule, "night", { date, roomTypeId: room.id, ratePlanId: plan }), rec = n.recommendation, d = n.demand, floors = n.constraints.bounds.map((b: Json) => b.floor).filter((v: Json) => v !== null), ceilings = n.constraints.bounds.map((b: Json) => b.ceiling).filter((v: Json) => v !== null);
  const f = facts(run, { source: "Calendrier tarifaire", as_of: n.rate.updatedAt, from: date, to: date, tab: "ratecalendar" }), engine = { nature: "recommendation" as const, source: "Moteur tarifaire FLOWTYM", as_of: rec?.calculatedAt ?? null, reason: "Aucune recommandation en attente pour cette nuit" };
  const out = [
    f("price.current", "Prix actuel", n.rate.current, "money", { reason: "Aucun prix saisi ni importé pour cette nuit" }), f("price.recommended", "Prix proposé", rec?.rate, "money", engine), f("price.delta", "Écart proposé", calculateVariationPct(rec?.rate ?? null, n.rate.current), "pct", engine), f("price.confidence", "Couverture des sources", rec?.confidence, "pct", { ...engine, digits: 0, nature: "computed" }),
    f("price.occupancy", "Occupation de l'hôtel au carnet", d.hotel?.occupancyPct, "pct", { nature: "computed", source: reservationLabel(d.hotel?.source ?? null), as_of: d.hotel?.asOf ?? null, reason: "Carnet inconnu" }), f("price.room_occupancy", "Occupation de la typologie", d.roomType?.occupancyPct, "pct", { nature: "computed", source: "Inventaire importé", as_of: d.roomType?.asOf ?? null, reason: "Inventaire de la typologie inconnu" }),
    f("price.pickup7", "Chambres nettes depuis 7 jours", d.hotel?.pickup7, "rooms", { nature: "computed", source: reservationLabel(d.hotel?.source ?? null), as_of: d.hotel?.asOf ?? null, reason: "Aucun export du carnet à comparer" }), f("price.forecast", "Occupation prévue", d.forecast?.pct, "pct", { nature: "forecast", source: `Modèle ${d.forecast?.version ?? ""}`.trim(), reason: d.forecast?.reason ?? "Prévision indisponible" }),
    f("price.median", "Médiane des concurrents", n.compset?.median, "money", { nature: "computed", source: "Relevés concurrents", as_of: n.compset?.observedAt ?? null, reason: n.compset?.reason ?? "Concurrents non configurés" }), f("price.competitors", "Concurrents comparés", n.compset?.count, "count", { source: "Relevés concurrents", as_of: n.compset?.observedAt ?? null }),
    f("price.floor", "Plancher applicable", floors.length ? Math.max(...floors) : null, "money", { nature: "decision", reason: "Aucun plancher saisi" }), f("price.ceiling", "Plafond applicable", ceilings.length ? Math.min(...ceilings) : null, "money", { nature: "decision", reason: "Aucun plafond saisi" }), f("price.max_change", "Variation maximale autorisée", n.constraints.maxChangePct, "pct", { nature: "decision", reason: "Aucune limite saisie" }), f("price.locks", "Verrous actifs", n.constraints.locks.length, "count", { nature: "decision" }),
  ];
  return { period: { from: date, to: date }, facts: out, tabs: ["ratecalendar", "opportunities"], unavailable: [...(rec ? [] : [{ field: "recommandation", reason: "Aucune recommandation en attente : le moteur n'a pas été lancé pour cette nuit, ou la décision est déjà prise." }]), ...missingOf(n.unavailable.filter((u: Json) => u.field !== "remontée 30 jours"))],
    quotes: [quote("price.room", `${room.name} ${w.config.plans.find((p) => p.id === plan)?.code ?? ""}`, "external"), ...(rec ? (rec.reasons ?? []).slice(0, 6).map((r: Json, i: number) => quote(`price.reason.${i + 1}`, r)) : []), ...n.constraints.locks.slice(0, 2).map((l: Json, i: number) => quote(`price.lock.${i + 1}`, l.reason, "external")), ...n.markers.slice(0, 4).map((m: Json, i: number) => quote(`price.event.${i + 1}`, m.label, m.kind === "event" ? "external" : "engine"))],
    rows: (n.compset?.rates ?? []).map((r: Json) => ({ competitor: untrusted(r.name), rate: r.rate })), proposals: rec && rec.rate !== n.rate.current ? [{ label: "Décider cette recommandation", tab: "opportunities", requires_human_approval: true }] : [] };
};

const competitors: Executor = async (run) => {
  const from = clampStart(run), a = await moduleGet(run, "compset", compsetModule, "analysis", { from, days: String(daysBetween(from, run.input.to) + 1) }), days: Json[] = a.days, names = new Map<string, string>(a.members.map((m: Json) => [m.competitorId, untrusted(m.name)]));
  const observed = days.flatMap((d) => d.cells.map((c: Json) => c.observedAt)).filter(Boolean).sort().at(-1) ?? null, f = facts(run, { source: a.sources.length ? `Relevés concurrents (${a.sources.map((s: Json) => untrusted(s, 40)).join(", ")})` : "Relevés concurrents", as_of: observed, from, to: a.to, tab: "compset", nature: "computed" }), s = summarizePositioning(days), why = { reason: a.unavailable[0]?.reason ?? days.find((d) => d.unavailableReason)?.unavailableReason ?? "Aucune nuit comparable" };
  const own = "Tarif de l'hôtel", out = [f("comp.index", "Indice de prix moyen (100 = médiane)", s.averageIndex, "index", why), f("comp.compared", "Nuits comparables", s.compared, "nights"), f("comp.nights", "Nuits de la période", s.nights, "nights"), f("comp.above", "Nuits plus chères que la médiane", s.above, "nights"), f("comp.aligned", "Nuits alignées", s.aligned, "nights"), f("comp.below", "Nuits moins chères que la médiane", s.below, "nights"), f("comp.members", "Concurrents suivis", a.members.length, "count", { nature: "observed" })];
  if (days.length === 1) out.push(f("comp.own", own, days[0].own?.rate, "money", { as_of: days[0].own?.asOf ?? null, nature: "observed", source: "Calendrier tarifaire", reason: "Aucun tarif de l'hôtel" }), f("comp.median", "Médiane des concurrents", days[0].median, "money", why), f("comp.rank", "Rang de prix, 1 = le moins cher", days[0].rank, "count", why), f("comp.rank_of", "Hôtels classés", days[0].rankOf, "count", why));
  for (const [key, order, keep] of [["high", "desc", (v: number) => v > 102], ["low", "asc", (v: number) => v < 98]] as const) rankBy(days.filter((d) => d.index !== null && keep(d.index)), (d) => d.index, order, 3).forEach((d, i) => {
    const at = { from: d.date, to: d.date };
    out.push(f(`comp.${key}.${i + 1}.own`, own, d.own?.rate, "money", { ...at, as_of: d.own?.asOf ?? null, nature: "observed", source: "Calendrier tarifaire" }), f(`comp.${key}.${i + 1}.median`, "Médiane des concurrents", d.median, "money", at), f(`comp.${key}.${i + 1}.index`, "Indice de prix", d.index, "index", at));
  });
  const changes: Json[] = detectRateChanges(days, a.thresholdPct), quotes: Quote[] = [];
  out.push(f("comp.increases", "Hausses relevées", changes.filter((c) => c.kind === "increase").length, "count"), f("comp.decreases", "Baisses relevées", changes.filter((c) => c.kind === "decrease").length, "count"), f("comp.sold_out", "Passages à complet", changes.filter((c) => c.kind === "sold_out").length, "count"), f("comp.threshold", "Seuil d'un mouvement", a.thresholdPct, "pct", { nature: "decision", digits: 0 }));
  const priced = changes.filter((c) => c.changePct !== null).map((c) => ({ ...c, size: Math.abs(c.changePct) }));
  for (const [i, c] of rankBy(priced, (c) => c.size, "desc", 4).entries()) {
    const at = { from: c.date, to: c.date, as_of: c.observedAt }, k = `comp.move.${i + 1}`;
    out.push(f(`${k}.from`, "Tarif précédent", c.from, "money", { ...at, nature: "observed" }), f(`${k}.to`, "Dernier tarif", c.to, "money", { ...at, nature: "observed" }), f(`${k}.pct`, "Variation", c.changePct, "pct", at));
    quotes.push(quote(`${k}.name`, names.get(c.competitorId) ?? "Concurrent", "external", 80));
  }
  return { period: { from, to: a.to }, facts: out, quotes, rows: days.map((d) => ({ date: d.date, own_rate: d.own?.rate ?? null, median: d.median, index: d.index, sold_out: d.soldOut })), unavailable: missingOf(a.unavailable), tabs: ["compset"] };
};

const alerts: Executor = async (run) => {
  const r = await moduleGet(run, "alerts", alertsModule, ""), list: Json[] = r.alerts.filter((a: Json) => !["resolved", "snoozed"].includes(a.status)), f = facts(run, { source: "Règles d'alerte", as_of: r.lastEvaluation?.at ?? null, tab: "alerts", nature: "computed" });
  const rank = ["critique", "haute"], evaluated = r.lastEvaluation ? null : "Aucune évaluation des alertes : ouvrez l'écran Alertes pour la lancer";
  const out = [f("alerts.count", "Alertes ouvertes", evaluated && !list.length ? null : list.length, "count", { reason: evaluated ?? "Inconnu" }), f("alerts.urgent", "Priorité critique ou haute", evaluated && !list.length ? null : list.filter((a) => rank.includes(a.priority)).length, "count", { reason: evaluated ?? "Inconnu" }), f("alerts.evaluated", "Dernière évaluation", r.lastEvaluation ? Date.parse(r.lastEvaluation.at) : null, "datetime", { reason: evaluated ?? "Inconnu" })];
  const top = [...list].sort((a, b) => b.score - a.score).slice(0, 5);
  top.forEach((a, i) => out.push(f(`alerts.${i + 1}.score`, `Score, ${untrusted(a.priority)}`, a.score, "count", { from: a.stay_from ?? null, to: a.stay_to ?? null, as_of: a.data_as_of ?? null, source: untrusted(a.source) })));
  return { period: null, facts: out, quotes: top.flatMap((a, i) => [quote(`alerts.${i + 1}.title`, a.title, "engine", 200), quote(`alerts.${i + 1}.summary`, a.summary, "engine", 500), quote(`alerts.${i + 1}.action`, a.suggested_action, "engine", 300)]),
    rows: list.slice(0, 100).map((a) => ({ priority: untrusted(a.priority, 20), score: a.score, stay_from: a.stay_from ?? null, stay_to: a.stay_to ?? null, first_detected_at: a.first_detected_at, tab: String(a.target_tab ?? "alerts") })), tabs: ["alerts"], unavailable: evaluated ? [{ field: "alertes", reason: evaluated }] : missingOf(r.lastEvaluation.unavailable?.map((u: Json) => ({ field: r.settings?.rules?.[u.rule] ?? u.rule, reason: u.reason }))) };
};

const restrictions: Executor = async (run) => {
  const from = clampStart(run), r = await moduleGet(run, "restrictions", restrictionsModule, "", { from, to: run.input.to }), nights: Json[] = r.nights, f = facts(run, { source: "Calendrier et règles de séjour", as_of: r.asOf, from, to: r.to, tab: "strategies", nature: "decision" });
  const min = (n: Json) => n.restrictions.minStayArrival ?? n.restrictions.minStayThrough, any = (n: Json) => (min(n) ?? 1) > 1 || n.restrictions.closedToArrival || n.restrictions.closedToDeparture || n.restrictions.stopSell || n.restrictions.maxStay !== null;
  const active = nights.filter(any), out = [f("restr.nights", "Nuits de la période", nights.length, "nights", { nature: "computed" }), f("restr.active", "Nuits avec au moins une restriction", active.length, "nights"), f("restr.min_stay", "Nuits avec séjour minimum", nights.filter((n) => (min(n) ?? 1) > 1).length, "nights"), f("restr.cta", "Nuits fermées à l'arrivée", nights.filter((n) => n.restrictions.closedToArrival).length, "nights"), f("restr.stop", "Nuits fermées à la vente", nights.filter((n) => n.restrictions.stopSell).length, "nights"), f("restr.pressure", "Nuits sous forte pression", nights.filter((n) => n.pressure === "compression" || n.pressure === "tight").length, "nights", { nature: "forecast" }), f("restr.suggestions", "Restrictions proposées", r.suggestions.length, "count", { nature: "recommendation" }), f("restr.stranded", "Nuits rendues invendables", r.stranded.length, "nights", { nature: "computed" })];
  active.slice(0, 5).forEach((n, i) => out.push(f(`restr.${i + 1}.min`, "Séjour minimum", min(n), "nights", { from: n.date, to: n.date, reason: "Pas de séjour minimum : autre restriction" })));
  const room = r.roomTypes.find((x: Json) => x.id === r.selected.roomTypeId), plan = r.ratePlans.find((x: Json) => x.id === r.selected.ratePlanId);
  return { period: { from, to: r.to }, facts: out, tabs: ["strategies"], unavailable: missingOf(r.unavailable), quotes: [quote("restr.scope", `${room?.name ?? "typologie"} ${plan?.code ?? ""}`, "external"), ...r.suggestions.slice(0, 3).map((s: Json, i: number) => quote(`restr.reason.${i + 1}`, s.draft?.reason ?? s.reason))],
    rows: nights.map((n) => ({ date: n.date, min_stay_arrival: min(n) ?? null, closed_to_arrival: !!n.restrictions.closedToArrival, closed_to_departure: !!n.restrictions.closedToDeparture, stop_sell: !!n.restrictions.stopSell, pressure: n.pressure ?? null })), proposals: r.suggestions.length ? [{ label: "Examiner les restrictions proposées", tab: "strategies", requires_human_approval: true }] : [] };
};

const overbooking: Executor = async (run) => {
  const from = clampStart(run), r = await moduleGet(run, "restrictions", restrictionsModule, "overbooking", { from, to: run.input.to }), e = r.estimate, f = facts(run, { source: "Réservations importées", as_of: r.asOf, from, to: r.to, tab: "strategies", nature: "recommendation" }), nights: Json[] = r.nights;
  const history = { nature: "computed" as const, from: e?.from ?? null, to: e?.to ?? null, reason: "Aucune réservation passée à analyser" }, blocked = nights.find((n) => n.overbooking.reason && n.overbooking.criticalRatio === null)?.overbooking.reason ?? null;
  const usable = blocked && nights.every((n) => n.overbooking.criticalRatio === null) ? null : nights, out = [f("over.rate", "Chambres perdues au dernier moment (absences et annulations tardives)", e?.rate === undefined || e?.rate === null ? null : e.rate * 100, "pct", history), f("over.judged", "Réservations analysées", e?.judged, "count", history), f("over.max", "Plafond de surréservation", r.settings.maxPct, "pct", { nature: "decision", digits: 0, source: "Paramètres économiques" }),
    f("over.nights", "Nuits où surréserver est conseillé", usable ? nights.filter((n) => n.overbooking.rooms > 0).length : null, "nights", { reason: blocked ?? "Calcul impossible" })];
  rankBy(nights.filter((n) => n.overbooking.rooms > 0), (n) => n.overbooking.rooms, "desc", 5).forEach((n, i) => out.push(f(`over.${i + 1}.rooms`, "Chambres à surréserver", n.overbooking.rooms, "rooms", { from: n.date, to: n.date })));
  if (nights.length === 1) out.push(f("over.left", "Chambres libres", nights[0].roomsLeft, "rooms", { nature: "observed", reason: "Carnet ou capacité inconnus" }));
  return { period: { from, to: r.to }, facts: out, tabs: ["strategies"], unavailable: [...missingOf(r.unavailable), ...(usable ? [] : [{ field: "surréservation", reason: blocked as string }])], rows: nights.map((n) => ({ date: n.date, rooms: n.overbooking.criticalRatio === null ? null : n.overbooking.rooms, rooms_left: n.roomsLeft })) };
};

const groups: Executor = async (run) => {
  const r = await moduleGet(run, "groups", groupsModule, ""), open: Json[] = r.requests.filter((g: Json) => ["inquiry", "offered", "option"].includes(g.status)).sort((a: Json, b: Json) => a.arrival.localeCompare(b.arrival)), top = open.slice(0, 5);
  const details = await Promise.all(top.map((g) => g.analysis ? moduleGet(run, "groups", groupsModule, String(g.id)) : null)), f0 = facts(run, { source: "Dossiers de groupe", tab: "groups" }), out: Fact[] = [f0("groups.open", "Dossiers en cours", open.length, "count")], quotes: Quote[] = [], unavailable: Missing[] = [];
  for (const [i, g] of top.entries()) {
    const k = `groups.${i + 1}`, x = details[i]?.analysis, c = x?.result?.analysis, last = shiftDate(g.departure, -1), name = untrusted(g.name), f = facts(run, { source: "Analyse de déplacement", as_of: x?.created_at ?? null, from: g.arrival, to: last, tab: "groups", nature: "forecast" }), why = { reason: "Dossier jamais analysé" };
    quotes.push(quote(`${k}.name`, g.name, "external", 80));
    out.push(f(`${k}.nights`, "Nuitées demandées", g.room_nights, "nights", { nature: "observed", source: "Dossier de groupe" }), f(`${k}.rate`, "Tarif demandé", g.proposed_rate, "money", { nature: "observed", source: "Dossier de groupe", digits: 2, reason: "Tarif non saisi" }),
      f(`${k}.minimum`, "Tarif minimum, cas prudent", c?.cases?.prudent?.minimumRate, "money", { ...why, digits: 2 }), f(`${k}.displaced`, "Nuitées individuelles déplacées, cas prudent", c?.cases?.prudent?.displacedRooms, "nights", { ...why, digits: 1 }), f(`${k}.net`, "Gain net, cas prudent", c?.cases?.prudent?.netValue, "money", why));
    if (!x) unavailable.push({ field: `analyse du dossier « ${name} »`, reason: "Dossier jamais analysé" }); else if (!g.analysis.current) unavailable.push({ field: `analyse du dossier « ${name} »`, reason: "Le dossier a changé depuis sa dernière analyse" });
  }
  return { period: null, facts: out, quotes, unavailable, tabs: ["groups"], rows: open.map((g) => ({ arrival: g.arrival, departure: g.departure, room_nights: g.room_nights, proposed_rate: g.proposed_rate, status: g.status, proposal: g.analysis?.proposal ?? null, analysis_current: !!g.analysis?.current })), proposals: open.length ? [{ label: "Analyser et décider les dossiers de groupe", tab: "groups", requires_human_approval: true }] : [] };
};

const channels: Executor = async (run) => {
  const { ctx, today } = run, asOf = ctx.now().toISOString(), from = shiftDate(today, -365), to = shiftDate(today, -1);
  const [[load, source], w, y] = await Promise.all([configuredReservationSource(ctx).then(async (ref) => [await loadDemandWindow(ctx.supabase, ctx.hotel, { startDate: from, endDate: to, asOf, sinceIso: asOf }, ref), ref] as const), window(run, today, today), loadYieldContext(ctx)]);
  if (load.status !== "ok") { if (load.status === "error" || load.status === "truncated") throw new LoadError(load.error.message, 413); }
  const events = load.status === "ok" ? load.window.events : [], systems = [...new Set(events.map((e) => e.source_system))], reference = source ?? (systems.length === 1 ? systems[0] : null), byChannel = new Map<string, number>();
  let skipped = 0, seen: string | null = null;
  // deno-lint-ignore no-explicit-any
  for (const s of currentStates(events as any, ctx.now().getTime()).values()) {
    if (s.source_system !== reference || ["cancelled", "no_show", "tentative", "screened"].includes(String(s.status)) || s.arrival_date < from || s.arrival_date > to) continue;
    const revenue = s.room_revenue === null || s.room_revenue === undefined ? NaN : Number(s.room_revenue);
    if (s.revenue_basis !== "net_of_tax" || !Number.isFinite(revenue) || (s.currency && s.currency !== ctx.hotel.currency)) { skipped++; continue; }
    if (!seen || s.observed_at > seen) seen = s.observed_at;
    const c = untrusted(s.channel ?? "Canal non renseigné", 60);
    byChannel.set(c, (byChannel.get(c) ?? 0) + revenue);
  }
  const total = [...byChannel.values()].reduce((a, b) => a + b, 0), key = (v: string) => v.toLowerCase().replace(/\.com$|[^a-z0-9]/g, ""), vat = w.config.taxes?.vatPct ?? null;
  const rows = [...byChannel].map(([channel, revenue]) => {
    const c = w.config.commissions.find((x) => key(x.code) === key(channel) || key(x.label) === key(channel)), pct = c?.pct ?? null, gross = c?.basis === "ttc" ? vat === null ? null : revenue * (1 + vat / 100) : revenue;
    return { date: channel, channel, revenue, share: total > 0 ? revenue / total * 100 : null, pct, cost: pct === null || gross === null ? null : gross * pct / 100 };
  }).sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1) || b.revenue - a.revenue);
  const f = facts(run, { source: reservationLabel(reference), as_of: seen, from, to, tab: "sources", nature: "computed" }), e = y.ok ? y.value : null, out = [f("channels.cost_pct", "Coût de distribution, part du revenu hébergement", e?.economics.commissionPct, "pct", { source: e?.sources.commission ? `Coût de distribution : ${untrusted(e.sources.commission, 200)}` : null, as_of: null, reason: "Coût de distribution ni importé ni saisi" }), f("channels.count", "Canaux avec des arrivées", rows.length, "count")], quotes: Quote[] = [];
  for (const [i, r] of rows.slice(0, 6).entries()) {
    const k = `channels.${i + 1}`;
    out.push(f(`${k}.share`, "Part du revenu hébergement", r.share, "pct"), f(`${k}.revenue`, "Revenu hébergement HT", r.revenue, "money"), f(`${k}.commission`, "Commission", r.pct, "pct", { nature: "hypothesis", source: "Commissions saisies", tab: "settings", reason: "Commission non saisie pour ce canal" }), f(`${k}.cost`, "Coût estimé HT", r.cost, "money", { reason: r.pct === null ? "Commission non saisie pour ce canal" : "Taux de TVA non saisi" }));
    quotes.push(quote(`${k}.name`, r.channel, "external", 60));
  }
  const without = rows.filter((r) => r.cost === null).length, unavailable: Missing[] = [...(rows.length ? [] : [{ field: "canaux", reason: reference ? "Aucune arrivée avec un revenu hors taxes sur 365 jours" : "Aucune source de réservations de référence" }]), ...(without ? [{ field: "commissions par canal", reason: `${without} canal(aux) sans commission saisie : leur coût ne peut pas être classé.` }] : []), ...(skipped ? [{ field: "revenus", reason: `${skipped} réservation(s) écartée(s) : montant absent, taxes comprises ou autre devise.` }] : [])];
  return { period: { from, to }, facts: out, quotes, unavailable, tabs: ["planning", "sources"], rows: rows.map((r) => ({ channel: r.channel, revenue_share_pct: r.share, commission_pct: r.pct, cost: r.cost })) };
};

const rateChanges: Executor = async (run) => {
  const days = run.input.since_days as number, since = new Date(run.ctx.now().getTime() - days * 86_400_000).toISOString(), r = await moduleGet(run, "rate-calendar", rateCalendarModule, "change-sets"), list: Json[] = r.changeSets.filter((s: Json) => s.appliedAt >= since && !s.undone && !s.undoOf);
  const from = shiftDate(run.today, -days), f = facts(run, { source: "Journal du calendrier tarifaire", as_of: run.ctx.now().toISOString(), from, to: run.today, tab: "ratecalendar", nature: "decision" });
  return { period: { from, to: run.today }, facts: [f("changes.sets", "Lots de prix appliqués", list.length, "count"), f("changes.rates", "Tarifs modifiés", list.reduce((n, s) => n + Number(s.summary?.changed ?? 0), 0), "count")], rows: list.map((s) => ({ applied_at: s.appliedAt, changed: s.summary?.changed ?? null, from: s.summary?.from ?? null, to: s.summary?.to ?? null })), tabs: ["ratecalendar"] };
};

const events: Executor = async (run) => {
  const { from, to } = run.input, w = await window(run, from, to), seen = new Map<string, { label: string; kind: "event" | "holiday" | "bridge" | "school"; from: string; to: string; score: number | null }>();
  for (const e of w.events) seen.set(`event|${e.title}|${e.from}`, { label: e.title, kind: "event", from: e.from < from ? from : e.from, to: e.to > to ? to : e.to, score: e.score });
  for (let d = from; d <= to; d = shiftDate(d, 1)) for (const m of markersFor(run.ctx, w, d)) if (m.kind !== "event") { const k = `${m.kind}|${m.label}`, x = seen.get(k); if (x && x.to >= shiftDate(d, -1)) x.to = d; else seen.set(x ? `${k}|${d}` : k, { label: m.label, kind: m.kind, from: d, to: d, score: null }); }
  const list = [...seen.values()].sort((a, b) => a.from.localeCompare(b.from) || (b.score ?? -1) - (a.score ?? -1)), own = list.filter((e) => e.kind === "event"), f = facts(run, { source: "Événements validés et calendrier français", from, to, tab: "calendar" }), shown = [...rankBy(own.map((e) => ({ ...e, date: e.from })), (e) => e.score ?? 0, "desc", 5), ...list.filter((e) => e.kind !== "event").slice(0, 6)];
  const out = [f("events.count", "Événements validés", own.length, "count"), f("events.calendar", "Jours fériés, ponts et vacances", list.length - own.length, "count")];
  shown.forEach((e, i) => out.push(f(`events.${i + 1}.score`, "Impact estimé, sur 100", e.score, "count", { from: e.from, to: e.to, nature: "hypothesis", reason: e.kind === "event" ? "Impact non évalué" : "Repère du calendrier" })));
  return { facts: out, quotes: shown.map((e, i) => quote(`events.${i + 1}.name`, e.label, e.kind === "event" ? "external" : "engine", 100)), rows: list.map((e) => ({ from: e.from, to: e.to, kind: e.kind, score: e.score })), tabs: ["calendar"], unavailable: [] };
};

export const MARKET_TOOLS = { "rms.recommendations": recommendations, "rms.price_explanation": priceExplanation, "rms.competitors": competitors, "rms.alerts": alerts, "rms.restrictions": restrictions, "rms.overbooking": overbooking, "rms.groups": groups, "rms.channels": channels, "rms.rate_changes": rateChanges, "rms.events": events } satisfies Partial<Record<ToolKey, Executor>>;
