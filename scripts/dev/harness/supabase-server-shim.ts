// Remplace npm:@supabase/server en local : la passerelle a déjà vérifié la signature du jeton.
import { createClient } from "npm:@supabase/supabase-js@2";
// deno-lint-ignore no-explicit-any
export function withSupabase(_o: unknown, handler: (req: Request, ctx: any) => Promise<Response>) {
  return (req: Request) => {
    const authorization = req.headers.get("authorization") ?? "";
    const claims = JSON.parse(atob(authorization.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, "local", { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
    return handler(req, { supabase, userClaims: { id: claims.sub, ...claims }, jwtClaims: claims });
  };
}
