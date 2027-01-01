import { MongoClient, type Collection, type Document } from "mongodb";
import { env } from "./env.js";

const discover = env.MONGO_URL.startsWith("mongodb+srv:") || /[?&]replicaSet=/i.test(env.MONGO_URL);
/** Hosting panels often keep only one line, so base64 and a written-out \n both work. */
export function pem(v: string): string {
  const t = (v.includes("BEGIN CERTIFICATE") ? v : Buffer.from(v, "base64").toString("utf8")).replace(/\\n/g, "\n").trim();
  if (!/^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----$/.test(t)) throw new Error("MONGO_CA is not a certificate. Paste ca.pem, or the same file in base64.");
  return t + "\n";
}
if (!env.DEV && !env.MONGO_CA && !/^mongodb\+srv:|[?&](tls|ssl)=true/i.test(env.MONGO_URL) && !/@?(127\.0\.0\.1|localhost)[:/]/.test(env.MONGO_URL)) console.warn("MONGO_URL has no tls=true: people's data would cross the internet unprotected. See LAUNCH.md.");
const client = new MongoClient(env.MONGO_URL, { ...(env.MONGO_CA ? { tls: true, ca: pem(env.MONGO_CA) } : {}), serverSelectionTimeoutMS: 10000, ignoreUndefined: true, ...(discover ? {} : { directConnection: true }) });
export const db = client.db(env.DB_NAME);

export interface Notify { picks: boolean; results: boolean; mail_picks?: boolean; mail_week?: boolean }
export interface User {
  id: string; email: string; email_key: string; name: string; password_hash: string; role: "user" | "admin";
  created_at: string; access_until: string | null; plan: "trial" | "paid" | "none"; session: number; disabled?: boolean;
  device?: string; ref_code: string; referred_by?: string | null; credited: string[]; notify: Notify; bookmaker?: "sportybet" | "stake" | null; mailed?: Record<string, string>; seen_on?: string[];
  stake_limit?: number | null; country?: string; last_seen?: string; reset?: { hash: string; until: string; tries: number } | null;
}
export interface Payment {
  id: string; user_id: string; email: string; plan_id: string; plan_name: string; days: number; method: "bank" | "crypto"; currency: "NGN" | "USD"; amount: number;
  /** pending: waiting for the buyer. review: the buyer says it is sent. The rest are closed. */
  status: "pending" | "review" | "paid" | "rejected" | "expired" | "cancelled"; created_at: string; updated_at: string; expires_at?: string; submitted_at?: string;
  /** Where the buyer was told to send it. */
  to?: Record<string, string>; sender?: string; tx?: string; note?: string; country?: string; checked_by?: string; done?: boolean;
}
export const users = db.collection<User>("users");
export const payments = db.collection<Payment>("payments");
export const matches: Collection<Document> = db.collection("matches");
export const picks: Collection<Document> = db.collection("picks");
export const slips: Collection<Document> = db.collection("slips");
export const bets: Collection<Document> = db.collection("bets");
export const chats: Collection<Document> = db.collection("chats");
export const kv = db.collection<Document & { _id: string }>("kv");
export const pushSubs: Collection<Document> = db.collection("push_subs");
export const devices: Collection<Document> = db.collection("devices");
export const mails: Collection<Document> = db.collection("mails");
export const posts: Collection<Document> = db.collection("posts");
export const audit: Collection<Document> = db.collection("audit");

export async function connect(): Promise<void> {
  await client.connect();
  await Promise.all([
    users.createIndex({ id: 1 }, { unique: true }), users.createIndex({ email: 1 }, { unique: true }), users.createIndex({ ref_code: 1 }), users.createIndex({ device: 1 }, { sparse: true }),
    payments.createIndex({ id: 1 }, { unique: true }), payments.createIndex({ status: 1, created_at: -1 }), payments.createIndex({ user_id: 1, created_at: -1 }), payments.createIndex({ tx: 1 }, { unique: true, partialFilterExpression: { tx: { $type: "string" } } }),
    matches.createIndex({ id: 1 }, { unique: true }), matches.createIndex({ day: 1, kickoff: 1 }), matches.createIndex({ league: 1, kickoff: -1 }), matches.createIndex({ league: 1, slug: 1 }), db.collection("visits").createIndex({ day: 1, kind: 1, name: 1 }, { unique: true }),
    picks.createIndex({ id: 1 }, { unique: true }), picks.createIndex({ day: -1, kind: 1 }), picks.createIndex({ status: 1, kickoff: -1 }),
    slips.createIndex({ id: 1 }, { unique: true }), slips.createIndex({ day: -1 }),
    bets.createIndex({ user_id: 1, created_at: -1 }), bets.createIndex({ status: 1, pick_id: 1 }), chats.createIndex({ user_id: 1, at: 1 }),
    pushSubs.createIndex({ endpoint: 1 }, { unique: true }), audit.createIndex({ at: -1 }), devices.createIndex({ token: 1 }, { unique: true }), devices.createIndex({ user_id: 1 }), mails.createIndex({ key: 1 }, { unique: true }), mails.createIndex({ status: 1, rank: 1, at: 1 }), posts.createIndex({ key: 1 }, { unique: true }), posts.createIndex({ at: -1 }),
  ]);
}
export const close = () => client.close();
export async function getKv<T>(key: string, fallback: T): Promise<T> { const d = await kv.findOne({ _id: key }); return (d?.["value"] as T) ?? fallback; }
export async function setKv(key: string, value: unknown): Promise<void> { await kv.updateOne({ _id: key }, { $set: { value } }, { upsert: true }); }
export const nowIso = () => new Date().toISOString();
/** Calendar day in UTC, which is how picks are grouped for everyone. */
/** A day of games runs from 05:00 to 05:00 UTC, so a late NBA night belongs to the evening it started in. The engine and the apps use the same hour. */
export const DAY_START = 5;
/** Every slip the site shows, in the order it shows them. "safe" is the single Safe of older versions. */
export const SLIP_KEYS = ["safe", "safe2", "safe4", "safe6", "balanced"];
export const slipOrder = (a: Record<string, any>, b: Record<string, any>) => SLIP_KEYS.indexOf(a["key"]) - SLIP_KEYS.indexOf(b["key"]);
export const dayOf = (t = Date.now()) => new Date(t - DAY_START * 3600_000).toISOString().slice(0, 10);
/** Puts everything already saved under the day it now belongs to. Only the grouping moves: the pick, chance, price and result stay as published. */
export async function regroup(): Promise<void> {
  const day = { $dateToString: { date: { $subtract: [{ $toDate: "$kickoff" }, DAY_START * 3600_000] }, format: "%Y-%m-%d" } };
  await Promise.all([matches, picks, slips].map((c) => c.updateMany({ kickoff: { $type: "string" } }, [{ $set: { day } }])));
}
export const log = (who: string, action: string, detail: unknown = null) => audit.insertOne({ at: nowIso(), who, action, detail });
