/**
 * Exécution SIMULÉE d'un lot de changements : contrôle, écriture sur un canal fictif, relecture,
 * rapprochement et retour arrière. Pur : le canal est une table en mémoire fournie par l'appelant.
 */
import { evaluateGuardrails, type GuardrailContext, type Guardrails, type ProposedChange, type RuleResult } from "./automationGuardrails.ts";

export type SimulatedChannel = Map<string, number>;
export type ChannelFault = "none" | "rejected" | "wrong_value";
export type RunCandidate = { key: string; recommendationId: string; change: Omit<ProposedChange, "channelRate"> };
export type RunItem = {
  key: string; recommendationId: string; previousRate: number | null; proposedRate: number | null;
  outcome: "would_apply" | "blocked" | "unchanged"; rules: RuleResult[]; channelRateAfter: number | null;
  reconciliation: "not_applicable" | "matched" | "mismatch" | "rolled_back";
};
export type SimulatedRun = {
  status: "completed" | "rolled_back"; items: RunItem[]; channel: SimulatedChannel;
  counts: { candidates: number; wouldApply: number; blocked: number; unchanged: number };
  reconciliation: { written: number; matched: number; mismatched: number; rolledBack: number };
};

/** `fault` reproduit un incident sur la première écriture, pour vérifier le rapprochement. */
export function simulateRun(candidates: RunCandidate[], guardrails: Guardrails, ctx: Omit<GuardrailContext, "alreadyAccepted">, before: SimulatedChannel, fault: ChannelFault = "none"): SimulatedRun {
  const channel: SimulatedChannel = new Map(before), items: RunItem[] = [];
  let accepted = 0;
  const seen = new Set<string>();
  // Ordre stable : la limite de volume retient toujours les mêmes propositions.
  for (const c of [...candidates].sort((a, b) => a.change.stayDate.localeCompare(b.change.stayDate) || a.key.localeCompare(b.key))) {
    const channelRate = channel.get(c.key) ?? null, next = c.change.proposedRate;
    const base = { key: c.key, recommendationId: c.recommendationId, previousRate: channelRate, proposedRate: next };
    if (channelRate !== null && next !== null && Math.abs(channelRate - next) <= 0.005) {
      items.push({ ...base, outcome: "unchanged", rules: [], channelRateAfter: channelRate, reconciliation: "not_applicable" });
      continue;
    }
    const decision = evaluateGuardrails({ ...c.change, channelRate }, guardrails, { ...ctx, alreadyAccepted: accepted });
    const allow = decision.allow && !seen.has(c.key);
    seen.add(c.key);
    if (allow) {
      accepted++;
      if (!(fault !== "none" && accepted === 1)) channel.set(c.key, next as number);
      else if (fault === "wrong_value") channel.set(c.key, Math.round((next as number) * 90) / 100);
    }
    items.push({ ...base, outcome: allow ? "would_apply" : "blocked", rules: decision.rules, channelRateAfter: channel.get(c.key) ?? null, reconciliation: "not_applicable" });
  }
  const written = items.filter((i) => i.outcome === "would_apply");
  for (const i of written) i.reconciliation = i.channelRateAfter !== null && Math.abs(i.channelRateAfter - (i.proposedRate as number)) <= 0.005 ? "matched" : "mismatch";
  const mismatched = written.filter((i) => i.reconciliation === "mismatch").length, matched = written.length - mismatched;
  // Au moindre écart de relecture, tout le lot revient aux tarifs d'origine.
  if (mismatched) for (const i of written) {
    channel.set(i.key, i.previousRate as number);
    i.channelRateAfter = i.previousRate;
    if (i.reconciliation === "matched") i.reconciliation = "rolled_back";
  }
  return { status: mismatched ? "rolled_back" : "completed", items, channel,
    counts: { candidates: items.length, wouldApply: written.length, blocked: items.filter((i) => i.outcome === "blocked").length, unchanged: items.filter((i) => i.outcome === "unchanged").length },
    reconciliation: { written: written.length, matched, mismatched, rolledBack: mismatched ? written.length : 0 } };
}

export type RestoreItem = { key: string; from: number | null; to: number | null; outcome: "restored" | "restore_conflict" };
/** Retour arrière : ne restaure un tarif que si le canal porte encore celui écrit par l'exécution. */
export function rollbackRun(applied: Array<{ key: string; previousRate: number | null; proposedRate: number | null }>, before: SimulatedChannel): { channel: SimulatedChannel; items: RestoreItem[]; status: "rolled_back" | "rollback_partial" } {
  const channel: SimulatedChannel = new Map(before);
  const items = applied.map((a): RestoreItem => {
    const now = channel.get(a.key) ?? null;
    const same = now !== null && a.proposedRate !== null && a.previousRate !== null && Math.abs(now - a.proposedRate) <= 0.005;
    if (same) channel.set(a.key, a.previousRate as number);
    return { key: a.key, from: now, to: a.previousRate, outcome: same ? "restored" : "restore_conflict" };
  });
  return { channel, items, status: items.some((i) => i.outcome === "restore_conflict") ? "rollback_partial" : "rolled_back" };
}
