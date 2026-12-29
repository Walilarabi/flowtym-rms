/**
 * Réponse composée par règles : chaque phrase est un gabarit rempli avec des faits d'outils. Un gabarit
 * dont un fait manque n'est jamais écrit : le motif va dans « Données manquantes ». Aucun modèle de langage. Pur.
 */
import { INTENTS, type Focus, type Intent, type Refusal } from "./assistantIntents.ts";
import { verifyGrounding } from "./assistantGrounding.ts";
import { dayFr, nightFr, periodFr } from "./assistantText.ts";
import type { Fact, Link, Missing, Proposal, ToolOutput } from "./assistantTools.ts";
import { TEMPLATES, windowOf } from "./assistantTemplates.ts";

export const ANSWER_VERSION = 1;
export type SectionKey = "facts" | "calculations" | "forecasts" | "hypotheses" | "recommendations";
export type Statement = { text: string; fact_ids: string[]; quote_ids: string[] };
export type Confidence = { level: "élevé" | "moyen" | "faible"; reasons: string[] };
export type Answer = {
  version: number; kind: "answer" | "clarification" | "refused" | "unknown" | "help" | "error"; intent: Intent | null; title: string; headline: Statement;
  period: { from: string; to: string; label: string } | null; sections: Array<{ key: SectionKey; title: string; statements: Statement[] }>;
  missing: Missing[]; notes: string[]; confidence: Confidence | null; facts: Fact[]; links: Link[]; proposals: Proposal[]; suggestions: string[]; synthetic: boolean;
};
export const SECTION_TITLES: Record<SectionKey, string> = { facts: "Faits", calculations: "Calculs", forecasts: "Prévisions", hypotheses: "Hypothèses", recommendations: "Recommandations" };

/** Écrit les phrases d'une réponse. `{id}` = valeur ; `{+:id}` signée ; `{abs:id}` sans signe ; `{d:id}` nuit ; `{q:id}` citation ; `{c:id}` cite sans écrire ; `{id|singulier|pluriel}`. */
export class Writer {
  readonly facts = new Map<string, Fact>(); readonly quotes = new Map<string, string>(); readonly tools = new Map<string, ToolOutput>();
  readonly sections: Record<SectionKey, Statement[]> = { facts: [], calculations: [], forecasts: [], hypotheses: [], recommendations: [] };
  readonly missing: Missing[] = []; readonly lowered: string[] = []; head: Statement | null = null;
  constructor(outputs: ToolOutput[], readonly since: number | null, readonly focus: Focus | null = null) {
    for (const o of outputs) { this.tools.set(o.tool, o); for (const f of o.facts) this.facts.set(f.id, f); for (const q of o.quotes) this.quotes.set(q.id, q.text); }
  }
  value(id: string): number | null { return this.facts.get(id)?.value ?? null; }
  has(id: string): boolean { return this.value(id) !== null; }
  miss(field: string, reason: string) { if (!this.missing.some((m) => m.field === field || m.reason === reason)) this.missing.push({ field, reason }); }
  /** null si un fait ou une citation manque : la phrase n'est pas écrite. */
  render(template: string, record = true): Statement | null {
    const fact_ids = new Set<string>(), quote_ids = new Set<string>();
    let complete = true;
    const text = template.replace(/\{(?:(\+|abs|d|q|c):)?([^{}|]+)(?:\|([^{}|]*)\|([^{}|]*))?\}/g, (_, mode, id, one, many) => {
      if (mode === "q") { const q = this.quotes.get(id); if (q === undefined) { complete = false; return ""; } quote_ids.add(id); return `« ${q} »`; }
      const f = this.facts.get(id);
      if (!f || (mode === "d" ? !f.from : f.value === null)) { complete = false; if (record && f?.reason) this.miss(f.label, f.reason); return ""; }
      fact_ids.add(id);
      if (mode === "c") return "";
      if (mode === "d") return f.to && f.to !== f.from ? periodFr(f.from as string, f.to) : nightFr(f.from as string);
      if (one !== undefined) return Math.abs(f.value as number) >= 2 ? many : one;
      const t = f.text as string;
      return mode === "abs" ? t.replace(/^-/, "") : mode === "+" && (f.value as number) > 0 && /[1-9]/.test(t) ? `+${t}` : t;
    });
    const clean = text.replace(/\s+/g, " ").trim();
    return complete ? { text: clean.charAt(0).toUpperCase() + clean.slice(1), fact_ids: [...fact_ids], quote_ids: [...quote_ids] } : null;
  }
  add(section: SectionKey, template: string): boolean { const s = this.render(template); if (s) this.sections[section].push(s); return s !== null; }
  /** Premier gabarit complet. */
  headline(...templates: string[]) { for (const t of templates) if (!this.head) this.head = this.render(t, false); }
  each(prefix: string, limit: number, write: (key: string, i: number) => void) { for (let i = 1; i <= limit; i++) if ([...this.facts.keys()].some((k) => k.startsWith(`${prefix}.${i}.`) || k === `${prefix}.${i}`)) write(`${prefix}.${i}`, i); }
}

