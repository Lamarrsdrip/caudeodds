import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import compress from "@fastify/compress";
import cookie from "@fastify/cookie";
import statics from "@fastify/static";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { adminRoutes } from "./routes/admin.js";
import { engineRoutes } from "./routes/engine.js";
import { siteRoutes } from "./routes/site.js";
import { userRoutes } from "./routes/user.js";
import { render } from "./site/kit.js";
import { missing } from "./site/pages.js";
import { startJobs } from "./site/discover.js";
import { hash, HttpError } from "./auth.js";
import { connect, nowIso, users } from "./db.js";
import { env } from "./env.js";

export async function build() {
  const app = Fastify({ trustProxy: false, bodyLimit: 6_000_000, logger: env.DEV ? false : { level: "warn" } });
  // Keep the raw body: payment signatures are checked against the exact bytes.
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body: Buffer, done) => {
    (req as unknown as { rawBody: Buffer }).rawBody = body;
    try { done(null, body.length ? JSON.parse(body.toString("utf8")) : {}); } catch { done(new HttpError(400, "Invalid request")); }
  });
  await app.register(cookie);
  await app.register(compress);
  app.addHook("onSend", async (req, reply) => {
    reply.headers({ "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "strict-origin-when-cross-origin",
      "content-security-policy": "default-src 'self'; img-src 'self' data: https://a.espncdn.com https://img.thesports.com; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" });
    if (!env.DEV) reply.header("strict-transport-security", "max-age=31536000");
    if (req.url.startsWith("/api")) reply.header("cache-control", "no-store");
  });
  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: err.issues[0]?.message ?? "Check the form and try again" });
    const code = err.statusCode ?? 500;
    if (code >= 500 && !(err instanceof HttpError)) console.error(err);
    return reply.code(code).send({ error: code >= 500 && !(err instanceof HttpError) ? "Something went wrong on our side. Try again." : err.message });
  });
  app.get("/api/health", async () => ({ ok: true, at: nowIso() }));
  await app.register(userRoutes);
  await app.register(engineRoutes);
  await app.register(adminRoutes);
  await app.register(siteRoutes);
  const root = fileURLToPath(new URL("../public", import.meta.url));
  if (existsSync(root)) await app.register(statics, { root, index: false, etag: false, lastModified: false, setHeaders: (res, path) => { res.header("cache-control", /[\\/]assets[\\/]/.test(path) ? "public, max-age=31536000, immutable" : "public, max-age=3600"); } });
  // Only the signed-in screens use the app shell. Everything else that is unknown is a real 404.
  // Tagged by what is inside it. The host gives every deploy the same file date and this page is always the same size,
  // so a tag made from those told returning phones that nothing had changed and left them on the old version.
  const html = existsSync(root + "/index.html") ? readFileSync(root + "/index.html", "utf8") : "", tag = `"${createHash("sha256").update(html).digest("base64url").slice(0, 22)}"`;
  const shell = (req: FastifyRequest, reply: FastifyReply) => {
    reply.header("x-robots-tag", "noindex").header("cache-control", "no-cache").header("etag", tag);
    return String(req.headers["if-none-match"] ?? "").replace(/W\//g, "").split(/,\s*/).includes(tag) ? reply.code(304).send() : reply.type("text/html; charset=utf-8").send(html);
  };
  if (html) for (const u of ["/app", "/app/*", "/admin", "/admin/*", "/join", "/login"]) app.get(u, shell);
  app.setNotFoundHandler(async (req, reply) => {
    if (req.method !== "GET" || req.url.startsWith("/api") || /\.\w{2,5}($|\?)/.test(req.url)) return reply.code(404).send({ error: "Not found" });
    const path = req.url.split("?")[0]!;
    // Leading slashes are squeezed to one so this can never send someone to another site.
    if (path.length > 1 && path.endsWith("/")) return reply.redirect("/" + path.replace(/^[\/\\]+|[\/\\]+$/g, ""), 301);
    return reply.code(404).type("text/html; charset=utf-8").send(await render(missing()));
  });
  return app;
}

/** Creates the first admin only. A password changed in the app is never overwritten. */
export async function seedAdmin() {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD || (await users.findOne({ email: env.ADMIN_EMAIL }))) return;
  if (env.ADMIN_PASSWORD.length < 10) throw new Error("ADMIN_PASSWORD must be at least 10 characters");
  await users.insertOne({ id: randomUUID(), email: env.ADMIN_EMAIL, email_key: env.ADMIN_EMAIL, name: "Admin", password_hash: await hash(env.ADMIN_PASSWORD), role: "admin", created_at: nowIso(),
    access_until: null, plan: "none", session: 0, ref_code: randomBytes(4).toString("hex").toUpperCase(), credited: [], notify: { picks: true, results: true } });
}

/** No top-level await: Hostinger's LiteSpeed loader require()s this file, and require() refuses an ESM graph that awaits at the top. */
/** Listens first: Hostinger gives up on an app that has not called listen() within 3 seconds, and reaching the database can take longer. */
async function main() {
  const app = await build();
  await app.listen({ port: env.PORT, host: "0.0.0.0" });
  await connect();
  await seedAdmin();
  startJobs();
  console.log("ClaudeOdds is running on port " + env.PORT);
}

if (process.env["VITEST"] !== "true") main().catch((e) => { console.error(e); process.exit(1); });
