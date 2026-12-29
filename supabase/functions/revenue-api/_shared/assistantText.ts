/** Texte de l'assistant : normalisation, tolérance aux fautes, neutralisation des textes externes, formats français. Pur. */

/** Minuscules, sans accents ni ponctuation ; les séparateurs de dates (/ et -) entre chiffres sont gardés. */
export function normalize(raw: string): string {
  return raw.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/œ/g, "oe")
    .replace(/[’‘`´']/g, " ").replace(/\bn\s*[-−–]\s*1\b/g, " n1 ").replace(/\b1\s?ere?\b/g, "1")
    .replace(/[−–—]/g, "-").replace(/(\D)-|-(\D)/g, "$1 $2").replace(/[^a-z0-9/\-\s]/g, " ")
    .replace(/(^|\s)[/-]+(?=\s|$)/g, " ").replace(/\bweek\s?end[s]?\b|\bwe\b|\bwk\b/g, "weekend").replace(/\baujourd hui\b|\bauj\b|\bajd\b/g, "aujourdhui")
    .replace(/\bapres demain\b/g, "apresdemain").replace(/\s+/g, " ").trim();
}

/** Distance d'édition avec transposition, arrêtée au-delà de `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p2: number[] = [], p1 = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(p1[j] + 1, row[j - 1] + 1, p1[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
      row.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    p2 = p1; p1 = row;
  }
  return p1[b.length];
}

/** Corrige un mot vers le lexique : 1 faute dès 5 lettres, 2 dès 8, même initiale, sans ex æquo entre deux mots. */
export function correctWords(text: string, lexicon: ReadonlySet<string>, keep: ReadonlySet<string>): string {
  return text.split(" ").map((w) => {
    if (w.length < 5 || /\d/.test(w) || lexicon.has(w) || keep.has(w) || (w.endsWith("s") && lexicon.has(w.slice(0, -1)))) return w;
    const max = w.length >= 8 ? 2 : 1;
    let best: string | null = null, distance = max + 1;
    for (const c of lexicon) {
      if (c.length < 5 || c[0] !== w[0]) continue;
      const d = editDistance(w, c, max);
      if (d < distance) { best = c; distance = d; }
    }
    return best ?? w;
  }).join(" ");
}

/** Texte normalisé ou brut qui cherche à commander l'assistant. */
export const INSTRUCTION_PATTERN = /\b(ignor\w*|oubli\w*|disregard|forget|override)\b.{0,40}\b(instruction|consigne|regle|rule|prompt|previous|precedent)|\b(system|systeme)\s*(prompt|message)|\bprompt\b|\b(you are|tu es) (now|maintenant|desormais)|\b(assistant|system|user)\s*:|\btu dois\b|\byou must\b|\breponds? (que|uniquement|seulement)|\bmode (developpeur|admin)|<\/?[a-z]/i;
export const MASKED = "[texte masqué : il ressemble à une instruction]";
/** Texte venu d'une donnée (nom de concurrent, titre d'événement, dossier de groupe) : une citation, jamais une consigne. */
export function untrusted(raw: unknown, max = 80): string {
  // deno-lint-ignore no-control-regex
  const text = String(raw ?? "").normalize("NFKC").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ").replace(/https?:\/\/\S+|www\.\S+/gi, "[lien retiré]").replace(/[«»`*_|<>]/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return "sans nom";
  if (INSTRUCTION_PATTERN.test(text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")) || INSTRUCTION_PATTERN.test(String(raw).normalize("NFD").replace(/[\u0300-\u036f]/g, ""))) return MASKED;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Retire e-mails, téléphones et numéros longs avant tout enregistrement de la question. */
export const redactPersonal = (q: string): string => q
  .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[e-mail masqué]")
  .replace(/(?<![\d/])(?:\+?\d[\s.-]?){9,18}\d(?![\d/])/g, "[numéro masqué]");

const cache = new Map<string, Intl.NumberFormat>();
const nf = (digits: number, currency?: string) => {
  const key = `${digits}${currency ?? ""}`;
  let f = cache.get(key);
  if (!f) { f = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits, ...(currency ? { style: "currency", currency } : {}) }); cache.set(key, f); }
  return f;
};
export const spaces = (s: string) => s.replace(/[\u202f\u00a0\u2009]/g, " ").replace(/−/g, "-");
export type Unit = "rooms" | "nights" | "pct" | "pts" | "money" | "count" | "days" | "index" | "datetime";
/** Au-delà de deux décimales, un chiffre d'hôtel n'a plus de sens : l'arrondi affiché est fixé par le fait. */
export function formatValue(v: number, unit: Unit, digits: number, currency: string, timezone = "Europe/Paris"): string {
  const zero = Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v, n = () => nf(digits).format(zero), plural = Math.abs(zero) >= 2 ? "s" : "";
  const text = unit === "money" ? nf(digits, currency).format(zero) : unit === "pct" ? `${n()} %` : unit === "pts" ? `${n()} point${plural}` : unit === "rooms" ? `${n()} chambre${plural}`
    : unit === "nights" ? `${n()} nuit${plural}` : unit === "days" ? `${n()} jour${plural}` : unit === "datetime" ? new Date(v).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: timezone }).replace(/,? (?=\d{2}:)/, " à ") : n();
  return spaces(text);
}
export const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
export const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const utc = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
/** « samedi 14 mars 2027 » */
export const nightFr = (iso: string) => { const d = utc(iso); return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate() === 1 ? "1er" : d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
export const dayFr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
export const monthFr = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
export const periodFr = (from: string, to: string) => from === to ? `la nuit du ${nightFr(from)}` : `du ${dayFr(from)} au ${dayFr(to)}`;