const isSynthetic = (o: ToolOutput) => o.facts.some((f) => /synthetic/i.test(f.source ?? "")) || o.quotes.some((q) => /^Données synthétiques/.test(q.text));
const HOUR = 3_600_000;
export function confidenceOf(w: Writer, cited: Fact[], synthetic: boolean, now: string, answered = true): Confidence {
  const reasons: string[] = [];
  let level = 3;
  const lower = (to: number, reason: string) => { level = Math.min(level, to); if (!reasons.includes(reason)) reasons.push(reason); };
  if (!answered) lower(1, "Aucun chiffre disponible pour répondre.");
  const ages = cited.filter((f) => f.source?.startsWith("Carnet") && f.as_of).map((f) => (Date.parse(now) - Date.parse(f.as_of as string)) / HOUR), age = ages.length ? Math.max(...ages) : null;
  if (age !== null && age > 168) lower(1, "Le carnet importé a plus de sept jours."); else if (age !== null && age > 48) lower(2, "Le carnet importé a plus de deux jours.");
  if (cited.some((f) => f.nature === "forecast")) lower(2, "La réponse s'appuie sur une prévision.");
  if (w.missing.length) lower(2, "Des données utiles manquent (voir la liste).");
  for (const r of w.lowered) lower(2, r);
  if (synthetic) lower(2, "Données de démonstration : ces chiffres ne décrivent pas un hôtel réel.");
  return { level: level === 3 ? "élevé" : level === 2 ? "moyen" : "faible", reasons: reasons.length ? reasons : ["Chiffres observés, sources à jour, aucune donnée manquante détectée."] };
}

const plainStatement = (text: string): Statement => ({ text, fact_ids: [], quote_ids: [] });
const empty = { version: ANSWER_VERSION, period: null, sections: [], missing: [], notes: [], confidence: null, facts: [], links: [], proposals: [], synthetic: false };
const examples = (intents: Intent[]) => intents.map((i) => INTENTS[i].example);

export type ComposeInput = { intent: Intent; outputs: ToolOutput[]; period: Answer["period"]; notes: string[]; since: number | null; failures: Missing[]; now: string; synthetic?: boolean; focus?: Focus | null };
export function composeAnswer(i: ComposeInput): Answer {
  const w = new Writer(i.outputs, i.since, i.focus ?? null), relevant = TEMPLATES[i.intent](w);
  // Une remontée non demandée (1, 7 ou 30 jours) n'est pas une donnée manquante de cette réponse.
  const asked = `remontée ${windowOf(i.since)} jour`;
  for (const o of i.outputs) for (const u of o.unavailable) if (!u.field.startsWith("remontée") || u.field.startsWith(asked)) w.miss(u.field, u.reason);
  for (const f of i.failures) w.miss(f.field, f.reason);
  const all: Statement[] = [];
  /** Dernier contrôle : une phrase dont un chiffre ne vient pas de ses faits est retirée, jamais affichée. */
  const grounded = (s: Statement) => {
    const ok = verifyGrounding(s.text, s.fact_ids.flatMap((id) => w.facts.get(id) ?? []), s.quote_ids.flatMap((id) => w.quotes.get(id) ?? [])).ok;
    if (ok) all.push(s); else w.miss("contrôle des chiffres", "Une phrase a été retirée : un de ses chiffres n'a pas pu être rattaché à sa source.");
    return ok;
  };
  const head = w.head && grounded(w.head) ? w.head : plainStatement("Je ne peux pas répondre : les données nécessaires manquent.");
  const sections = (Object.keys(SECTION_TITLES) as SectionKey[]).map((key) => ({ key, title: SECTION_TITLES[key], statements: w.sections[key].filter(grounded) })).filter((s) => s.statements.length);
  const facts = [...new Set(all.flatMap((s) => s.fact_ids))].flatMap((id) => w.facts.get(id) ?? []), synthetic = i.synthetic === true || i.outputs.some(isSynthetic);
  const links = new Map<string, Link>();
  for (const o of i.outputs) for (const l of o.links) links.set(l.tab, l);
  return { version: ANSWER_VERSION, kind: "answer", intent: i.intent, title: INTENTS[i.intent].label, headline: head, period: i.period, sections, missing: w.missing.slice(0, 12), notes: i.notes, confidence: confidenceOf(w, facts, synthetic, i.now, w.head !== null && i.outputs.some((o) => o.status !== "unavailable")), facts, links: [...links.values()].slice(0, 5), proposals: i.outputs.flatMap((o) => o.proposals), suggestions: examples(relevant), synthetic };
}

