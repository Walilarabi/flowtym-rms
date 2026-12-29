/** Administration de l'organisation : docs/api/admin.md. Les RPC portent les contrôles, ce module les expose. */
import type { ModuleResult, OrgContext, OrgModule } from "./types.ts";
import { activity } from "./admin/activity.ts";
import { hotels, onboarding } from "./admin/hotels.ts";
import { invitations, me, members, organizations } from "./admin/people.ts";
import { plan } from "./admin/plan.ts";
import { privacy } from "./admin/privacy.ts";

type Handler = (ctx: OrgContext, action: string) => Promise<ModuleResult | null>;
const ROUTES: Record<string, Handler> = {
  me: async (ctx, action) => action || ctx.method !== "GET" ? null : await me(ctx),
  organizations: async (ctx, action) => action ? null : await organizations(ctx),
  members, invitations, hotels, onboarding, plan, activity, privacy,
};

export const adminModule: OrgModule = async (ctx) => {
  const [resource, action = "", ...rest] = ctx.path.split("/");
  return rest.length || !Object.hasOwn(ROUTES, resource) ? null : await ROUTES[resource](ctx, action);
};
