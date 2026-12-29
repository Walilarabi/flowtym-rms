/** Gabarits de phrases par sujet. Chaque fonction écrit les phrases et renvoie les sujets à proposer ensuite. Pur. */
import type { Intent } from "./assistantIntents.ts";
import type { Writer } from "./assistantComposer.ts";

type Template = (w: Writer) => Intent[];
const top = (w: Writer, prefix: string, n: number, section: "facts" | "calculations" | "forecasts" | "hypotheses" | "recommendations", t: (k: string) => string) => w.each(prefix, n, (k) => w.add(section, t(k)));
const compared = (w: Writer, compared_: string, total: string) => { if (w.has(compared_) && w.value(compared_) !== w.value(total)) w.lowered.push("La comparaison avec N-1 ne couvre pas toutes les nuits."); };

const FIRST = { adr: "Prix moyen HT : {X.adr}.", revpar: "RevPAR : {X.revpar}.", revenue: "Revenu hébergement HT : {X.revenue}.", occupancy: "" } as const;
/** Répond d'abord avec l'indicateur demandé. */
const focused = (w: Writer, prefix: string) => { const t = w.focus && FIRST[w.focus]; if (t) w.headline(t.replace("X", prefix)); };
const position: Template = (w) => {
  focused(w, "position");
  if (w.head) w.add("facts", "Occupation : {position.occupancy}, soit {position.rooms} sur {position.known}.");
  w.headline("Occupation : {position.occupancy}, soit {position.rooms} sur {position.known}.", "Occupation inconnue sur cette période, {position.known} seulement.");
  w.add("facts", "Revenu hébergement HT : {position.revenue}.");
  w.add("calculations", "Prix moyen : {position.adr} ; RevPAR : {position.revpar}.");
  w.add("calculations", "Au même délai l'an dernier : {pace.reference}, contre {pace.rooms} aujourd'hui, soit {+:pace.pct} sur {pace.compared}.");
  if (!w.tools.has("rms.pace")) comparison(w);
  if (w.has("position.known") && w.value("position.known") !== w.value("position.nights")) w.lowered.push("Toutes les nuits de la période ne sont pas connues.");
  return ["forecast", "pace", "weak_nights"];
};
const comparison = (w: Writer) => {
  w.add("calculations", "Occupation N-1 : {position.ly_occupancy}, soit un écart de {+:position.var_occupancy} sur {position.compared}.");
  w.add("calculations", "Prix moyen N-1 : {position.ly_adr}, soit {+:position.var_adr}. Revenu N-1 : {position.ly_revenue}, soit {+:position.var_revenue}.");
  compared(w, "position.compared", "position.nights");
};

