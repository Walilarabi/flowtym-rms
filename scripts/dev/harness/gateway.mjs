// Passerelle locale qui imite l'URL d'un projet Supabase : /auth/v1, /rest/v1, /functions/v1.
// Développement et tests uniquement. Tout mot de passe est accepté pour les comptes synthétiques ;
// le mot de passe « mfa » délivre une session AAL2 (double authentification simulée).
// Second facteur SIMULÉ : aucun calcul TOTP, le seul code accepté est 123456, et les facteurs
// vivent en mémoire (perdus au redémarrage). Rien de ceci n'existe hors du banc local.
import { createHmac, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import http from "node:http";

const { GATEWAY_PORT, REST_PORT, FUNCTIONS_PORT, JWT_SECRET, FLOWTYM_DEV_DB } = process.env;
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const sign = (claims) => {
  const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}`;
  return `${head}.${createHmac("sha256", JWT_SECRET).update(head).digest("base64url")}`;
};
const verify = (token) => {
  const [h, p, s] = (token ?? "").split(".");
  if (!s || createHmac("sha256", JWT_SECRET).update(`${h}.${p}`).digest("base64url") !== s) return null;
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  return claims.exp > Date.now() / 1000 ? claims : null;
};
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
const send = (res, status, body) => { res.writeHead(status, { ...cors, "content-type": "application/json" }); res.end(body === null ? "" : JSON.stringify(body)); };
const findUser = (field, value) => {
  if (!/^[\w.@+-]+$/.test(value ?? "")) return null;
  const out = execFileSync("psql", ["-At", "-d", FLOWTYM_DEV_DB, "-c", `select row_to_json(u) from auth.users u where ${field}='${value}'`], { encoding: "utf8" }).trim();
  return out ? JSON.parse(out) : null;
};
const FAKE_CODE = "123456";
const factors = new Map(); // id utilisateur -> [{ id, friendly_name, factor_type, status, challenges }]
const publicFactor = ({ challenges: _c, ...f }) => f;
const userBody = (u, aal) => ({ id: u.id, aud: "authenticated", role: "authenticated", email: u.email, app_metadata: { provider: "email" }, user_metadata: {}, factors: factors.get(u.id)?.length ? factors.get(u.id).map(publicFactor) : aal === "aal2" ? [{ id: u.id, friendly_name: "Facteur simulé", factor_type: "totp", status: "verified", created_at: "2026-01-01T00:00:00Z" }] : [], created_at: "2026-01-01T00:00:00Z" });
const session = (u, aal) => {
  const exp = Math.floor(Date.now() / 1000) + 8 * 3600;
  const access_token = sign({ sub: u.id, email: u.email, role: "authenticated", aud: "authenticated", aal, amr: [{ method: "password" }], session_id: randomUUID(), exp });
  return { access_token, token_type: "bearer", expires_in: 28800, expires_at: exp, refresh_token: `${aal}:${u.email}`, user: userBody(u, aal) };
};
// Mêmes chemins et codes d'erreur que Supabase Auth (POST /factors, /factors/{id}/challenge, /verify, DELETE).
function handleFactors(req, res, [, id, step], body, u, claims) {
  const mine = factors.get(u.id) ?? [];
  if (req.method === "POST" && !id) {
    // Comme Supabase : ajouter un facteur quand un autre est vérifié exige une session AAL2.
    if (mine.some((f) => f.status === "verified") && claims.aal !== "aal2") return send(res, 403, { error_code: "insufficient_aal", msg: "AAL2 required to enroll a new factor" });
    if (mine.some((f) => f.friendly_name === (body.friendly_name ?? ""))) return send(res, 422, { error_code: "mfa_factor_name_conflict", msg: "A factor with the friendly name already exists" });
    const f = { id: randomUUID(), friendly_name: body.friendly_name ?? "", factor_type: "totp", status: "unverified", created_at: new Date().toISOString(), updated_at: new Date().toISOString(), challenges: new Set() };
    factors.set(u.id, [...mine, f]);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#fff"/><text x="100" y="92" text-anchor="middle" font-family="sans-serif" font-size="15">Banc local</text><text x="100" y="118" text-anchor="middle" font-family="sans-serif" font-size="15">code ${FAKE_CODE}</text></svg>`;
    return send(res, 200, { id: f.id, type: "totp", friendly_name: f.friendly_name, totp: { qr_code: svg, secret: "LOCALTESTSECRET", uri: `otpauth://totp/local:${u.email}?secret=LOCALTESTSECRET` } });
  }
  const f = mine.find((x) => x.id === id);
  if (!f) return send(res, 404, { error_code: "mfa_factor_not_found", msg: "Factor not found" });
  if (req.method === "DELETE" && !step) {
    if (f.status === "verified" && claims.aal !== "aal2") return send(res, 403, { error_code: "insufficient_aal", msg: "AAL2 required to unenroll verified factor" });
    factors.set(u.id, mine.filter((x) => x !== f));
    return send(res, 200, { id: f.id });
  }
  if (req.method === "POST" && step === "challenge") {
    const c = randomUUID(); f.challenges.add(c);
    return send(res, 200, { id: c, type: "totp", expires_at: Math.floor(Date.now() / 1000) + 300 });
  }
  if (req.method === "POST" && step === "verify") {
    if (!f.challenges.delete(body.challenge_id)) return send(res, 422, { error_code: "mfa_challenge_expired", msg: "Challenge not found or expired" });
    if (body.code !== FAKE_CODE) return send(res, 422, { error_code: "mfa_verification_failed", msg: "Invalid TOTP code entered" });
    f.status = "verified";
    return send(res, 200, session(u, "aal2"));
  }
  return send(res, 404, { msg: "not found" });
}
http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "OPTIONS") return send(res, 200, null);
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks);
    try {
      if (url.pathname.startsWith("/auth/v1/")) {
        const action = url.pathname.slice(9);
        const body = raw.length ? JSON.parse(raw.toString()) : {};
        if (action === "token") {
          const refresh = url.searchParams.get("grant_type") === "refresh_token";
          const [aal, email] = refresh ? String(body.refresh_token).split(":") : [body.password === "mfa" ? "aal2" : "aal1", body.email];
          const u = findUser("email", email);
          return u ? send(res, 200, session(u, aal)) : send(res, 400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
        }
        if (action === "logout") return send(res, 204, null);
        const claims = verify(req.headers.authorization?.replace(/^Bearer /, ""));
        const u = claims && findUser("id", claims.sub);
        if (!u) return send(res, 401, { msg: "invalid JWT" });
        if (action === "factors" || action.startsWith("factors/")) return handleFactors(req, res, action.split("/"), body, u, claims);
        return send(res, 200, userBody(u, claims.aal));
      }
      const rest = url.pathname.startsWith("/rest/v1");
      if (!rest && !url.pathname.startsWith("/functions/v1")) return send(res, 404, { msg: "not found" });
      const headers = { ...req.headers, host: "localhost" };
      delete headers["accept-encoding"];
      // Comme Supabase : une clé publique seule vaut le rôle anon.
      if (!verify(headers.authorization?.replace(/^Bearer /, ""))) delete headers.authorization;
      if (!rest && !headers.authorization) return send(res, 401, { msg: "Missing authorization header" });
      const upstream = http.request({ host: "127.0.0.1", port: rest ? REST_PORT : FUNCTIONS_PORT, method: req.method, path: rest ? req.url.replace("/rest/v1", "") || "/" : req.url, headers }, (up) => {
        res.writeHead(up.statusCode, { ...up.headers, ...cors });
        up.pipe(res);
      });
      upstream.on("error", (e) => send(res, 502, { msg: e.message }));
      upstream.end(raw);
    } catch (e) { send(res, 500, { msg: String(e) }); }
  });
}).listen(Number(GATEWAY_PORT), "127.0.0.1", () => console.log(`passerelle http://127.0.0.1:${GATEWAY_PORT}`));
