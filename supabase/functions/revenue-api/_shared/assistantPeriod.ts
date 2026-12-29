/** Lecture des dates et périodes d'une question, sur texte normalisé (voir assistantText.normalize). Pur : la date du jour est une entrée. */
import { daysBetween, shiftDate } from "./demandForecast.ts";
import { dayFr, MONTHS, WEEKDAYS } from "./assistantText.ts";

export type Period = { from: string; to: string; label: string };
export type PeriodReading = {
  period: Period | null;
  /** Comparaison demandée avec l'année précédente. */
  comparison: "n1" | null;
  /** « depuis hier » : nombre de jours de recul. */
  sinceDays: number | null;
  /** Interprétations à dire à l'utilisateur (année déduite, sens de « week-end prochain »…). */
  assumptions: string[];
  error: string | null;
  /** Question sans ses mots de date. */
  rest: string;
};

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const MONTH_KEYS = MONTHS.map(plain);
export const PERIOD_WORDS = [...MONTH_KEYS, ...WEEKDAYS, "aujourdhui", "demain", "apresdemain", "weekend", "semaine", "semaines", "prochain", "prochaine", "prochains", "prochaines", "dernier", "derniere", "derniers", "dernieres", "trimestre", "annee", "depuis", "suivant", "suivante"];
const M = `(${MONTH_KEYS.join("|")})`, D = `(${WEEKDAYS.join("|")})`;
const NUMBERS: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, dix: 10, quinze: 15, trente: 30, soixante: 60, quatrevingtdix: 90 };
const N = `(\\d{1,3}|${Object.keys(NUMBERS).join("|")})`;
const count = (w: string) => NUMBERS[w] ?? Number(w);
const pad = (n: number) => String(n).padStart(2, "0");
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
export const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const iso = (y: number, m: number, d: number): string | null => m >= 1 && m <= 12 && d >= 1 && d <= lastDay(y, m) ? `${y}-${pad(m)}-${pad(d)}` : null;
const year = (raw: string | undefined): number | null => raw === undefined ? null : raw.length === 2 ? 2000 + Number(raw) : Number(raw);
export const monthPeriod = (y: number, m: number): Period => ({ from: iso(y, m, 1)!, to: iso(y, m, lastDay(y, m))!, label: `${MONTHS[m - 1]} ${y}` });