const why_low: Template = (w) => {
  const past = !w.tools.has("rms.forecast");
  if (past) {
    if ((w.value("position.var_occupancy") ?? -1) >= 0) w.headline("L'occupation réalisée est de {position.occupancy} : elle n'est pas en baisse face à N-1 ({+:position.var_occupancy}).");
    w.headline("L'occupation réalisée est de {position.occupancy}, soit {+:position.var_occupancy} face à N-1.", "L'occupation réalisée est de {position.occupancy}.");
    comparison(w);
    w.add("hypotheses", "Seul l'écart est mesuré : la cause d'une période passée n'est pas enregistrée dans les données.");
    return ["compare_ly", "revenue_effect", "pace"];
  }
  const delta = w.value("pace.delta"), pick = w.value("pickup.d7"), index = w.value("comp.index");
  if (delta !== null && delta < 0) w.headline("Le carnet est en retard de {abs:pace.delta} sur N-1 au même délai ({pace.pct}). Occupation au carnet : {position.occupancy}.");
  else if (delta !== null) w.headline("L'occupation au carnet est de {position.occupancy}, mais elle n'est pas en retard : {+:pace.delta} face à N-1 au même délai.");
  w.headline("L'occupation au carnet est de {position.occupancy}. Sans carnet N-1 comparable, je ne peux pas dire si elle est faible.");
  top(w, "position.low", 3, "facts", (k) => `{d:${k}.occupancy} : {${k}.occupancy} d'occupation, {${k}.left} libres.`);
  w.add("calculations", "Depuis 7 jours, le carnet a bougé de {+:pickup.d7}.");
  w.add("calculations", "Prix : indice {comp.index} face à la médiane des concurrents (100 = médiane) sur {comp.compared}.");
  w.add("forecasts", "Occupation prévue à la fin : {forecast.occupancy}, soit {+:forecast.var_occupancy} face à N-1 final.");
  if (pick !== null && pick <= 0) w.add("hypotheses", "Le carnet ne progresse plus depuis 7 jours ({+:pickup.d7}) : contrôler les annulations et la disponibilité en ligne.");
  if (index !== null && index > 102) w.add("hypotheses", "Le prix peut freiner : vous êtes au-dessus de la médiane des concurrents (indice {comp.index}). Le lien de cause à effet n'est pas prouvé.");
  if (index !== null && index < 98) w.add("hypotheses", "Le prix n'explique sans doute pas l'écart : vous êtes sous la médiane des concurrents (indice {comp.index}).");
  if ((w.value("restr.active") ?? 0) > 0) w.add("hypotheses", "Des restrictions de séjour touchent {restr.active} : elles peuvent bloquer des ventes.");
  if (!w.sections.hypotheses.length) w.add("hypotheses", "Aucune cause évidente dans le prix, le rythme récent ou les restrictions. La demande peut être simplement plus faible.");
  return ["recommendations", "competitors", "weak_nights"];
};

const recommendations: Template = (w) => {
  const moves = w.value("reco.moves"), single = [...w.facts.keys()].some((k) => k.startsWith("reco.night."));
  if (w.value("reco.count") === 0) w.headline("{c:reco.count}Aucune recommandation de prix n'est en attente sur cette période. Je n'en invente pas : lancez le calcul depuis Décisions RM.");
  else if (single) w.headline("Le moteur propose {reco.night.1.rate} pour {q:reco.night.1.room}, contre {reco.night.1.current} aujourd'hui.", "Le moteur propose {reco.night.1.rate} pour {q:reco.night.1.room}.");
  else if (moves === 0) w.headline("{reco.count} {reco.count|recommandation|recommandations} en attente, sans changement de prix.");
  else w.headline("{reco.moves} {reco.moves|changement|changements} de prix à décider, sur {reco.nights}.");
  top(w, single ? "reco.night" : "reco.top", 6, "recommendations", (k) => `{d:${k}.rate}, {q:${k}.room} : {${k}.current} aujourd'hui, {${k}.rate} proposé ({+:${k}.delta}).`);
  if (w.value("reco.count")) w.add("hypotheses", "Chaque proposition attend une décision humaine ; rien n'est publié.");
  return ["why_price", "competitors", "decide"];
};

const decide: Template = (w) => {
  const moves = w.value("reco.moves") ?? 0, alerts = w.value("alerts.urgent") ?? 0;
  if (moves && alerts) w.headline("{reco.nights} {reco.nights|attend|attendent} une décision de prix, et {alerts.urgent} {alerts.urgent|alerte prioritaire est ouverte|alertes prioritaires sont ouvertes}.");
  else if (moves) w.headline("{reco.nights} {reco.nights|attend|attendent} une décision de prix.");
  else if (alerts) w.headline("Aucun changement de prix en attente ; {alerts.urgent} {alerts.urgent|alerte prioritaire est ouverte|alertes prioritaires sont ouvertes}.");
  w.headline("{c:reco.moves}{c:alerts.urgent}Aucune décision urgente : ni changement de prix en attente, ni alerte prioritaire connue.");
  top(w, "alerts", 3, "facts", (k) => `{q:${k}.title} (score {${k}.score})`);
  top(w, "pace.behind", 3, "calculations", (k) => `{d:${k}} : {abs:${k}} de retard sur N-1 au même délai.`);
  top(w, "reco.top", 5, "recommendations", (k) => `{d:${k}.rate}, {q:${k}.room} : {${k}.current} aujourd'hui, {${k}.rate} proposé ({+:${k}.delta}).`);
  top(w, "alerts", 3, "recommendations", (k) => `{q:${k}.action}`);
  return ["recommendations", "alerts", "why_price"];
};

