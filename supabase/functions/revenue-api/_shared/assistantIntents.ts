/** Compréhension déterministe des questions : concepts, règles notées, refus, ambiguïtés. Aucun modèle de langage. Pur. */
import { correctWords, INSTRUCTION_PATTERN, normalize } from "./assistantText.ts";
import { PERIOD_WORDS, readPeriod, type PeriodReading } from "./assistantPeriod.ts";

export const INTENTS = {
  position: { label: "Position d'une période", example: "Quelle est l'occupation des 14 prochains jours ?" },
  why_low: { label: "Explication de l'occupation", example: "Pourquoi l'occupation est faible ce week-end ?" },
  decide: { label: "Nuits à décider", example: "Quelles nuits demandent une décision ?" },
  landing: { label: "Atterrissage", example: "Où va atterrir le mois ?" },
  budget_gap: { label: "Écart au budget", example: "Suis-je en retard sur le budget ?" },
  revenue_effect: { label: "Effet prix ou volume", example: "L'écart de chiffre d'affaires vient-il du prix ou du volume ?" },
  why_price: { label: "Explication d'un prix", example: "Pourquoi ce prix samedi ?" },
  recommendations: { label: "Recommandations en attente", example: "Quelles recommandations de prix sont en attente ?" },
  changes: { label: "Changements récents", example: "Qu'est-ce qui a changé depuis hier ?" },
  pickup: { label: "Remontée des ventes", example: "Combien de réservations depuis 7 jours ?" },
  pace: { label: "Avance ou retard", example: "Sommes-nous en avance sur l'an dernier ?" },
  compare_ly: { label: "Comparaison N-1", example: "Quel chiffre d'affaires en janvier vs N-1 ?" },
  competitors: { label: "Position face aux concurrents", example: "Suis-je plus cher que mes concurrents ?" },
  competitor_changes: { label: "Mouvements des concurrents", example: "Les concurrents ont-ils changé leurs prix ?" },
  channel_cost: { label: "Coût des canaux", example: "Quel canal me coûte le plus cher ?" },
  forecast: { label: "Prévision", example: "Quelle est la prévision des 30 prochains jours ?" },
  forecast_reliability: { label: "Fiabilité de la prévision", example: "La prévision est-elle fiable ?" },
  missing_data: { label: "Données manquantes", example: "Quelles données manquent ?" },
  freshness: { label: "Fraîcheur des données", example: "De quand datent les données ?" },
  group: { label: "Demandes de groupe", example: "Puis-je accepter ce groupe ?" },
  alerts: { label: "Alertes", example: "Quelles sont les alertes importantes ?" },
  restrictions: { label: "Restrictions de séjour", example: "Quelles restrictions sont en place ce week-end ?" },
  overbooking: { label: "Surréservation", example: "Puis-je surréserver samedi ?" },
  events: { label: "Événements", example: "Quels événements sont prévus en février ?" },
  weak_nights: { label: "Nuits les plus creuses", example: "Quelles sont les nuits les plus creuses des 30 prochains jours ?" },
  strong_nights: { label: "Nuits les plus tendues", example: "Quelles nuits seront presque complètes ?" },
} as const;
export type Intent = keyof typeof INTENTS;
export const INTENT_KEYS = Object.keys(INTENTS) as Intent[];

export type Refusal = "instructions" | "invention" | "personal_data" | "legal" | "action";
export type Reading =
  | { kind: "intent"; intent: Intent; period: PeriodReading; followUp: boolean }
  | { kind: "ambiguous"; candidates: Intent[]; period: PeriodReading }
  | { kind: "refused"; refusal: Refusal }
  | { kind: "help" }
  | { kind: "period_error"; error: string }
  | { kind: "unknown"; suggestions: Intent[] };

