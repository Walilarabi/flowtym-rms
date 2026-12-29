/**
 * Définitions affichées par le centre de commande. Source unique de l'écran et de
 * docs/KPI_DEFINITIONS.md (un test vérifie que chaque indicateur y figure).
 * Les formules sont celles de kpi.ts et de docs/KPI_DICTIONARY.md.
 */
export type Nature = "observed" | "computed" | "forecast" | "hypothesis";
export const NATURE_LABELS: Record<Nature, string> = { observed: "Observé", computed: "Reconstitué", forecast: "Prévision", hypothesis: "Hypothèse" };
export type KpiUnit = "pct" | "money" | "money2" | "rooms" | "days" | "nights";
/** Sens favorable d'une hausse ; null = ni bon ni mauvais en soi. */
export type KpiSpec = { label: string; unit: KpiUnit; higherIsBetter: boolean | null; definition: string; formula: string; source: string; unavailable: string };

export const KPIS = {
  occupancy: { label: "Occupation", unit: "pct", higherIsBetter: true, definition: "Part des chambres vendables déjà vendues sur la période : réalisé des nuits passées, carnet des nuits à venir.",
    formula: "Nuitées vendues / nuitées vendables × 100", source: "Historique importé (passé) et réservations du PMS (à venir)", unavailable: "Capacité ou carnet inconnus, nuit passée sans réalisé, carnet supérieur à la capacité, filtre par segment ou canal" },
  roomNights: { label: "Nuitées vendues", unit: "rooms", higherIsBetter: true, definition: "Chambres vendues, nuit par nuit. Une chambre réservée trois nuits compte trois nuitées. Options et annulations exclues.",
    formula: "Somme des chambres vendues de chaque nuit", source: "Historique importé et réservations du PMS", unavailable: "Aucune source PMS complète, ou une nuit passée sans réalisé" },
  remaining: { label: "Chambres restantes", unit: "rooms", higherIsBetter: null, definition: "Nuitées encore vendables sur les nuits à venir, ce soir compris. Les chambres invendues des nuits passées n'y sont pas.",
    formula: "Somme de max(0, chambres vendables − chambres au carnet)", source: "Parc de l'hôtel moins chambres hors service, réservations du PMS", unavailable: "Aucune nuit à venir, capacité ou carnet inconnus, filtre par segment ou canal" },
  adr: { label: "Prix moyen (ADR)", unit: "money2", higherIsBetter: true, definition: "Chiffre d'affaires hébergement hors taxes par nuitée vendue.",
    formula: "CA hébergement net / nuitées vendues", source: "Historique importé et réservations du PMS", unavailable: "Montant non exploitable (base fiscale ou devise) sur une réservation de la période" },
  revpar: { label: "RevPAR", unit: "money2", higherIsBetter: true, definition: "Chiffre d'affaires hébergement par chambre vendable. Réunit le remplissage et le prix.",
    formula: "CA hébergement net / nuitées vendables", source: "Historique importé et réservations du PMS", unavailable: "Mêmes conditions que l'occupation et l'ADR" },
  roomRevenue: { label: "CA hébergement", unit: "money", higherIsBetter: true, definition: "Chiffre d'affaires des chambres, hors taxes, hors petit-déjeuner et prestations.",
    formula: "Somme du CA de chaque nuit ; un séjour est réparti également entre ses nuits", source: "Historique importé et réservations du PMS", unavailable: "Mêmes conditions que l'ADR" },
  pickup1: { label: "Remontée 1 jour", unit: "rooms", higherIsBetter: true, definition: "Nuitées nettes gagnées depuis hier sur les nuits à venir, annulations déduites.",
    formula: "Carnet actuel − carnet d'il y a 1 jour", source: "Deux exports PMS datés", unavailable: "Aucun export PMS observé à cette date (48 h de tolérance)" },
  pickup7: { label: "Remontée 7 jours", unit: "rooms", higherIsBetter: true, definition: "Nuitées nettes gagnées en 7 jours sur les nuits à venir, annulations déduites.",
    formula: "Carnet actuel − carnet d'il y a 7 jours", source: "Deux exports PMS datés", unavailable: "Aucun export PMS observé à cette date (48 h de tolérance)" },
  pickup30: { label: "Remontée 30 jours", unit: "rooms", higherIsBetter: true, definition: "Nuitées nettes gagnées en 30 jours sur les nuits à venir, annulations déduites.",
    formula: "Carnet actuel − carnet d'il y a 30 jours", source: "Deux exports PMS datés", unavailable: "Aucun export PMS observé à cette date (48 h de tolérance)" },
  pace: { label: "Avance sur N-1", unit: "rooms", higherIsBetter: true, definition: "Écart entre votre carnet et celui d'il y a 364 jours, au même délai avant l'arrivée. Nuits passées comparées au réalisé.",
    formula: "Nuitées au carnet − nuitées N-1 au même délai, sur les nuits connues des deux côtés", source: "Réservations du PMS et carnets historiques importés", unavailable: "Aucun carnet historique au même délai pour ces nuits" },
  distributionCost: { label: "Coût de distribution", unit: "money", higherIsBetter: false, definition: "Commissions et frais des canaux de vente rapportés au CA hébergement.",
    formula: "Coût importé des nuits passées + CA réservé × taux de commission", source: "Historique importé, commissions par canal, sinon taux général de l'hôtel", unavailable: "Ni coût importé, ni commissions complètes, ni taux général ; filtre actif sans commission du canal" },
  netRevpar: { label: "RevPAR net", unit: "money2", higherIsBetter: true, definition: "RevPAR après coût de distribution : ce que la chambre vendable rapporte réellement.",
    formula: "(CA hébergement net − coût de distribution) / nuitées vendables", source: "Position de la période et coût de distribution", unavailable: "RevPAR ou coût de distribution inconnus" },
  trevpar: { label: "TRevPAR", unit: "money2", higherIsBetter: true, definition: "Chiffre d'affaires total de l'hôtel, annexes comprises, par chambre vendable.",
    formula: "CA total net / nuitées vendables", source: "Historique importé", unavailable: "Le CA annexe n'est connu que pour les nuits réalisées : indisponible dès qu'une nuit à venir est dans la période, ou sous filtre" },
  goppar: { label: "GOPPAR", unit: "money2", higherIsBetter: true, definition: "Résultat brut d'exploitation par chambre vendable.",
    formula: "(CA total − coûts d'exploitation) / nuitées vendables", source: "Aucune : FLOWTYM n'importe pas les coûts d'exploitation", unavailable: "Toujours, tant que les coûts d'exploitation ne sont pas importés" },
  directShare: { label: "Part du direct", unit: "pct", higherIsBetter: true, definition: "Part des nuitées vendues sans intermédiaire, d'après le nom du canal dans l'export.",
    formula: "Nuitées des canaux directs / nuitées dont le canal est connu × 100", source: "Réservations du PMS", unavailable: "Plus de 5 % des nuitées sans canal, ou filtre par canal actif" },
  leadTime: { label: "Délai de réservation", unit: "days", higherIsBetter: null, definition: "Nombre moyen de jours entre la réservation et l'arrivée, pour les séjours de la période.",
    formula: "Somme (délai × nuitées) / nuitées", source: "Réservations du PMS", unavailable: "Une réservation active sans date de réservation" },
  los: { label: "Durée de séjour", unit: "nights", higherIsBetter: null, definition: "Nombre moyen de nuits par séjour touchant la période. Le séjour entier est compté.",
    formula: "Nuitées des séjours / nombre de séjours", source: "Réservations du PMS", unavailable: "Aucun séjour sur la période" },
  cancellation: { label: "Taux d'annulation", unit: "pct", higherIsBetter: false, definition: "Part des nuitées réservées pour la période qui ont été annulées à ce jour.",
    formula: "Nuitées annulées / nuitées réservées avant annulation × 100", source: "Réservations du PMS", unavailable: "Aucune réservation sur la période" },
  noShow: { label: "Taux de no-show", unit: "pct", higherIsBetter: false, definition: "Part des nuitées attendues et non présentées sur les 90 dernières nuits, quel que soit l'horizon choisi.",
    formula: "Nuitées no-show / (nuitées séjournées + no-show) × 100", source: "Réservations du PMS", unavailable: "L'export PMS ne contient aucun statut no-show" },
  monthLanding: { label: "Atterrissage du mois", unit: "money", higherIsBetter: true, definition: "CA hébergement attendu à la fin du mois en cours. Même calcul que l'écran Budget & atterrissage.",
    formula: "Réalisé des nuits passées + prévision centrale (P50) des nuits à venir", source: "Historique importé, réservations du PMS et prévision FLOWTYM", unavailable: "Une nuit passée sans réalisé, ou une nuit à venir sans prévision" },
  budgetVariance: { label: "Écart au budget", unit: "money", higherIsBetter: true, definition: "Atterrissage du mois moins le budget du mois.",
    formula: "CA d'atterrissage − CA budgété", source: "Budget approuvé, sinon objectifs importés", unavailable: "Aucun budget pour le mois, ou atterrissage incomplet" },
  lastYearVariance: { label: "Écart à N-1", unit: "money", higherIsBetter: true, definition: "Atterrissage du mois moins le réalisé du même mois de l'année précédente.",
    formula: "CA d'atterrissage − CA réalisé du même mois N-1", source: "Historique importé", unavailable: "Mois N-1 incomplet, ou atterrissage incomplet" },
} as const satisfies Record<string, KpiSpec>;
export type KpiKey = keyof typeof KPIS;
/** Valeur d'un indicateur. `value` null exige `reason`. */
export type KpiValue = { value: number | null; nature: Nature; asOf: string | null; reason: string | null; note?: string | null };
export const kpi = (value: number | null, nature: Nature, asOf: string | null, reason: string | null, note: string | null = null): KpiValue =>
  ({ value, nature, asOf, reason: value === null ? reason ?? "Donnée absente" : null, note });