const landingBody = (w: Writer) => {
  w.add("facts", "Déjà réalisé : {landing.realised} ; au carnet : {landing.booked}.");
  w.add("calculations", "Écart au budget de {landing.budget} : {+:landing.budget_gap} ({+:landing.budget_pct}).");
  w.add("calculations", "Écart à N-1 : {+:landing.ly_gap} ({+:landing.ly_pct}).");
  w.add("forecasts", "Reste à venir, ventes moins annulations : {+:landing.to_come}. Occupation {landing.occupancy}, prix moyen {landing.adr}, RevPAR {landing.revpar}.");
  if (w.value("landing.low") !== w.value("landing.high")) w.add("hypotheses", "Entre {landing.low} (scénario prudent) et {landing.high} (scénario haut).");
  if ((w.value("landing.budget_months") ?? 12) < 12) w.add("hypotheses", "Le budget se compare sur {landing.budget_months} mois complets seulement.");
};
const landing: Template = (w) => {
  w.headline("Atterrissage prévu : {landing.revenue} de revenu hébergement HT, soit {+:landing.budget_pct} face au budget.", "Atterrissage prévu : {landing.revenue} de revenu hébergement HT.", "L'atterrissage ne peut pas être calculé. Réalisé connu : {landing.realised}.");
  landingBody(w);
  return ["budget_gap", "revenue_effect", "forecast_reliability"];
};
const budget_gap: Template = (w) => {
  const gap = w.value("landing.budget_gap");
  if (gap !== null) w.headline(gap < 0 ? "Oui, en retard de {abs:landing.budget_gap} sur le budget ({landing.budget_pct})." : "Non : l'atterrissage dépasse le budget de {landing.budget_gap} ({+:landing.budget_pct}).");
  w.headline("Aucun budget pour cette période : l'écart ne peut pas être calculé. Atterrissage prévu : {landing.revenue}.");
  landingBody(w);
  return ["landing", "revenue_effect", "decide"];
};
const revenue_effect: Template = (w) => {
  const ref = w.has("landing.ly_gap") ? "ly" : "budget", name = ref === "ly" ? "N-1" : "le budget", v = w.value(`landing.${ref}_volume`), p = w.value(`landing.${ref}_price`);
  if (v !== null && p !== null) w.headline(`L'écart de {+:landing.${ref}_gap} face à ${name} vient surtout ${Math.abs(v) >= Math.abs(p) ? `du volume ({+:landing.${ref}_volume})` : `du prix ({+:landing.${ref}_price})`}.`);
  w.headline("L'effet prix et l'effet volume ne sont pas calculables : ni N-1 complet, ni budget. Atterrissage prévu : {landing.revenue}.");
  for (const [r, label] of [["ly", "à N-1"], ["budget", "au budget"]]) w.add("calculations", `Face ${label} : effet volume {+:landing.${r}_volume}, effet prix {+:landing.${r}_price} ; occupation {+:landing.${r}_occupancy}, prix moyen {+:landing.${r}_adr}.`);
  w.add("forecasts", "Atterrissage prévu : {landing.revenue} ; reste à venir, ventes moins annulations : {+:landing.to_come}.");
  return ["landing", "pace", "why_low"];
};