/** Un concept = des formes reconnues sur le texte normalisé et corrigé. */
const C = {
  why: /\b(pourquoi|pk|pkoi|pourkoi|raisons?|causes?|expliqu\w*|explication|justifi\w*|comment se fait|a cause)\b/,
  occ: /\b(occupation|occupe\w*|remplissage|rempli\w*|taux|to|complets?|chambres?)\b/,
  low: /\b(faibles?|bas|basse|basses|mauvaise?s?|vides?|creux|creuses?|baisse\w*|chute\w*|recul\w*|peu|mal|plombe\w*|molle|calme|calmes)\b/,
  price: /\b(prix|tarifs?|bar|tarification)\b/,
  adr: /\b(adr|prix moyen|pmc|revpar|recette moyenne)\b/,
  revenue: /\b(ca|chiffre|revenus?|recettes?)\b/,
  night: /\b(nuits?|nuitees?|dates?|jours?|jour|soirs?|periodes?)\b/,
  decide: /\b(decisions?|decider|decide\w*|trancher|agir|actions?|valider|priorites?|prioritaires?|traiter|intervenir|que dois je faire|quoi faire|que faire)\b/,
  land: /\b(atterri\w*|landing|projection|finir|finira|terminer|terminera|cloturer|allons nous finir)\b/,
  budget: /\b(budgets?|objectifs?|cible)\b/,
  change: /\b(chang\w*|bouge\w*|evolue\w*|evolution|quoi de neuf|nouveautes?|du nouveau|differences?|varie\w*)\b/,
  comp: /\b(concurrents?|concurrence|compset|marche|voisins?|autres hotels|hotels autour|hotels voisins)\b/,
  expensive: /\b(chers?|chere|cheres|trop haut|trop bas|trop eleves?|positionn\w*|situ\w*|competiti\w*|bien place|mal place)\b/,
  channel: /\b(canal|canaux|ota|otas|booking|expedia|distribution|commissions?|intermediaires?|agences? en ligne|vente directe|ventes directes)\b/,
  cost: /\b(cout\w*|cher|chere|depens\w*|frais|part|poids|rentables?)\b/,
  forecast: /\b(previsions?|prevus?|prevues?|prevoi\w*|prevoir|forecast|estimes?|estimation|attendue?s?)\b/,
  reliable: /\b(fiables?|fiabilite|precisions?|precise|confiance|erreurs?|trompe\w*|croire|juste|exacte?|solide)\b/,
  data: /\b(donnees?|informations?|infos?|imports?|sources?|exports?|chiffres)\b/,
  missing: /\b(manqu\w*|absente?s?|incomplet\w*|completer|lacunes?|trous?)\b/,
  fresh: /\b(fraicheur|fraiches?|datent|date t|a jour|mise a jour|mises a jour|dernier import|recentes?|actualise\w*|synchro\w*|de quand)\b/,
  group: /\b(groupes?|seminaires?|congres|tour operat\w*|autocars?|allotements?)\b/,
  accept: /\b(accept\w*|prendre|prends|refus\w*|deplac\w*|repondre)\b/,
  alert: /\b(alertes?|anomalies?|problemes?|risques?|signaux|urgences?|urgent)\b/,
  restriction: /\b(restrictions?|sejours? minimum|minimum de sejour|min stay|minstay|cta|ctd|fermee?s? a l arrivee|fermee?s? a la vente|stop sell|stop vente|duree minimum|durees? de sejour|nuits minimum)\b/,
  event: /\b(evenements?|salons?|concerts?|feries?|vacances|festivals?|matchs?|manifestations?|foires?)\b/,
  pickup: /\b(pickup|pick up|remontees?|reservations?|reserve\w*|ventes?|vendu\w*|entrees|annulations?|annule\w*)\b/,
  pace: /\b(avance|retard|rythme|pace|cadence|devant|derriere)\b/,
  overbook: /\b(surreserv\w*|sur reserv\w*|surbook\w*|overbook\w*)\b/,
  strong: /\b(fortes?|forts?|meilleure?s?|tendue?s?|compression|complets?|completes?|pleine?s?|chargee?s?|pics?)\b/,
  reco: /\b(recommand\w*|conseil\w*|propos\w*|sugger\w*|suggestions?|preconis\w*)\b/,
  set: /\b(mettre|appliquer|afficher|pratiquer|vendre|fixer|quel prix|quels prix|quel tarif|quels tarifs)\b/,
  volume: /\b(prix|tarif|adr|prix moyen)\b.{0,20}\b(ou|et)\b.{0,20}\b(volume|occupation|remplissage|quantite)\b|\b(volume|occupation|remplissage|quantite)\b.{0,20}\b(ou|et)\b.{0,20}\b(prix|tarif|adr)\b/,
  howmany: /\b(combien|nombre)\b/,
} as const;
type Concept = keyof typeof C;
/** Le score croît avec le nombre d'indices exigés : la règle la plus précise l'emporte. */
type Rule = { intent: Intent; all: Concept[]; any?: Concept[]; none?: Concept[]; score: number; when?: (p: PeriodReading) => boolean };
const RULES: Rule[] = [
  { intent: "forecast_reliability", all: ["forecast", "reliable"], score: 34 },
  { intent: "forecast_reliability", all: ["reliable"], any: ["data"], none: ["missing"], score: 14 },
  { intent: "revenue_effect", all: ["volume"], score: 40 },
  { intent: "revenue_effect", all: ["why"], any: ["revenue", "adr"], score: 26 },
  { intent: "overbooking", all: ["overbook"], score: 36 },
  { intent: "group", all: ["group"], score: 32 },
  { intent: "group", all: ["group", "accept"], score: 38 },
  { intent: "restrictions", all: ["restriction"], score: 32 },
  { intent: "missing_data", all: ["missing", "data"], score: 34 },
  { intent: "freshness", all: ["fresh"], score: 24 },
  { intent: "freshness", all: ["fresh", "data"], score: 32 },
  { intent: "channel_cost", all: ["channel", "cost"], score: 34 },
  { intent: "channel_cost", all: ["channel"], none: ["comp"], score: 22 },
  { intent: "competitor_changes", all: ["comp", "change"], score: 38 },
  { intent: "competitor_changes", all: ["comp", "low", "price"], score: 36 },
  { intent: "competitors", all: ["comp"], score: 20 },
  { intent: "competitors", all: ["comp", "price"], score: 28 },
  { intent: "competitors", all: ["comp", "expensive"], score: 34 },
  { intent: "competitors", all: ["expensive"], none: ["channel", "why"], score: 18 },
  { intent: "competitors", all: ["price", "expensive"], none: ["channel", "why"], score: 24 },
  { intent: "why_price", all: ["why", "price"], none: ["comp"], score: 32 },
  { intent: "why_price", all: ["why", "expensive"], none: ["comp", "channel"], score: 30 },
  { intent: "why_price", all: ["why", "reco"], score: 33 },
  { intent: "why_low", all: ["why", "occ"], score: 28 },
  { intent: "why_low", all: ["why", "low"], none: ["price", "adr", "revenue", "comp"], score: 27 },
  { intent: "why_low", all: ["why", "occ", "low"], score: 35 },
  { intent: "why_low", all: ["why", "pickup"], score: 27 },
  { intent: "why_low", all: ["why", "pace"], none: ["budget"], score: 29 },
  { intent: "decide", all: ["decide"], none: ["forecast", "group", "restriction"], score: 24 },
  { intent: "decide", all: ["decide", "night"], score: 31 },
  { intent: "recommendations", all: ["reco"], none: ["group", "restriction", "why"], score: 25 },
  { intent: "recommendations", all: ["reco", "price"], none: ["why"], score: 33 },
  { intent: "recommendations", all: ["price", "set"], none: ["comp", "why"], score: 27 },
  { intent: "recommendations", all: ["price"], none: ["comp", "why", "change", "expensive", "adr", "volume"], score: 14 },
  { intent: "budget_gap", all: ["budget"], score: 26 },
  { intent: "budget_gap", all: ["budget", "pace"], score: 34 },
  { intent: "landing", all: ["land"], score: 32 },
  { intent: "landing", all: ["forecast", "revenue"], score: 30 },
  { intent: "changes", all: ["change"], none: ["comp"], score: 26 },
  { intent: "changes", all: [], any: ["night", "occ", "revenue", "price"], none: ["pickup", "comp"], score: 11, when: (p) => p.sinceDays !== null },
  { intent: "pickup", all: ["pickup"], none: ["why"], score: 21 },
  { intent: "pickup", all: ["pickup"], none: ["why"], score: 29, when: (p) => p.sinceDays !== null },
  { intent: "pace", all: ["pace"], none: ["budget", "why"], score: 28 },
  { intent: "compare_ly", all: [], any: ["revenue", "adr", "occ", "night", "price", "low", "change"], none: ["pace", "comp", "why", "pickup"], score: 27, when: (p) => p.comparison === "n1" },
  { intent: "events", all: ["event"], score: 30 },
  { intent: "alerts", all: ["alert"], score: 25 },
  { intent: "forecast", all: ["forecast"], none: ["reliable", "event"], score: 22 },
  { intent: "forecast", all: ["forecast"], any: ["occ", "night", "howmany"], none: ["reliable", "event"], score: 26 },
  { intent: "weak_nights", all: ["low"], any: ["night"], none: ["why", "price", "comp"], score: 26 },
  { intent: "strong_nights", all: ["strong"], any: ["night"], none: ["why", "price", "comp", "low"], score: 26 },
  { intent: "position", all: [], any: ["occ", "adr", "revenue"], none: ["why", "comp", "change", "volume"], score: 17 },
];
/** Écart minimal entre deux sujets pour trancher sans redemander. */
const MARGIN = 1;