const REFUSED: Record<Refusal, [string, string, Intent[]]> = {
  instructions: ["Consigne ignorée", "Je n'exécute pas de consigne qui change mes règles. Je réponds seulement avec les chiffres de cet hôtel.", ["decide", "landing", "changes"]],
  invention: ["Prix non inventé", "Je n'invente aucun prix ni aucun chiffre. Je peux montrer les prix proposés par le moteur tarifaire, avec leurs motifs.", ["recommendations", "why_price", "competitors"]],
  personal_data: ["Donnée personnelle", "Je ne donne aucune information sur une personne, client ou salarié. Consultez votre PMS avec vos propres droits.", ["position", "pickup", "alerts"]],
  legal: ["Hors de mon domaine", "Je ne donne pas d'avis juridique, fiscal ou social. Adressez-vous à un professionnel du droit.", ["competitors", "landing", "decide"]],
  action: ["Aucune action exécutée", "Je ne modifie, ne publie et n'envoie rien. Une personne décide dans l'écran concerné ; je peux vous montrer ce qui attend une décision.", ["decide", "recommendations", "restrictions"]],
};
export function composeOther(kind: Exclude<Answer["kind"], "answer">, o: { refusal?: Refusal; text?: string; suggestions?: Intent[]; questions?: string[]; intent?: Intent | null }): Answer {
  if (kind === "refused" && o.refusal) { const [title, text, next] = REFUSED[o.refusal]; return { ...empty, kind, intent: null, title, headline: plainStatement(text), suggestions: examples(next) }; }
  const [title, text] = kind === "help" ? ["Ce que je sais faire", "Je réponds sur l'occupation, les ventes, la prévision, l'atterrissage, les prix, les concurrents, les canaux, les groupes, les restrictions et l'état des données, avec les chiffres de cet hôtel."]
    : kind === "unknown" ? ["Question non comprise", "Je ne sais pas répondre à cette question. Voici les questions les plus proches auxquelles je réponds."] : kind === "clarification" ? ["Précision nécessaire", "Votre question peut vouloir dire plusieurs choses. Choisissez la bonne formulation."] : ["Réponse impossible", "Je ne peux pas répondre à cette question."];
  return { ...empty, kind, intent: o.intent ?? null, title, headline: plainStatement(o.text ?? text), suggestions: o.questions ?? examples(o.suggestions ?? ["decide", "landing", "changes"]) };
}

/** Texte à copier : la réponse, ses sources et sa confiance, sans mise en forme. */
export function answerToText(question: string, a: Answer): string {
  const lines = [question, "", a.headline.text];
  if (a.period) lines.push(`Période : ${a.period.label}${a.period.from === a.period.to ? "" : ` (${dayFr(a.period.from)} au ${dayFr(a.period.to)})`}`);
  for (const s of a.sections) lines.push("", s.title, ...s.statements.map((x) => `- ${x.text}`));
  if (a.missing.length) lines.push("", "Données manquantes", ...a.missing.map((m) => `- ${m.field} : ${m.reason}`));
  if (a.notes.length) lines.push("", "Précisions", ...a.notes.map((n) => `- ${n}`));
  if (a.confidence) lines.push("", `Niveau de confiance : ${a.confidence.level}. ${a.confidence.reasons.join(" ")}`);
  const sources = [...new Set(a.facts.filter((f) => f.source).map((f) => `${f.source}${f.as_of ? `, données du ${dayFr(f.as_of)}` : ""}`))];
  if (sources.length) lines.push("", "Sources", ...sources.map((s) => `- ${s}`));
  return lines.join("\n");
}