const why_price: Template = (w) => {
  w.headline(...(w.value("price.delta") === 0 ? ["Le prix est de {price.current} et le moteur propose de le garder, pour le {d:price.current}."] : ["Le prix est de {price.current} et le moteur propose {price.recommended} ({+:price.delta}), pour le {d:price.current}."]), "Le prix est de {price.current} pour le {d:price.current}. Aucune recommandation en attente ne l'explique.", "Aucun prix n'est saisi pour le {d:price.competitors}. Le moteur propose {price.recommended}.", "Aucun prix n'est connu pour le {d:price.competitors}.");
  w.add("facts", "Prix expliqué : {q:price.room}.");
  w.add("facts", "Occupation au carnet : {price.occupancy} pour l'hôtel.");
  w.add("facts", "Occupation de la typologie : {price.room_occupancy}.");
  w.add("calculations", "Médiane de {price.competitors} {price.competitors|concurrent|concurrents} : {price.median}.");
  w.add("forecasts", "Occupation prévue : {price.forecast}.");
  w.add("hypotheses", "Limites saisies par l'hôtel : plancher {price.floor}, plafond {price.ceiling}.");
  w.add("hypotheses", "Variation maximale autorisée : {price.max_change}.");
  for (let i = 1; i <= 6; i++) w.quotes.has(`price.reason.${i}`) && w.add("recommendations", `Motif du moteur : {q:price.reason.${i}}`);
  for (let i = 1; i <= 2; i++) w.quotes.has(`price.lock.${i}`) && w.add("facts", `Prix verrouillé : {q:price.lock.${i}}`);
  for (let i = 1; i <= 4; i++) w.quotes.has(`price.event.${i}`) && w.add("facts", `Repère de calendrier : {q:price.event.${i}}`);
  return ["competitors", "recommendations", "forecast"];
};

/** Remontée mesurée depuis 1, 7 ou 30 jours : la plus proche de la durée demandée. */
export const windowOf = (since: number | null): "1" | "7" | "30" => since !== null && since <= 1 ? "1" : since === null || since <= 14 ? "7" : "30";
const pickupBody = (w: Writer) => {
  const d = windowOf(w.since);
  if (w.since !== null && String(w.since) !== d) w.lowered.push("La remontée est mesurée depuis 1, 7 ou 30 jours : la durée la plus proche a été retenue.");
  w.headline(`Le carnet a bougé de {+:pickup.d${d}} depuis ${d === "1" ? "hier" : `${d} jours`}.`, "Remontée inconnue sur cette durée. Depuis 7 jours : {+:pickup.d7}.", "Remontée inconnue sur cette durée. Depuis hier : {+:pickup.d1}.");
  if (d !== "30") { top(w, `pickup.d${d}.up`, 3, "calculations", (k) => `{d:${k}} : {+:${k}}.`); top(w, `pickup.d${d}.down`, 3, "calculations", (k) => `{d:${k}} : {${k}}, contrôler les annulations.`); }
};
const pickup: Template = (w) => {
  pickupBody(w);
  w.add("facts", "Revenu net gagné depuis 7 jours : {+:pickup.revenue7}.");
  w.add("hypotheses", "Il s'agit de chambres nettes : réservations nouvelles moins annulations.");
  return ["pace", "changes", "forecast"];
};
const changes: Template = (w) => {
  pickupBody(w);
  if (w.value("changes.sets") === 0) w.add("facts", "Aucun lot de prix appliqué dans le calendrier tarifaire {d:changes.sets}.");
  else w.add("facts", "{changes.sets} {changes.sets|lot de prix appliqué|lots de prix appliqués}, {changes.rates} {changes.rates|tarif modifié|tarifs modifiés}.");
  w.add("calculations", "Concurrents, d'un relevé à l'autre : {comp.increases} {comp.increases|hausse|hausses}, {comp.decreases} {comp.decreases|baisse|baisses}, {comp.sold_out} {comp.sold_out|passage|passages} à complet.");
  return ["pickup", "competitor_changes", "decide"];
};
const pace: Template = (w) => {
  const d = w.value("pace.delta");
  w.headline(d !== null && d < 0 ? "En retard de {abs:pace.delta} sur N-1 au même délai ({pace.pct})." : d === 0 ? "Au même niveau que N-1 au même délai : {pace.rooms}." : "En avance de {pace.delta} sur N-1 au même délai ({+:pace.pct}).", "Avance ou retard inconnus : aucun carnet N-1 au même délai.");
  w.add("facts", "Au carnet : {pace.rooms}, contre {pace.reference} l'an dernier, sur {pace.compared}.");
  top(w, "pace.behind", 3, "calculations", (k) => `{d:${k}} : {abs:${k}} de retard.`);
  top(w, "pace.ahead", 3, "calculations", (k) => `{d:${k}} : {${k}} d'avance.`);
  return ["pickup", "why_low", "landing"];
};
const compare_ly: Template = (w) => {
  if (w.tools.has("rms.landing")) {
    w.headline("Atterrissage prévu : {landing.revenue}, soit {+:landing.ly_pct} face à N-1.", "La comparaison avec N-1 n'est pas calculable. Atterrissage prévu : {landing.revenue}.");
    w.add("calculations", "Écart à N-1 : {+:landing.ly_gap} ; occupation {+:landing.ly_occupancy} ; prix moyen {+:landing.ly_adr}.");
    w.add("facts", "Revenu N-1 : {landing.ly}. Déjà réalisé : {landing.realised}.");
  } else if (w.tools.has("rms.forecast")) {
    w.headline("Revenu prévu : {forecast.revenue}, soit {+:forecast.var_revenue} face à N-1 final.", "La comparaison avec N-1 n'est pas calculable. Revenu prévu : {forecast.revenue}.");
    w.add("calculations", "Au même délai : {pace.rooms} au carnet, contre {pace.reference} l'an dernier ({+:pace.pct}).");
    w.add("forecasts", "Occupation prévue {forecast.occupancy} ({+:forecast.var_occupancy}) ; prix moyen prévu {forecast.adr} ({+:forecast.var_adr}).");
    compared(w, "forecast.compared", "forecast.period_nights");
  } else {
    w.headline("Revenu réalisé : {position.revenue}, soit {+:position.var_revenue} face à N-1.", "Revenu réalisé : {position.revenue}. N-1 n'est pas comparable.");
    w.add("facts", "Occupation : {position.occupancy} ; prix moyen : {position.adr}.");
    comparison(w);
  }
  w.add("hypotheses", w.tools.has("rms.landing") ? "N-1 désigne le même mois civil de l'année précédente." : "N-1 désigne le même jour de semaine de l'année précédente.");
  return ["revenue_effect", "pace", "landing"];
};