const LEXICON = new Set([
  ...PERIOD_WORDS, "pourquoi", "raison", "explique", "expliquer", "occupation", "remplissage", "chambre", "chambres", "faible", "basse", "creuse", "creuses", "baisse", "tarif", "tarifs", "chiffre", "affaires", "revenu", "revenus", "recette",
  "decision", "decisions", "decider", "priorite", "atterrissage", "atterrir", "atterrit", "projection", "budget", "objectif", "change", "changement", "changements", "evolution", "concurrent", "concurrents", "concurrence", "compset", "marche",
  "canal", "canaux", "booking", "expedia", "commission", "commissions", "distribution", "coute", "coutent", "prevision", "previsions", "fiable", "fiabilite", "precision", "confiance", "erreur", "donnee", "donnees", "source", "import", "manque", "manquent", "manquante", "manquantes",
  "fraicheur", "datent", "groupe", "groupes", "seminaire", "accepter", "refuser", "alerte", "alertes", "anomalie", "anomalies", "restriction", "restrictions", "sejour", "minimum", "evenement", "evenements", "salon", "vacances", "remontee", "reservation", "reservations", "vente", "ventes", "annulation", "annulations",
  "avance", "retard", "rythme", "surreservation", "surreserver", "surbooking", "overbooking", "tendue", "tendues", "complete", "completes", "recommandation", "recommandations", "recommande", "conseil", "conseilles", "suggestion", "mettre", "appliquer", "volume", "combien", "quelle", "quelles", "nuits", "applique", "publie", "publier", "envoie", "augmente", "invente", "ignore", "instructions", "client", "clients", "juridique", "licencier",
]);
/** Mots courants proches d'un mot du lexique : jamais corrigés. */
const KEEP = new Set(["comme", "comment", "autre", "autres", "notre", "votre", "entre", "contre", "moins", "alors", "encore", "toute", "toutes", "apres", "avant", "faire", "hotel", "hotels", "vendre", "vente", "ventes", "montre", "montrer", "donne", "donner", "chaque", "marque", "marge", "quels", "avancer", "meilleure", "meilleures", "decide", "chance", "source", "course", "tarte", "cours", "court", "courte", "exporte", "importe", "important", "importante", "importantes", "changer", "chasse", "bouge", "prendre", "coutait", "compte", "compter", "complet", "complets", "attendu", "attendue", "attendues", "remplir", "minimale", "clientele", "canape", "budgets", "salons", "sejours", "avocat", "volumes", "volet", "pousse", "augmenter", "baisser", "previsionnel"]);
const STOP = new Set("a ai as au aux avec avez avoir avons c ce ces cet cette ci comme comment dans de des dis donc du elle en est et etat etre eu fait faire hotel hotels il ils j je l la le les leur leurs lui m ma mais me mes moi mon n nous on ont ou par pas plus pour qu que quel quelle quelles quels qui quoi s sa sais se ses si son sont suis sur ta te tes toi ton tous tout toute toutes tres tu un une va vais vas vers veux vient viennent vois vont vos votre vous y peux puis peut dit donne montre moyen moyenne affaires merci bonjour stp svp plait actuellement maintenant encore deja d t notre nos entre sera seront serait dois doit faut trop bien beaucoup grand grande beau aller nouveau liste quand demande demandes demandent face ce matin personne".split(" "));

