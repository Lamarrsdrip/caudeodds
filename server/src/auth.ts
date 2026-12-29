import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { FastifyReply, FastifyRequest } from "fastify";
import { env } from "./env.js";
import { getKv, nowIso, users, type User } from "./db.js";

export class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
export const hash = (p: string) => bcrypt.hash(p, 12);
export const check = (p: string, h: string) => bcrypt.compare(p, h);
export const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const token = (n = 24) => randomBytes(n).toString("base64url");

const NAME = { user: "co_session", admin: "co_admin" } as const;
/** Browsers keep the session in a cookie. The phone app gets it back as text and stores it in the phone's keychain. */
export function startSession(reply: FastifyReply, u: User, kind: "user" | "admin"): string {
  const days = kind === "admin" ? 1 : 30, t = jwt.sign({ sub: u.id, kind, v: u.session }, env.JWT_SECRET, { algorithm: "HS256", expiresIn: `${days}d` });
  reply.setCookie(NAME[kind], t,
    { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: "strict", path: "/", maxAge: days * 86400 });
  return t;
}
export const endSession = (reply: FastifyReply, kind: "user" | "admin") => reply.clearCookie(NAME[kind], { path: "/" });

async function read(req: FastifyRequest, kind: "user" | "admin"): Promise<User | null> {
  const bearer = kind === "user" ? /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] : undefined, t = bearer ?? req.cookies[NAME[kind]];
  if (!t) return null;
  try {
    const p = jwt.verify(t, env.JWT_SECRET, { algorithms: ["HS256"] }) as { sub: string; kind: string; v: number };
    if (p.kind !== kind) return null;
    const u = await users.findOne({ id: p.sub }, { projection: { _id: 0 } });
    if (!u || u.disabled || u.session !== p.v || (kind === "admin" && u.role !== "admin")) return null;
    return u;
  } catch (e) {
    if (e instanceof jwt.JsonWebTokenError) return null;
    throw e;
  }
}
export const optionalUser = (req: FastifyRequest) => read(req, "user");
export async function mustUser(req: FastifyRequest): Promise<User> {
  const u = await read(req, "user");
  if (!u) throw new HttpError(401, "Please sign in");
  if (!u.last_seen || Date.now() - Date.parse(u.last_seen) > 600_000) void users.updateOne({ id: u.id }, { $set: { last_seen: nowIso() } }).catch(() => undefined);
  return u;
}
export async function mustAdmin(req: FastifyRequest): Promise<User> {
  const u = await read(req, "admin");
  if (!u) throw new HttpError(401, "Admin sign-in needed");
  return u;
}
export async function mustWorker(req: FastifyRequest): Promise<void> {
  const h = req.headers.authorization ?? "", saved = await getKv<string>("worker_token", "");
  const given = Buffer.from(sha(h.replace(/^Bearer /, ""))), want = Buffer.from(saved || "-".repeat(64));
  if (!saved || given.length !== want.length || !timingSafeEqual(given, want)) throw new HttpError(401, "Worker token not accepted");
}
export const hasAccess = (u: User | null) => !!u && (u.role === "admin" || (!!u.access_until && u.access_until > nowIso()));

const buckets = new Map<string, number[]>();
export function limit(key: string, max: number, seconds: number): void {
  const now = Date.now(), b = (buckets.get(key) ?? []).filter((t) => t > now - seconds * 1000);
  if (b.length >= max) throw new HttpError(429, "Too many tries. Wait a little and try again.");
  b.push(now);
  buckets.set(key, b);
  if (buckets.size > 20_000) for (const [k, v] of buckets) if ((v.at(-1) ?? 0) < now - 3_600_000) buckets.delete(k);
}
/** Rightmost forwarded hop is the one our own proxy saw; the left side can be faked. */
export function ip(req: FastifyRequest): string {
  const f = req.headers["x-forwarded-for"];
  return (typeof f === "string" && f.split(",").map((s) => s.trim()).filter(Boolean).at(-1)) || req.ip;
}
/** One free trial per inbox: gmail dots and +tags all point at the same person. */
export function emailKey(email: string): string {
  const [a = "", d = ""] = email.toLowerCase().split("@");
  const local = a.split("+")[0]!;
  return d === "gmail.com" || d === "googlemail.com" ? local.replace(/\./g, "") + "@gmail.com" : local + "@" + d;
}
