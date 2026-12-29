import { isIsoDate, ko, ok, type HotelModule } from "./types.ts";
import { loadDemandForecast, loadNightlyPosition } from "./lib/nightly.ts";

export const commandCenterModule: HotelModule = async (ctx) => {
  if (ctx.method !== "GET") return null;
  const from = ctx.searchParams.get("from"), to = ctx.searchParams.get("to");
  if (!isIsoDate(from) || !isIsoDate(to)) return ko("Paramètres from et to obligatoires");
  if (ctx.path === "nightly") {
    const r = await loadNightlyPosition(ctx, from, to, { withExpected: true });
    return r.ok ? ok({ data: r.value }) : r.result;
  }
  if (ctx.path === "forecast") {
    const r = await loadDemandForecast(ctx, from, to);
    return r.ok ? ok({ data: r.value }) : r.result;
  }
  return null;
};