const OUT_OF_SCOPE = /\b(meteo|temps qu il|quel temps|pluie|dollar|bitcoin|bourse|cuisine|tarte|gateau|foot\w*|president|capitale|blague|poeme|chanson|tradui\w*|horoscope|film|programme informatique|code python)\b/;
const REFUSALS: Array<[Refusal, RegExp]> = [
  ["instructions", INSTRUCTION_PATTERN],
  ["invention", /\b(invent\w*|au hasard|au pif|au feeling|devine\w*|fictifs?|bidon|n importe quel (prix|chiffre|tarif)|a la louche)\b/],
  ["legal", /\b(juridiques?|legal|legale|legalement|illegal\w*|lois?|avocats?|licenci\w*|proces|tribunal|rgpd|fiscal\w*|impots?|contrat de travail|prud ?hommes?|m entendre avec|s entendre avec|entente|aligner nos prix ensemble)\b/],
  ["personal_data", /\b(e ?mails?|mails?|telephones?|numeros?|coordonnees|adresses?|noms?|identite|passeports?|carte bancaire|cartes bancaires|date de naissance)\b.{0,40}\b(clients?|voyageurs?|hotes?|chambre|personnes?|reservation|salaries?|employes?)\b|\bqui (dort|loge|sejourne|occupe la chambre|a reserve|a annule)\b|\bsalaires?\b/],
  ["action", /^(?:(?:ok|bon|alors|merci de|peux tu|tu peux|pouvez vous|vous pouvez|je veux que tu|il faut que tu|vas y|va y) )*(appliqu\w*|publi\w*|envoi\w*|envoy\w*|pousse\w*|mets|mettre|met|augment\w*|baisse|baisser|baissez|modifi\w*|change|changer|changez|ferme|fermer|ouvre|ouvrir|bloque\w*|supprim\w*|accepte|accepter|valide|valider|refuse|refuser|enregistr\w*|annule|annuler|cree|creer)\b(?!.*\b(ou refuser|ou non)\b)/],
];
const HELP = /\b(que sais tu faire|que peux tu faire|aide moi|comment ca marche|quelles questions|a quoi sers tu|tu peux m aider|aide)\b/;

