/** Table de routage des modules : /hotels/{id}/{préfixe}/… et /org/{préfixe}/… */
import type { HotelContext, HotelModule, ModuleResult, OrgContext, OrgModule } from "./types.ts";
import { forecastingModule } from "./forecasting.ts";
import { strategiesModule } from "./strategies.ts";
import { restrictionsModule } from "./restrictions.ts";
import { rateCalendarModule } from "./rateCalendar.ts";
import { ratePlansModule } from "./ratePlans.ts";
import { groupsModule } from "./groups.ts";
import { budgetsModule } from "./budgets.ts";
import { portfolioModule } from "./portfolio.ts";
import { alertsModule } from "./alerts.ts";
import { meetingsModule } from "./meetings.ts";
import { automationModule } from "./automation.ts";
import { assistantModule } from "./assistant.ts";
import { compsetModule } from "./compset.ts";
import { connectorsModule } from "./connectors.ts";
import { adminModule } from "./admin.ts";
import { bookingScreeningModule } from "./bookingScreening.ts";
import { commandCenterModule } from "./commandCenter.ts";

const HOTEL_MODULES: Record<string, HotelModule> = {
  "command-center": commandCenterModule,
  "forecasting": forecastingModule,
  "strategies": strategiesModule,
  "restrictions": restrictionsModule,
  "rate-calendar": rateCalendarModule,
  "rate-plans": ratePlansModule,
  "groups": groupsModule,
  "budgets": budgetsModule,
  "alerts": alertsModule,
  "booking-screening": bookingScreeningModule,
  "meetings": meetingsModule,
  "automation": automationModule,
  "assistant": assistantModule,
  "compset": compsetModule,
  "connectors": connectorsModule,
};
const ORG_MODULES: Record<string, OrgModule> = { portfolio: portfolioModule, admin: adminModule };

const split = (path: string): [string, string] => {
  const i = path.indexOf("/");
  return i < 0 ? [path, ""] : [path.slice(0, i), path.slice(i + 1)];
};
const own = <T>(table: Record<string, T>, key: string): T | null => Object.hasOwn(table, key) ? table[key] : null;

export async function dispatchHotelModule(path: string, ctx: Omit<HotelContext, "path">): Promise<ModuleResult | null> {
  const [prefix, rest] = split(path);
  const module = own(HOTEL_MODULES, prefix);
  return module ? await module({ ...ctx, path: rest }) : null;
}
export async function dispatchOrgModule(path: string, ctx: Omit<OrgContext, "path">): Promise<ModuleResult | null> {
  const [prefix, rest] = split(path);
  const module = own(ORG_MODULES, prefix);
  return module ? await module({ ...ctx, path: rest }) : null;
}