const competitors: Template = (w) => {
  const x = w.value("comp.index"), side = x === null ? "" : x > 102 ? "Oui, plus cher que la médiane des concurrents" : x < 98 ? "Non, moins cher que la médiane des concurrents" : "Non, vous êtes aligné sur la médiane des concurrents";
  w.headline(`${side} : {comp.own} contre {comp.median} (indice {comp.index}).`, `${side} : indice {comp.index} (100 = médiane) sur {comp.compared}.`, "La comparaison n'est pas possible sur cette période : {comp.compared} avec assez de relevés.");
  w.add("facts", "{comp.members} {comp.members|concurrent suivi|concurrents suivis}.");
  w.add("calculations", "Plus cher : {comp.above} ; aligné : {comp.aligned} ; moins cher : {comp.below}.");
  w.add("calculations", "Rang de prix : {comp.rank} sur {comp.rank_of}, le premier étant le moins cher.");
  top(w, "comp.high", 3, "calculations", (k) => `Plus cher que la médiane, {d:${k}.index} : {${k}.own} contre {${k}.median}.`);
  top(w, "comp.low", 3, "calculations", (k) => `Moins cher que la médiane, {d:${k}.index} : {${k}.own} contre {${k}.median}.`);
  if (x !== null) w.add("hypotheses", "Un écart de prix n'est pas une erreur : qualité, emplacement et services ne sont pas dans la comparaison.");
  return ["competitor_changes", "recommendations", "why_price"];
};
const competitor_changes: Template = (w) => {
  w.headline("{comp.increases} {comp.increases|hausse|hausses} et {comp.decreases} {comp.decreases|baisse|baisses} de prix, d'un relevé à l'autre.");
  w.each("comp.move", 4, (k) => w.add("facts", `{q:${k}.name}, {d:${k}.to} : {${k}.from} puis {${k}.to} ({+:${k}.pct}).`));
  w.add("facts", "{comp.sold_out} {comp.sold_out|passage|passages} à complet.");
  w.add("hypotheses", "Seuls les mouvements d'au moins {comp.threshold} sont comptés.");
  if (w.since !== null) w.lowered.push("Les mouvements se mesurent entre deux relevés, pas depuis une date choisie.");
  return ["competitors", "changes", "recommendations"];
};
const channel_cost: Template = (w) => {
  w.headline("Le canal le plus coûteux connu est {q:channels.1.name} : {channels.1.cost} estimés ({channels.1.commission} de commission).", "Je ne peux pas classer les canaux par coût : leurs commissions ne sont pas saisies. Coût de distribution global : {channels.cost_pct} du revenu.", "Je ne peux pas classer les canaux par coût : leurs commissions ne sont pas saisies.");
  top(w, "channels", 6, "facts", (k) => `{q:${k}.name} : {${k}.share} du revenu hébergement, {${k}.revenue}.`);
  w.each("channels", 6, (k) => { if (w.has(`${k}.cost`)) w.add("calculations", `{q:${k}.name} : {${k}.cost} de commission estimée, au taux saisi de {${k}.commission}.`); });
  w.add("calculations", "Coût de distribution global : {channels.cost_pct} du revenu hébergement.");
  w.add("hypotheses", "Revenus des arrivées {d:channels.count}, séjour entier. Les frais hors commission, publicité ou personnel, ne sont pas comptés.");
  return ["position", "missing_data", "landing"];
};