export function readPeriod(text: string, today: string): PeriodReading {
  let t = ` ${text} `;
  const out: PeriodReading = { period: null, comparison: null, sinceDays: null, assumptions: [], error: null, rest: "" };
  const ty = Number(today.slice(0, 4)), tm = Number(today.slice(5, 7)), dow = weekday(today);
  const take = (re: RegExp, use: (m: RegExpMatchArray) => void) => {
    const m = t.match(re);
    if (!m) return false;
    t = t.replace(re, " ");
    use(m);
    return true;
  };
  const set = (from: string, to: string, label: string) => { if (!out.period && !out.error) out.period = { from, to, label }; };

  // 1. Comparaison et recul : retirés d'abord, ils contiennent des mots de date.
  take(/ (?:vs|versus|contre|que|par rapport a|compare[er]?s? a|compare[er]?s? avec|face a)(?: l)? (?:n1|an dernier|an passe|annee derniere|annee passee|annee precedente) /, () => { out.comparison = "n1"; });
  if (take(/ (?:a |de |en )?(?:l )?(?:n1|an dernier|an passe|annee derniere|annee passee|annee precedente) /, () => { out.comparison = "n1"; })) { /* même sens sans comparateur */ }
  const since = (days: number) => { out.sinceDays ??= days; };
  take(/ (?:depuis|par rapport a|vs|compare a) (?:hier|la veille|ce matin) /, () => since(1))
    || take(new RegExp(` (?:depuis|en|sur) (?:les |ces )?${N} (?:derniers |dernieres )?jours `), (m) => since(count(m[1])))
    || take(/ (?:depuis|en|par rapport a|vs) (?:la |une )?semaine(?: derniere| passee)? /, () => since(7))
    || take(new RegExp(` (?:depuis|en) ${N} semaines `), (m) => since(7 * count(m[1])))
    || take(/ (?:depuis|en|par rapport a|vs) (?:le |un )mois(?: dernier| passe)? /, () => since(30))
    || take(new RegExp(` depuis ${D}(?: dernier)? `), (m) => since((dow - WEEKDAYS.indexOf(m[1]) + 7) % 7 || 7));

  const past = /\b(etait|etaient|ete|avait|avons nous fait|a t on fait|realise|passe|passee|dernier|derniere)\b/.test(t);

  // 2. Dates explicites. Une date sans année est la prochaine à venir, sauf formulation au passé.
  const resolve = (d: number, m: number, y: number | null, notBefore = today): string | null => {
    if (y !== null) {
      const v = iso(y, m, d);
      if (!v) out.error = `Le ${d} ${MONTHS[m - 1] ?? "?"} ${y} n'existe pas.`;
      return v;
    }
    if (m < 1 || m > 12 || d < 1 || d > (m === 2 ? 29 : lastDay(2023, m))) { out.error = `La date ${pad(d)}/${pad(m)} n'existe pas.`; return null; }
    const by = Number(notBefore.slice(0, 4)), key = `${pad(m)}-${pad(d)}`, before = past && notBefore === today;
    const chosen = before ? (key < notBefore.slice(5) ? by : by - 1) : key >= notBefore.slice(5) ? by : by + 1, v = iso(chosen, m, d);
    if (!v) {
      let leap = chosen;
      while (lastDay(leap, 2) !== 29) leap++;
      out.error = `Le 29 février n'existe pas en ${chosen}. La prochaine année bissextile est ${leap}.`;
      return null;
    }
    if (chosen !== ty) out.assumptions.push(`Année non précisée : ${dayFr(v)} retenu.`);
    return v;
  };
  const range = (a: string | null, b: string | null) => {
    if (!a || !b) return;
    if (a > b) { out.error = "La période se termine avant de commencer."; return; }
    set(a, b, a === b ? `le ${dayFr(a)}` : `du ${dayFr(a)} au ${dayFr(b)}`);
  };
  const Y = "(?: (\\d{4}))?", W = `(?:${WEEKDAYS.join("|")})?`;
  const found = take(/ (\d{4})-(\d{2})-(\d{2}) (?:au|a|et|-) (\d{4})-(\d{2})-(\d{2}) /, (m) => range(resolve(+m[3], +m[2], +m[1]), resolve(+m[6], +m[5], +m[4])))
    || take(/ (?:du|entre le|de) (\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))? (?:au|et le|et|a) (\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))? /, (m) => { const a = resolve(+m[1], +m[2], year(m[3])); range(a, a && resolve(+m[4], +m[5], year(m[6]), a)); })
    || take(new RegExp(` (?:du|entre le|de) ${W} ?(\\d{1,2})(?: ${M})?${Y} (?:au|et le|et|a) ${W} ?(\\d{1,2}) ${M}${Y} `), (m) => {
      const m2 = MONTH_KEYS.indexOf(m[5]) + 1, m1 = m[2] ? MONTH_KEYS.indexOf(m[2]) + 1 : m2, y2 = year(m[6]);
      const a = resolve(+m[1], m1, year(m[3]) ?? (y2 === null ? null : m1 > m2 ? y2 - 1 : y2));
      range(a, a && resolve(+m[4], m2, y2, a));
    })
    || take(/ (?:du|entre le) (\d{1,2}) (?:au|et le|et) (\d{1,2}) /, (m) => { const a = nextDay(+m[1], today), b = a && nextDay(+m[2], a); range(a, b); })
    || take(/ (\d{4})-(\d{2})-(\d{2}) /, (m) => { const a = resolve(+m[3], +m[2], +m[1]); range(a, a); })
    || take(/ (?:le |au )?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))? /, (m) => { const a = resolve(+m[1], +m[2], year(m[3])); range(a, a); })
    || take(new RegExp(` (?:le |du |au |nuit du )?(?:${D} )?(\\d{1,2}) ${M}${Y} `), (m) => {
      const a = resolve(+m[2], MONTH_KEYS.indexOf(m[3]) + 1, year(m[4]));
      if (a && m[1] && WEEKDAYS[weekday(a)] !== m[1]) out.assumptions.push(`Le ${dayFr(a)} est un ${WEEKDAYS[weekday(a)]}, pas un ${m[1]} : la date a été retenue.`);
      range(a, a);
    })
    || take(new RegExp(` (?:(debut|mi|milieu|fin) (?:du mois de |de |d )?)?(?:au mois de |mois de |en |de |d |pour |sur )?${M}(?: (dernier|prochain))?${Y} `), (m) => {
      const mm = MONTH_KEYS.indexOf(m[2]) + 1, given = year(m[4]);
      const y = given ?? (m[3] === "dernier" || (past && m[3] !== "prochain") ? (mm < tm ? ty : ty - 1) : mm > tm || (mm === tm && m[3] !== "prochain") ? ty : ty + 1);
      if (given === null && y !== ty) out.assumptions.push(`Année non précisée : ${MONTHS[mm - 1]} ${y} retenu.`);
      const p = monthPeriod(y, mm), part = m[1];
      if (!part) set(p.from, p.to, p.label);
      else {
        const [a, b, name] = part === "debut" ? [1, 10, "début"] : part === "fin" ? [21, lastDay(y, mm), "fin"] : [11, 20, "mi"];
        set(iso(y, mm, a)!, iso(y, mm, b)!, `${name === "mi" ? "mi-" : `${name} `}${p.label}`);
      }
    });
  function nextDay(d: number, from: string): string | null {
    if (d < 1 || d > 31) { out.error = `Le ${d} n'est pas un jour du mois.`; return null; }
    for (let k = 0, y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7)); k < 13; k++, m === 12 ? (y++, m = 1) : m++) { const v = iso(y, m, d); if (v && v >= from) return v; }
    return null;
  }

  // 3. Périodes relatives.
  if (!found) {
    const monday = shiftDate(today, -((dow + 6) % 7)), days = (n: number, back: boolean) => {
      if (n < 1 || n > 366) { out.error = "Durée hors limites (1 à 366 jours)."; return; }
      if (back) set(shiftDate(today, -n), shiftDate(today, -1), `les ${n} derniers jours`); else set(today, shiftDate(today, n - 1), `les ${n} prochains jours`);
    };
    // Un week-end hôtelier : nuits de vendredi et samedi. Le dimanche, « ce week-end » est le suivant.
    const friday = shiftDate(today, dow === 6 ? -1 : (5 - dow + 7) % 7);
    void (take(/ (?:le |du )?weekend (?:prochain|suivant|d apres) /, () => { const f = shiftDate(dow === 0 ? monday : friday, dow === 0 ? 11 : 7); set(f, shiftDate(f, 1), "le week-end prochain"); out.assumptions.push(`« Week-end prochain » : celui de la semaine suivante, nuits du ${dayFr(f)} et du ${dayFr(shiftDate(f, 1))}.`); })
      || take(/ (?:le |du )?weekend (?:dernier|passe) /, () => { const f = shiftDate(monday, -3); set(f, shiftDate(f, 1), "le week-end dernier"); })
      || take(/ (?:ce |le |du |les )?weekend /, () => { const f = friday < today ? today : friday, s = shiftDate(friday, 1); set(f, s, "ce week-end"); out.assumptions.push(`Week-end : nuit${f === s ? "" : "s"} du ${f === s ? dayFr(s) : `${dayFr(f)} et du ${dayFr(s)}`}.`); })
      || take(new RegExp(` (?:sur |dans |pour |sous |d ici )?(?:les |ces |mes )?${N} (?:prochain(?:e?s)?|suivant(?:e?s)?|a venir) (?:jours?|nuits?) `), (m) => days(count(m[1]), false))
      || take(new RegExp(` (?:sur |dans |pour |sous |d ici )?(?:les |ces |mes )?(?:prochain(?:e?s)? )?${N} (?:prochain(?:e?s)? |suivant(?:e?s)? )?(jours?|nuits?|semaines?|mois)(?: a venir| prochain(?:e?s)?| suivant(?:e?s)?)? (?!dernier|passe)`), (m) => days(count(m[1]) * (m[2].startsWith("sem") ? 7 : m[2] === "mois" ? 30 : 1), false))
      || take(new RegExp(` (?:sur |pour )?(?:les |ces )?${N} (?:derniers|dernieres) (jours|nuits|semaines) `), (m) => days(count(m[1]) * (m[2] === "semaines" ? 7 : 1), true))
      || take(new RegExp(` (?:les |ces )?${N} (jours|nuits|semaines) (?:derniers|dernieres|passes|passees|ecoulees|ecoules) `), (m) => days(count(m[1]) * (m[2] === "semaines" ? 7 : 1), true))
      || take(/ (?:les |ces )?(?:prochains jours|prochaines nuits|jours a venir|nuits a venir) /, () => { days(14, false); out.assumptions.push("« Prochains jours » : quatorze jours retenus."); })
      || take(/ (?:la )?semaine (?:prochaine|suivante|d apres) /, () => set(shiftDate(monday, 7), shiftDate(monday, 13), "la semaine prochaine"))
      || take(/ (?:la )?semaine (?:derniere|passee|precedente) /, () => set(shiftDate(monday, -7), shiftDate(monday, -1), "la semaine dernière"))
      || take(/ (?:de )?(?:cette|la) semaine /, () => { set(today, shiftDate(monday, 6), "cette semaine"); out.assumptions.push(`« Cette semaine » : d'aujourd'hui au dimanche ${dayFr(shiftDate(monday, 6))}.`); })
      || take(/ (?:le |au )?mois (?:prochain|suivant) /, () => { const p = monthPeriod(tm === 12 ? ty + 1 : ty, tm === 12 ? 1 : tm + 1); set(p.from, p.to, p.label); })
      || take(/ (?:le |au )?mois (?:dernier|passe|precedent) /, () => { const p = monthPeriod(tm === 1 ? ty - 1 : ty, tm === 1 ? 12 : tm - 1); set(p.from, p.to, p.label); })
      || take(/ (?:a la |la |d ici la |en )?fin (?:du|de|de ce|ce) mois(?: ci)? | ce mois(?: ci)? | mois (?:en cours|actuel|courant) | le mois | du mois /, () => { const p = monthPeriod(ty, tm); set(p.from, p.to, p.label); })
      || take(/ (?:au |le |du )?(?:(premier|deuxieme|troisieme|quatrieme|[1-4])(?:e|er|eme)? trimestre|t([1-4]))(?: (\d{4}))? /, (m) => {
        const q = m[2] ? +m[2] : ({ premier: 1, deuxieme: 2, troisieme: 3, quatrieme: 4 } as Record<string, number>)[m[1]] ?? +m[1], given = year(m[3]), y = given ?? (3 * q >= tm ? ty : ty + 1);
        if (given === null && y !== ty) out.assumptions.push(`Année non précisée : ${y} retenu.`);
        set(iso(y, 3 * q - 2, 1)!, iso(y, 3 * q, lastDay(y, 3 * q))!, `trimestre ${q} de ${y}`);
      })
      || take(/ (?:ce|le|au) trimestre(?: (prochain|en cours))? /, (m) => { let q = Math.ceil(tm / 3) + (m[1] === "prochain" ? 1 : 0), y = ty; if (q > 4) { q = 1; y++; } set(iso(y, 3 * q - 2, 1)!, iso(y, 3 * q, lastDay(y, 3 * q))!, `trimestre ${q} de ${y}`); })
      || take(/ (?:en |(?:de |sur |pour )?(?:l |cette )?annee |pour |sur )?(20[2-4]\d) /, (m) => set(`${m[1]}-01-01`, `${m[1]}-12-31`, `l'année ${m[1]}`))
      || take(/ (?:l |cette |a l )?annee prochaine | an prochain /, () => set(`${ty + 1}-01-01`, `${ty + 1}-12-31`, `l'année ${ty + 1}`))
      || take(/ (?:l |cette )annee(?: en cours)? /, () => set(`${ty}-01-01`, `${ty}-12-31`, `l'année ${ty}`))
      || take(/ (?:a |pour |de )?noel /, () => { const y = `${tm === 12 && today.slice(8) > "25" ? ty + 1 : ty}`; set(`${y}-12-24`, `${y}-12-25`, `Noël ${y}`); })
      || take(/ (?:pour |a |au |le )?(?:nouvel an|reveillon|saint sylvestre) /, () => set(`${ty}-12-31`, `${ty}-12-31`, `la Saint-Sylvestre ${ty}`))
      || take(/ (?:pour )?apresdemain /, () => set(shiftDate(today, 2), shiftDate(today, 2), "après-demain"))
      || take(/ (?:pour )?demain(?: soir)? /, () => set(shiftDate(today, 1), shiftDate(today, 1), "demain"))
      || take(/ hier(?: soir)? /, () => set(shiftDate(today, -1), shiftDate(today, -1), "hier"))
      || take(/ (?:pour )?(?:aujourdhui|ce soir|cette nuit) /, () => set(today, today, "ce soir"))
      || take(new RegExp(` (?:le |ce |de |pour )?${D}(?: (prochain|dernier))? `), (m) => {
        const w = WEEKDAYS.indexOf(m[1]), ahead = (w - dow + 7) % 7, v = m[2] === "dernier" ? shiftDate(today, -((dow - w + 7) % 7 || 7)) : shiftDate(today, m[2] === "prochain" && ahead === 0 ? 7 : ahead);
        set(v, v, `le ${m[1]} ${dayFr(v)}`);
      })
      || take(/ (?:pour |nuit )?(?:du|le) (\d{1,2}) /, (m) => { const v = nextDay(+m[1], today); if (v) { set(v, v, `le ${dayFr(v)}`); out.assumptions.push(`Mois non précisé : ${dayFr(v)} retenu.`); } }));
  }
  if (out.error) out.period = null;
  out.rest = t.replace(/\s+/g, " ").trim();
  return out;
}

/** Coupe une période aux bornes d'un outil. `cut` dit ce qui a été perdu. */
export function clampPeriod(p: Period, min: string, max: string, maxNights: number): { period: Period; cut: string | null } | null {
  let from = p.from < min ? min : p.from, to = p.to > max ? max : p.to;
  if (from > to) return null;
  if (daysBetween(from, to) + 1 > maxNights) to = shiftDate(from, maxNights - 1);
  return { period: { from, to, label: p.label }, cut: from === p.from && to === p.to ? null : `Période limitée du ${dayFr(from)} au ${dayFr(to)}.` };
}