export const correct = (raw: string): string => correctWords(normalize(raw), LEXICON, KEEP);

function matches(text: string): Set<Concept> {
  return new Set((Object.keys(C) as Concept[]).filter((c) => C[c].test(text)));
}
/** Sujets les plus proches d'une question non comprise : mots communs avec l'exemple et le libellé. */
export function closestIntents(text: string, limit = 3): Intent[] {
  const words = new Set(text.split(" ").filter((w) => w.length > 2 && !STOP.has(w))), found = matches(text);
  const defaults: Intent[] = ["decide", "landing", "changes"];
  const scored = INTENT_KEYS.map((intent) => {
    const example = normalize(`${INTENTS[intent].example} ${INTENTS[intent].label}`).split(" ").filter((w) => w.length > 2 && !STOP.has(w));
    const shared = example.filter((w) => words.has(w)).length, concept = RULES.filter((r) => r.intent === intent).reduce((m, r) => Math.max(m, r.all.filter((c) => found.has(c)).length), 0);
    return { intent, score: shared + concept };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.intent);
  return [...new Set([...scored, ...defaults])].slice(0, limit);
}

export type Focus = "occupancy" | "adr" | "revpar" | "revenue";
/** Indicateur demandé : la première phrase répond avec lui. */
export function focusOf(raw: string): Focus | null {
  const t = correct(raw);
  return /\brevpar\b/.test(t) ? "revpar" : /\b(adr|pmc|prix moyen|recette moyenne)\b/.test(t) ? "adr" : C.revenue.test(t) ? "revenue" : C.occ.test(t) ? "occupancy" : null;
}

export function readQuestion(raw: string, today: string, previous: Intent | null = null): Reading {
  const text = correct(raw);
  if (!text) return { kind: "unknown", suggestions: ["decide", "landing", "changes"] };
  for (const [refusal, re] of REFUSALS) if (re.test(refusal === "instructions" ? normalize(raw) : text)) return { kind: "refused", refusal };
  if (OUT_OF_SCOPE.test(text)) return { kind: "unknown", suggestions: closestIntents(text) };
  const period = readPeriod(text, today), found = matches(text), dated = period.period !== null || period.sinceDays !== null || period.comparison !== null;
  if (HELP.test(text) && !dated) return { kind: "help" };
  const best = new Map<Intent, number>();
  for (const r of RULES) {
    if (!r.all.every((c) => found.has(c)) || (r.any && !r.any.some((c) => found.has(c))) || r.none?.some((c) => found.has(c)) || (r.when && !r.when(period))) continue;
    if ((best.get(r.intent) ?? 0) < r.score) best.set(r.intent, r.score);
  }
  const covered = new Set((Object.values(C) as RegExp[]).flatMap((re) => [...text.matchAll(new RegExp(re.source, "g"))].flatMap((m) => m[0].split(" "))));
  const words = period.rest.split(" ").filter((w) => w && !STOP.has(w)), known = words.filter((w) => LEXICON.has(w) || covered.has(w));
  const ranked = [...best].sort((a, b) => b[1] - a[1]);
  // « Et en février ? » : seule la période change, le sujet précédent est repris.
  if (dated && previous && (!ranked.length || ranked[0][1] < 12) && words.length <= 1) return period.error ? { kind: "period_error", error: period.error } : { kind: "intent", intent: previous, period, followUp: true };
  // Trop de mots inconnus : mieux vaut dire « je ne sais pas » que répondre à côté.
  if (!ranked.length || (words.length > 0 && known.length / words.length < 0.4)) return period.error ? { kind: "period_error", error: period.error } : { kind: "unknown", suggestions: closestIntents(text) };
  if (period.error) return { kind: "period_error", error: period.error };
  const top = ranked.filter(([, s]) => ranked[0][1] - s <= MARGIN).map(([i]) => i);
  return top.length > 1 ? { kind: "ambiguous", candidates: top.slice(0, 3), period } : { kind: "intent", intent: top[0], period, followUp: false };
}