const forecast: Template = (w) => {
  if (!w.facts.has("forecast.p50") && w.focus !== "revpar") { focused(w, "forecast"); if (w.head) w.add("forecasts", "Occupation prévue : {forecast.occupancy}."); }
  w.headline("Demande prévue : {forecast.p50}, entre {forecast.p10} et {forecast.p90}. Occupation prévue : {forecast.occupancy}.", "Occupation prévue : {forecast.occupancy}, pour {forecast.revenue} de revenu hébergement HT.", "Aucune prévision sur cette période : {forecast.nights}.");
  w.add("facts", "Déjà au carnet : {forecast.booked}.");
  w.add("calculations", "Écart prévu avec N-1 final : occupation {+:forecast.var_occupancy}, prix moyen {+:forecast.var_adr}, revenu {+:forecast.var_revenue}.");
  w.add("forecasts", "Chambres prévues : {forecast.rooms} sur {forecast.nights}, prix moyen {forecast.adr}.");
  if (!w.facts.has("forecast.p50")) { w.add("forecasts", "Nuit la plus forte : {d:forecast.high.1.occupancy}, {forecast.high.1.occupancy}."); w.add("forecasts", "Nuit la plus faible : {d:forecast.low.1.occupancy}, {forecast.low.1.occupancy}."); }
  compared(w, "forecast.compared", "forecast.period_nights");
  w.add("hypotheses", "{q:forecast.evidence}");
  return ["forecast_reliability", "landing", "weak_nights"];
};
const ranked = (side: "low" | "high"): Template => (w) => {
  w.headline(`Nuit la plus ${side === "low" ? "creuse" : "tendue"} : {d:forecast.${side}.1.occupancy}, {forecast.${side}.1.occupancy} d'occupation prévue.`);
  top(w, `forecast.${side}`, 5, "forecasts", (k) => `{d:${k}.occupancy} : {${k}.occupancy} prévu.`);
  top(w, `forecast.${side}`, 5, "facts", (k) => `{d:${k}.booked} : {${k}.booked} déjà au carnet.`);
  w.each(`forecast.${side}`, 5, (k) => { if (w.has(`${k}.gap_ly`)) w.add("calculations", `{d:${k}.gap_ly} : {+:${k}.gap_ly} face à N-1 final.`); });
  return side === "low" ? ["why_low", "recommendations", "events"] : ["restrictions", "recommendations", "overbooking"];
};
const forecast_reliability: Template = (w) => {
  const known = [...w.facts.keys()].filter((k) => k.endsWith(".wape") && w.has(k)).map((k) => k.slice(0, -5));
  if (known.length > 1) w.headline(`L'erreur moyenne est de {${known[0]}.wape} à l'approche de l'arrivée, et de {${known.at(-1)}.wape} au délai le plus lointain vérifié.`);
  if (known.length) w.headline(`L'erreur moyenne est de {${known[0]}.wape} au seul délai vérifié.`);
  w.headline("La fiabilité n'est pas mesurable : trop peu de nuits passées à rejouer.");
  for (const k of known) w.add("calculations", `${k.slice(9).replace("_", "-")} jours avant : {${k}.wape} d'erreur, biais {+:${k}.bias}, réalisé dans la fourchette {${k}.coverage} du temps, sur {${k}.nights}.`);
  w.add("facts", "Historique utilisé : {accuracy.history}.");
  w.add("hypotheses", "{q:accuracy.drift}");
  w.add("hypotheses", "{q:accuracy.evidence}");
  return ["forecast", "landing", "missing_data"];
};
const data: Template = (w) => {
  const m = w.value("freshness.missing");
  w.headline(m === 0 ? "{c:freshness.missing}Aucune donnée essentielle ne manque d'après les contrôles." : "{freshness.missing} {freshness.missing|donnée manque|données manquent} : voir la liste ci-dessous.");
  freshBody(w);
  return ["freshness", "forecast_reliability", "decide"];
};
const freshBody = (w: Writer) => {
  w.add("facts", "Dernier carnet importé : {freshness.reservations}."); w.add("facts", "Dernier relevé des concurrents : {freshness.compset}."); w.add("facts", "Historique réalisé : {freshness.history}, {d:freshness.history}.");
  if (w.value("freshness.failed")) w.add("facts", "{freshness.failed} {freshness.failed|import incomplet ou en échec|imports incomplets ou en échec} depuis 14 jours.");
  for (let i = 1; i <= 5; i++) w.quotes.has(`freshness.job.${i}`) && w.add("facts", `Import à vérifier : {q:freshness.job.${i}}`);
};
const freshness: Template = (w) => {
  w.headline(w.value("freshness.reservations_age") === 0 ? "Le carnet date de moins d'un jour : {freshness.reservations}." : "Le carnet date du {freshness.reservations}, il y a {freshness.reservations_age}.", "Aucun carnet importé.");
  freshBody(w);
  return ["missing_data", "forecast_reliability", "alerts"];
};
const group: Template = (w) => {
  const n = w.value("groups.open");
  w.headline(n === 0 ? "{c:groups.open}Aucun dossier de groupe en cours. Créez la demande dans Groupes & déplacement pour calculer son effet." : "Je ne tranche pas à votre place. {groups.open} {groups.open|dossier est en cours|dossiers sont en cours} ; la décision se prend dans Groupes & déplacement.");
  w.each("groups", 5, (k) => {
    w.add("facts", `{q:${k}.name}, {d:${k}.nights} : {${k}.nights} demandées au tarif de {${k}.rate}.`);
    w.add("forecasts", `{q:${k}.name} : tarif minimum {${k}.minimum}, {${k}.displaced} individuelles déplacées, gain net {${k}.net}, en cas prudent.`);
    const rate = w.value(`${k}.rate`), min = w.value(`${k}.minimum`);
    if (rate !== null && min !== null) w.add("recommendations", rate >= min ? `{q:${k}.name} : le tarif demandé couvre le minimum calculé.` : `{q:${k}.name} : le tarif demandé est sous le minimum calculé.`);
  });
  if (n) w.add("hypotheses", "Le cas prudent suppose une demande individuelle haute.");
  return ["forecast", "strong_nights", "events"];
};
const alerts: Template = (w) => {
  w.headline(w.value("alerts.count") === 0 ? "{c:alerts.count}Aucune alerte ouverte." : "{alerts.count} {alerts.count|alerte ouverte|alertes ouvertes}, dont {alerts.urgent} en priorité critique ou haute.", "Les alertes n'ont jamais été évaluées pour cet hôtel.");
  w.each("alerts", 5, (k) => { w.add("facts", `{q:${k}.title} (score {${k}.score})`); w.add("calculations", `{q:${k}.summary}`); w.add("recommendations", `{q:${k}.action}`); });
  w.add("facts", "Dernière évaluation : {alerts.evaluated}.");
  return ["decide", "changes", "missing_data"];
};
const restrictions: Template = (w) => {
  const a = w.value("restr.active");
  w.headline(a === 0 ? "{c:restr.active}Aucune restriction de séjour en vigueur sur cette période, pour {q:restr.scope}." : "{restr.active} avec au moins une restriction, pour {q:restr.scope}.");
  if (a) w.add("facts", "Séjour minimum : {restr.min_stay} ; fermées à l'arrivée : {restr.cta} ; fermées à la vente : {restr.stop}.");
  w.each("restr", 5, (k) => { if (w.has(`${k}.min`)) w.add("facts", `{d:${k}.min} : séjour minimum de {${k}.min}.`); });
  w.add("forecasts", "Nuits sous forte pression : {restr.pressure} sur {restr.nights}.");
  if (w.value("restr.stranded")) w.add("calculations", "Nuits rendues invendables par les restrictions : {restr.stranded}.");
  if (w.value("restr.suggestions") === 0) w.add("recommendations", "{c:restr.suggestions}Aucune restriction n'est proposée par les règles actuelles.");
  for (let i = 1; i <= 3; i++) w.quotes.has(`restr.reason.${i}`) && w.add("recommendations", `Proposition à valider : {q:restr.reason.${i}}`);
  return ["strong_nights", "overbooking", "events"];
};
const overbooking: Template = (w) => {
  w.headline(w.value("over.nights") === 0 ? "{c:over.nights}Non : aucune surréservation n'est conseillée sur cette période." : "Surréservation conseillée sur {over.nights}, à valider par une personne.", "Je ne peux pas conseiller de surréservation : le calcul est incomplet (voir les données manquantes).");
  w.add("facts", "Chambres libres : {over.left}.");
  w.add("calculations", "Pertes de dernier moment mesurées : {over.rate}, sur {over.judged} réservations.");
  w.each("over", 5, (k) => w.add("recommendations", `{d:${k}.rooms} : {${k}.rooms} au plus.`));
  w.add("hypotheses", "Plafond fixé dans les paramètres : {over.max} de la capacité.");
  return ["strong_nights", "restrictions", "forecast"];
};
const events: Template = (w) => {
  w.headline(w.value("events.count") === 0 ? "{c:events.count}Aucun événement validé sur cette période." : "{events.count} {events.count|événement validé|événements validés} sur cette période.");
  w.each("events", 11, (k) => w.add("facts", w.has(`${k}.score`) ? `{q:${k}.name}, {d:${k}.score} : impact estimé {${k}.score}.` : `{q:${k}.name}, {d:${k}.score}.`));
  if (w.value("events.count")) w.add("hypotheses", "L'impact est une note estimée, validée par une personne.");
  return ["strong_nights", "forecast", "competitors"];
};

export const TEMPLATES: Record<Intent, Template> = {
  position, why_low, decide, landing, budget_gap, revenue_effect, why_price, recommendations, changes, pickup, pace, compare_ly, competitors, competitor_changes, channel_cost, forecast, forecast_reliability,
  missing_data: data, freshness, group, alerts, restrictions, overbooking, events, weak_nights: ranked("low"), strong_nights: ranked("high"),
};
