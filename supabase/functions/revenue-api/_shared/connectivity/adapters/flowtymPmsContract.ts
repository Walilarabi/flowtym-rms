/**
 * Contrat FLOWTYM PMS 1.0 : schéma JSON des réponses de lecture et des demandes d'écriture.
 * Copie publiée : docs/api/flowtym-pms-1.0.schema.json (un test vérifie l'égalité).
 * Évolution : un ajout facultatif garde « 1.x » ; tout autre changement crée « 2.0 ».
 */
export const FLOWTYM_PMS_CONTRACT = "flowtym-pms/1.0";

type Schema = {
  type?: "object" | "array" | "string" | "integer" | "number" | "boolean" | Array<"string" | "integer" | "number" | "boolean" | "null">;
  const?: string; enum?: readonly string[]; pattern?: string; minLength?: number; maxLength?: number; minimum?: number; exclusiveMinimum?: number; maximum?: number; maxItems?: number;
  required?: readonly string[]; properties?: Record<string, Schema>; additionalProperties?: false; items?: Schema; description?: string;
};
const date: Schema = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const instant: Schema = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?Z$" };
const optInstant: Schema = { ...instant, type: ["string", "null"] };
const code: Schema = { type: "string", minLength: 1, maxLength: 80 };
const optText: Schema = { type: ["string", "null"], maxLength: 200 };
const currency: Schema = { type: "string", pattern: "^[A-Z]{3}$" };
const count: Schema = { type: "integer", minimum: 0 };
const optStay: Schema = { type: ["integer", "null"], minimum: 1, maximum: 365 };
const obj = (properties: Record<string, Schema>, optional: string[] = []): Schema => ({ type: "object", additionalProperties: false, required: Object.keys(properties).filter((k) => !optional.includes(k)), properties });

const rate = obj({ stayDate: date, roomTypeCode: code, ratePlanCode: code, amount: { type: "number", exclusiveMinimum: 0, maximum: 99999.99, description: "Tarif public TTC par nuit." }, currency });
const restriction = obj({ stayDate: date, roomTypeCode: code, ratePlanCode: code, minStay: optStay, maxStay: optStay, closedToArrival: { type: "boolean" }, closedToDeparture: { type: "boolean" }, stopSell: { type: "boolean" } });
export const FLOWTYM_ITEM_SCHEMAS = {
  reservations: obj({
    id: code, status: { type: "string", enum: ["confirmed", "tentative", "cancelled", "no_show", "checked_out"] }, bookedAt: instant, updatedAt: instant, cancelledAt: optInstant, arrival: date, departure: date,
    rooms: { type: "integer", minimum: 1, maximum: 500 }, guests: { type: ["integer", "null"], minimum: 1, maximum: 2000 }, roomTypeCode: code, ratePlanCode: { ...code, type: ["string", "null"] }, channel: optText, channelReference: optText, segment: optText,
    roomRevenueNet: { type: ["number", "null"], minimum: 0, description: "CA hébergement du séjour, hors taxes et hors petit-déjeuner." }, currency,
  }),
  inventory: obj({ stayDate: date, roomTypeCode: code, totalRooms: count, outOfOrder: count, sold: count }),
  rates: rate,
  restrictions: restriction,
  room_types: obj({ code, name: code, rooms: count }),
  rate_plans: obj({ code, name: code, derivedFrom: { ...code, type: ["string", "null"] } }),
  history: obj({ stayDate: date, roomsAvailable: count, roomsSold: count, roomRevenueNet: { type: "number", minimum: 0 }, currency }),
} as const;

export const flowtymPageSchema = (flow: keyof typeof FLOWTYM_ITEM_SCHEMAS): Schema => obj({
  contract: { type: "string", const: FLOWTYM_PMS_CONTRACT }, propertyId: code, flow: { type: "string", const: flow }, generatedAt: instant, nextCursor: { type: ["string", "null"], maxLength: 500 },
  items: { type: "array", maxItems: 500, items: FLOWTYM_ITEM_SCHEMAS[flow] },
});
export const flowtymWriteSchema = (flow: "rates" | "restrictions"): Schema => obj({
  contract: { type: "string", const: FLOWTYM_PMS_CONTRACT }, propertyId: code, dryRun: { type: "boolean" }, items: { type: "array", maxItems: 500, items: FLOWTYM_ITEM_SCHEMAS[flow] },
});
/** Document publié, au format JSON Schema 2020-12. */
export const flowtymContractDocument = () => ({
  $schema: "https://json-schema.org/draft/2020-12/schema", title: "Contrat FLOWTYM PMS 1.0",
  $defs: {
    ...Object.fromEntries((Object.keys(FLOWTYM_ITEM_SCHEMAS) as Array<keyof typeof FLOWTYM_ITEM_SCHEMAS>).map((f) => [`read_${f}`, flowtymPageSchema(f)])),
    write_rates: flowtymWriteSchema("rates"), write_restrictions: flowtymWriteSchema("restrictions"),
  },
});

const typeOf = (v: unknown) => v === null ? "null" : Array.isArray(v) ? "array" : typeof v === "number" ? (Number.isInteger(v) ? "integer" : "number") : typeof v;
/** Validateur du sous-ensemble de JSON Schema utilisé ci-dessus. Renvoie les chemins en défaut. */
export function schemaErrors(s: Schema, v: unknown, path = "$"): string[] {
  const t = typeOf(v), allowed = s.type === undefined ? null : Array.isArray(s.type) ? s.type : [s.type];
  if (allowed && !(allowed as string[]).includes(t) && !(t === "integer" && (allowed as string[]).includes("number"))) return [`${path} : ${t} reçu, ${allowed.join(" ou ")} attendu`];
  if (v === null) return [];
  const out: string[] = [];
  if (s.const !== undefined && v !== s.const) out.push(`${path} : « ${s.const} » attendu`);
  if (s.enum && !s.enum.includes(v as string)) out.push(`${path} : valeur hors liste`);
  if (typeof v === "string") {
    if (s.pattern && !new RegExp(s.pattern).test(v)) out.push(`${path} : format invalide`);
    if ((s.minLength !== undefined && v.length < s.minLength) || (s.maxLength !== undefined && v.length > s.maxLength)) out.push(`${path} : longueur invalide`);
  }
  if (typeof v === "number" && ((s.minimum !== undefined && v < s.minimum) || (s.exclusiveMinimum !== undefined && v <= s.exclusiveMinimum) || (s.maximum !== undefined && v > s.maximum))) out.push(`${path} : hors bornes`);
  if (Array.isArray(v)) {
    if (s.maxItems !== undefined && v.length > s.maxItems) out.push(`${path} : trop d'éléments`);
    if (s.items) v.forEach((x, i) => out.push(...schemaErrors(s.items!, x, `${path}[${i}]`)));
  } else if (t === "object" && s.properties) {
    const o = v as Record<string, unknown>;
    for (const k of s.required ?? []) if (!(k in o)) out.push(`${path}.${k} : manquant`);
    for (const k of Object.keys(o)) { const p = s.properties[k]; if (p) out.push(...schemaErrors(p, o[k], `${path}.${k}`)); else if (s.additionalProperties === false) out.push(`${path}.${k} : champ non prévu`); }
  }
  return out;
}
