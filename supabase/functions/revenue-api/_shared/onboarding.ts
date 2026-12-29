/** Démarrage d'un hôtel : l'état de chaque étape se déduit des données présentes, jamais d'une case cochée. */
export type OnboardingStepId = "identity" | "capacity" | "room_types" | "rate_plans" | "bounds" | "compset" | "sources" | "first_import";
export type StepStatus = "done" | "attention" | "todo" | "not_applicable";
export type OnboardingStep = { id: OnboardingStepId; label: string; required: boolean; status: StepStatus; detail: string };

export type OnboardingFacts = {
  hotel: {
    id: string; organizationId: string; name: string; city: string | null; country: string | null; address: string | null; groupName: string | null;
    stars: number | null; segment: string | null; timezone: string | null; currency: string | null; roomCount: number | null;
    rateFloor: number | null; rateCeiling: number | null; maxRateChangePct: number | null; updatedAt: string;
  };
  parameters: { floor: number | null; ceiling: number | null; maxChangePct: number | null } | null;
  roomTypes: Array<{ code: string; name: string; capacity: number | null; roomsCount: number | null }>;
  ratePlans: Array<{ code: string; name: string; refundable: boolean | null; mealPlan: string | null }>;
  competitors: Array<{ name: string; stars: number | null }>;
  connections: Array<{ provider: string; name: string; status: string; lastSuccessAt: string | null }>;
  imports: { jobs: number; historical: number; lastAt: string | null; reservations: number; historyDays: number };
  progress: { currentStep: OnboardingStepId; notApplicable: Record<string, string>; declaredSources: Array<{ kind: string; name: string; mode: string }>; version: number; updatedAt: string } | null;
  canManage: boolean;
  asOf: string;
};

export type OnboardingChecklist = {
  steps: OnboardingStep[];
  doneCount: number;
  totalCount: number;
  /** Toutes les étapes obligatoires sont faites : le moteur a de quoi calculer. */
  ready: boolean;
  nextStep: OnboardingStepId | null;
};

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

export function buildOnboardingChecklist(f: OnboardingFacts): OnboardingChecklist {
  const h = f.hotel;
  const skipped = f.progress?.notApplicable ?? {};
  const steps: OnboardingStep[] = [];
  const add = (id: OnboardingStepId, label: string, required: boolean, status: StepStatus, detail: string) => {
    if (!required && status !== "done" && skipped[id]) steps.push({ id, label, required, status: "not_applicable", detail: `Écartée : ${skipped[id]}` });
    else steps.push({ id, label, required, status, detail });
  };

  const missing = [[h.name, "nom"], [h.city, "ville"], [h.country, "pays"], [h.timezone, "fuseau horaire"], [h.currency, "devise"]]
    .filter(([v]) => !v).map(([, label]) => label);
  add("identity", "Identité, fuseau et devise", true, missing.length ? "todo" : h.address ? "done" : "attention",
    missing.length ? `À renseigner : ${missing.join(", ")}` : h.address ? `${h.timezone}, ${h.currency}` : `${h.timezone}, ${h.currency}. Adresse manquante : la veille événementielle ne pourra pas situer l'hôtel.`);

  add("capacity", "Capacité", true, h.roomCount ? "done" : "todo", h.roomCount ? plural(h.roomCount, "chambre", "chambres") : "Nombre de chambres inconnu : aucun taux d'occupation ne peut être calculé.");

  const counted = f.roomTypes.filter((r) => r.roomsCount !== null);
  const sum = counted.reduce((s, r) => s + (r.roomsCount ?? 0), 0);
  const allCounted = counted.length === f.roomTypes.length;
  const mismatch = allCounted && h.roomCount !== null && sum !== h.roomCount;
  add("room_types", "Typologies de chambres", true, !f.roomTypes.length ? "todo" : !allCounted || mismatch ? "attention" : "done",
    !f.roomTypes.length ? "Aucune typologie." : mismatch ? `${plural(f.roomTypes.length, "typologie", "typologies")} pour ${sum} chambres, alors que l'hôtel en déclare ${h.roomCount}.`
      : !allCounted ? `${plural(f.roomTypes.length, "typologie", "typologies")}, dont ${f.roomTypes.length - counted.length} sans nombre de chambres.` : plural(f.roomTypes.length, "typologie", "typologies"));

  add("rate_plans", "Plans tarifaires", true, f.ratePlans.length ? "done" : "todo", f.ratePlans.length ? plural(f.ratePlans.length, "plan actif", "plans actifs") : "Aucun plan : créez au moins le meilleur tarif flexible.");

  const floor = f.parameters?.floor ?? h.rateFloor, ceiling = f.parameters?.ceiling ?? h.rateCeiling;
  add("bounds", "Tarif plancher et plafond", true, floor !== null && ceiling !== null ? "done" : "todo",
    floor !== null && ceiling !== null ? `De ${floor} à ${ceiling} ${h.currency ?? ""}`.trim() : "Sans bornes, aucune recommandation ne peut être encadrée.");

  add("compset", "Concurrents suivis", false, f.competitors.length >= 3 ? "done" : f.competitors.length ? "attention" : "todo",
    f.competitors.length >= 3 ? plural(f.competitors.length, "concurrent", "concurrents") : f.competitors.length ? `${plural(f.competitors.length, "concurrent", "concurrents")} : une médiane de marché demande au moins 3 hôtels.` : "Aucun concurrent.");

  const live = f.connections.filter((c) => c.status === "connected");
  const declared = f.progress?.declaredSources ?? [];
  add("sources", "Sources de données", false, live.length ? "done" : declared.length ? "done" : "todo",
    live.length ? `Connecté : ${live.map((c) => c.name).join(", ")}` : declared.length ? `Déclaré : ${declared.map((d) => d.name).join(", ")}. Aucune connexion automatique active.` : "Indiquez d'où viendront réservations et tarifs.");

  const imports = f.imports.jobs + f.imports.historical;
  const usable = f.imports.reservations > 0 || f.imports.historyDays > 0;
  add("first_import", "Premier import", false, usable ? "done" : imports ? "attention" : "todo",
    usable ? [f.imports.reservations ? `${f.imports.reservations >= 1000 ? "au moins 1 000" : f.imports.reservations} mouvements de réservation` : null,
      f.imports.historyDays ? `${f.imports.historyDays >= 2000 ? "au moins 2 000" : f.imports.historyDays} jours d'historique` : null].filter(Boolean).join(", ")
      : imports ? "Des fichiers ont été importés, sans réservation ni historique : la prévision reste indisponible." : "Aucune donnée importée.");

  const settled = steps.filter((s) => s.status === "done" || s.status === "not_applicable");
  return {
    steps, doneCount: settled.length, totalCount: steps.length,
    ready: steps.every((s) => !s.required || s.status === "done" || s.status === "attention"),
    nextStep: steps.find((s) => s.status === "todo")?.id ?? steps.find((s) => s.status === "attention")?.id ?? null,
  };
}
