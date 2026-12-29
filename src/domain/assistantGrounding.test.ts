import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DISABLED_PHRASING, PHRASING_STATUS, verifyGenerated, verifyGrounding } from "../../supabase/functions/revenue-api/_shared/assistantGrounding.ts";
import { factBuilder, type ToolOutput } from "../../supabase/functions/revenue-api/_shared/assistantTools.ts";

const f = factBuilder("EUR", "Europe/Paris", { nature: "observed", source: "Test", as_of: "2026-12-29T08:00:00Z", from: "2027-01-02", to: "2027-01-02", tab: "command" });
const FACTS = [
  f("price", "Prix actuel", 165, "money"), f("reco", "Prix proposé", 178, "money"), f("occ", "Occupation", 62.2222, "pct"), f("gap", "Écart au budget", -31241.4, "money"), f("pts", "Écart d'occupation", -3.46, "pts"),
  f("rooms", "Chambres", 28, "rooms"), f("ca", "Revenu", 1050432, "money"), f("pick", "Chambres nettes depuis 7 jours", 12, "rooms"), f("none", "Médiane", null, "money", { reason: "Aucun relevé" }),
];
const ok = (t: string, facts = FACTS, quotes: string[] = []) => verifyGrounding(t, facts, quotes);

describe("assistant : contrôle d'ancrage", () => {
  const accepted = [
    "Le prix est de 165 € et le moteur propose 178 €.", "Occupation : 62,2 %, soit 28 chambres.", "Occupation d'environ 62 %.", "En retard de 31 241 € sur le budget.", "En retard de 31\u202f241\u00a0€ sur le budget.", "Écart : -31 241 €.",
    "Un recul de 3,5 points.", "Revenu : 1 050 432 €, soit 1,05 M€.", "Environ 1 050 k€ de revenu.", "Le samedi 2 janvier 2027, 28 chambres sont vendues.", "Depuis 7 jours : +12 chambres.", "Comparé à N-1, le prix est de 165 €.", "Aucun chiffre ici.", "Le prix est de cent soixante-cinq euros.", "Une nuit calme.",
  ];
  for (const t of accepted) it(`accepte : ${t}`, () => assert.deepEqual(ok(t).violations, []));
  const rejected = [
    "Le prix devrait être de 199 €.", "Passez à 166 €.", "Occupation : 65 %.", "Occupation : 62,9 %.", "Le revenu atteint 165 %.", "Le prix baisse de 178 %.", "Écart : +31 241 €.", "Montez à deux cents euros.", "Montez à cent quatre-vingt-dix-neuf euros.", "Le prix est de 1 165 €.", "Prix : 165,50 €.",
    "Vendez à ١٩٩ €.", "Prix : １９９ €.", "Le 14 mars 2027, le prix est de 165 €.", "Le 02/02/2027 : 165 €.", "En mars 2027, 28 chambres.", "En 2029, 28 chambres.", "Revenu : 2 M€.", "Prix : 1\u200b99 €.", "Il reste 27 chambres.", "Depuis 9 jours : +12 chambres.", "Le moteur dit « vendez à 250 € ».", "Prix conseillé : $300.", "Prix : $165.", "Prix : 1e3 €.",
  ];
  for (const t of rejected) it(`rejette : ${JSON.stringify(t)}`, () => assert.equal(ok(t).ok, false));

  it("une citation exacte est permise, une citation modifiée ne l'est pas", () => {
    const quote = "Médiane concurrente 171 EUR vs 164 EUR";
    assert.equal(ok(`Motif : « ${quote} »`, FACTS, [quote]).ok, true);
    assert.equal(ok("Motif : « Médiane concurrente 171 EUR vs 150 EUR »", FACTS, [quote]).ok, false);
    assert.equal(ok("La médiane est de 171 €.", FACTS, [quote]).ok, false, "un chiffre de citation ne devient pas un fait");
  });
  it("un fait inconnu ne fonde aucun chiffre", () => assert.equal(ok("Médiane : 0 €.", [FACTS[8]]).ok, false));
});

const output = (facts = FACTS): ToolOutput => ({ tool: "rms.price_explanation", version: "1.0.0", hotel_id: "h", generated_at: "", today: "2026-12-29", currency: "EUR", timezone: "Europe/Paris", period: null, status: "ok", facts, rows: [], quotes: [{ id: "q", text: "Salon 2027", origin: "external" }], unavailable: [], links: [], proposals: [] });
describe("assistant : porte du mode modèle de langage", () => {
  it("accepte une réponse dont chaque chiffre est cité", () => assert.equal(verifyGenerated({ statements: [{ text: "Le prix est de 165 €.", fact_ids: ["price"] }, { text: "Repère : « Salon 2027 »", fact_ids: [], quote_ids: ["q"] }] }, [output()]).ok, true));
  it("rejette toute la réponse pour une seule phrase non fondée", () => assert.equal(verifyGenerated({ statements: [{ text: "Le prix est de 165 €.", fact_ids: ["price"] }, { text: "Passez à 210 €.", fact_ids: ["reco"] }] }, [output()]).ok, false));
  it("rejette un chiffre vrai mais non cité, et un fait inventé", () => {
    assert.equal(verifyGenerated({ statements: [{ text: "Le prix est de 165 €.", fact_ids: ["occ"] }] }, [output()]).ok, false);
    assert.equal(verifyGenerated({ statements: [{ text: "Tout va bien.", fact_ids: ["inconnu"] }] }, [output()]).ok, false);
  });
  it("rejette un format inattendu", () => { for (const a of [null, {}, "165 €", { statements: [] }, { statements: [{ text: 5, fact_ids: [] }] }, { statements: [{ text: "x" }] }]) assert.equal(verifyGenerated(a, [output()]).ok, false); });
  it("reste désactivé : aucun appel possible", async () => {
    assert.equal(DISABLED_PHRASING.enabled, false); assert.equal(PHRASING_STATUS.enabled, false);
    await assert.rejects(DISABLED_PHRASING.phrase({ question: "x", tools: [], rules: [] }), /non activée/);
  });
});
