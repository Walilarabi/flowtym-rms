import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { catalogue, toolKey, validateSchema, type JsonSchema } from "../../supabase/functions/revenue-api/_shared/assistantTools.ts";
import { rankBy, summarizeNights, summarizePace, sumKnown } from "../../supabase/functions/revenue-api/_shared/assistantSummary.ts";

const KEYWORDS = new Set(["type", "properties", "required", "additionalProperties", "enum", "items", "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems", "description", "x-nullable"]);
const walk = (s: JsonSchema, visit: (s: JsonSchema) => void) => { visit(s); Object.values(s.properties ?? {}).forEach((p) => walk(p, visit)); if (s.items) walk(s.items, visit); };

describe("assistant : catalogue d'outils", () => {
  it("clés, classe d'action et schémas suivent le contrat de l'orchestrateur", () => {
    const tools = catalogue();
    assert.ok(tools.length >= 11);
    assert.equal(new Set(tools.map((t) => t.key)).size, tools.length);
    for (const t of tools) {
      assert.match(t.key, /^[a-z_]+\.[a-z_]+$/); assert.equal(t.action_class, "A0", "lecture seule"); assert.equal(t.input_schema.type, "object"); assert.equal(t.input_schema.additionalProperties, false);
      for (const s of [t.input_schema, t.output_schema]) walk(s, (x) => { for (const k of Object.keys(x)) assert.ok(KEYWORDS.has(k), `${t.key} : mot-clé ${k} hors du sous-ensemble commun`); });
    }
  });
  it("n'expose aucun outil d'écriture", () => { for (const t of catalogue()) assert.doesNotMatch(t.key, /apply|publish|write|send|update|delete|create/); });
  it("retrouve un outil par son nom court ou complet, jamais une propriété héritée", () => {
    assert.equal(toolKey("position"), "rms.position"); assert.equal(toolKey("rms.position"), "rms.position");
    for (const k of ["constructor", "__proto__", "toString", "", "rms.", "rms.publish"]) assert.equal(toolKey(k), null);
  });
  it("valide les entrées sans conversion", () => {
    const s = catalogue().find((t) => t.key === "rms.landing")!.input_schema;
    assert.deepEqual(validateSchema(s, { year: 2027, month: 2 }), []);
    for (const bad of [{}, { year: "2027" }, { year: 2027.5 }, { year: 2027, month: 13 }, { year: 2027, hotel_id: "autre" }, null, []]) assert.ok(validateSchema(s, bad).length > 0, JSON.stringify(bad));
    assert.deepEqual(validateSchema({ "x-nullable": "number" }, null), []);
    assert.equal(validateSchema({ "x-nullable": "number" }, "5").length, 1);
  });
});

const night = (date: string, rooms: number | null, revenue: number | null, ly: { rooms: number; revenue: number | null; capacity: number } | null = null, same: number | null = null) =>
  ({ date, capacity: 10, rooms, revenue, pickup1: null, pickup7: rooms, pickup30: null, pickupRevenue7: null, lastYear: ly, lastYearSameLead: same === null ? null : { rooms: same } });
describe("assistant : agrégats de période", () => {
  it("compare les mêmes nuits des deux côtés", () => {
    const s = summarizeNights([night("2027-01-01", 5, 500, { rooms: 4, revenue: 400, capacity: 10 }), night("2027-01-02", 10, 2000), night("2027-01-03", null, null, { rooms: 9, revenue: 900, capacity: 10 })]);
    assert.deepEqual([s.nights, s.known, s.compared], [3, 2, 1]);
    assert.equal(s.current?.occupancyPct, 75);
    assert.equal(s.variation.occupancyPoints, 10); assert.equal(s.variation.revenuePct, 25);
  });
  it("aucune nuit connue : null, jamais zéro", () => { const s = summarizeNights([night("2027-01-01", null, null)]); assert.equal(s.current, null); assert.equal(s.variation.revenuePct, null); assert.deepEqual(sumKnown([null, null]), { total: null, known: 0 }); });
  it("plus de chambres vendues que vendables : aucun total trompeur", () => { const s = summarizeNights([night("2027-01-01", 11, 500)]); assert.equal(s.oversold, 1); assert.equal(s.current, null); });
  it("l'avance ne porte que sur les nuits comparables", () => {
    const p = summarizePace([night("2027-01-01", 5, 1, null, 8), night("2027-01-02", 9, 1)]);
    assert.deepEqual([p.compared, p.rooms, p.reference, p.roomsDelta], [1, 5, 8, -3]);
    assert.equal(summarizePace([night("2027-01-02", 9, 1)]).roomsDelta, null);
  });
  it("classe à égalité par date", () => assert.deepEqual(rankBy([{ date: "b", v: 1 }, { date: "a", v: 1 }, { date: "c", v: null }], (x) => x.v, "asc", 5).map((x) => x.date), ["a", "b"]));
});
