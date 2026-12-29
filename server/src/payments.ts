import { randomInt } from "node:crypto";
import { HttpError } from "./auth.js";
import { log, nowIso, payments, users, type Payment, type User } from "./db.js";
import { env } from "./env.js";
import { queueQuietly } from "./mail.js";
import { payCurrency, price } from "./region.js";
import { getSettings, type Settings } from "./settings.js";

// ClaudeOdds takes its own payments, confirmed by hand, the way XauCloud does it:
//   1. the buyer picks a way to pay and gets an order: exact amount, where to send it, 30 minutes
//   2. they send it and tell us: the sender's name for a bank transfer, the transaction hash for crypto
//   3. the owner checks and approves, and the days are added once
// Naira buyers see bank transfer and crypto, everyone else crypto. A card can later be one more way in `waysFor`.
export const MINUTES = 30;
/** After the timer an order can still be reported for a day, so nobody who paid late is stuck. */
const LATE_HOURS = 24;
const NETWORK: Record<string, string> = { TRC20: "TRON (TRC20)", ERC20: "Ethereum (ERC20)" };

export interface Way { id: string; method: "bank" | "crypto"; name: string; asset?: string; network?: string }
export function waysFor(s: Settings, country: string): Way[] {
  const bank = payCurrency(country) === "NGN" && s.bank.enabled && s.bank.account_number && s.bank.bank_name;
  const coins = s.wallets.filter((w, i, all) => all.findIndex((x) => x.asset === w.asset && x.network === w.network) === i).sort((a, b) => Number(a.network !== "TRC20") - Number(b.network !== "TRC20") || Number(a.asset !== "USDT") - Number(b.asset !== "USDT"));
  return [...(bank ? [{ id: "bank", method: "bank" as const, name: "Bank transfer" }] : []), ...coins.map((w) => ({ id: `${w.asset}-${w.network}`, method: "crypto" as const, name: w.asset, asset: w.asset, network: NETWORK[w.network]! }))];
}

/** Short enough to type into a bank app. No letters that look like numbers. */
const code = () => "CO-" + Array.from({ length: 8 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[randomInt(31)]).join("");
const sum = (p: Payment) => (p.method === "bank" ? price(p.amount, p.currency) : `${p.amount} ${p.to?.["asset"]}`);
export const shownOrder = (p: Payment) => ({ id: p.id, method: p.method, status: p.status, plan_name: p.plan_name, days: p.days, amount: sum(p), copy: String(p.amount), to: p.to ?? {}, left: Math.max(0, Math.round((Date.parse(p.expires_at ?? "") - Date.now()) / 1000)) || 0, late: p.status === "pending" && (p.expires_at ?? "") < nowIso(), sent_at: p.submitted_at ?? null, note: p.note ?? null, created_at: p.created_at });

/** The order the buyer is in the middle of, so closing the page or changing phone loses nothing. */
export async function openOrder(u: User): Promise<Payment | null> {
  await payments.updateMany({ user_id: u.id, status: "pending", expires_at: { $lt: new Date(Date.now() - LATE_HOURS * 3600_000).toISOString() } }, { $set: { status: "expired" } });
  return payments.findOne({ user_id: u.id, status: { $in: ["review", "pending"] } }, { sort: { created_at: -1 } });
}

export async function startOrder(u: User, planId: string, wayId: string, country = ""): Promise<Payment> {
  const s = await getSettings(), plan = s.plans.find((x) => x.id === planId), way = waysFor(s, country).find((w) => w.id === wayId);
  if (!plan) throw new HttpError(400, "That plan is no longer available");
  if (!way) throw new HttpError(400, "That way to pay is not available right now");
  if (await payments.countDocuments({ user_id: u.id, status: "review" })) throw new HttpError(409, "We are still checking your last payment");
  const bank = way.method === "bank", wallet = s.wallets.find((w) => `${w.asset}-${w.network}` === wayId), now = nowIso();
  // Tapping twice, or opening a second tab, gives the same order back.
  const same = await payments.findOne({ user_id: u.id, status: "pending", plan_id: plan.id, amount: bank ? plan.ngn : plan.usd, method: way.method, expires_at: { $gt: now }, ...(bank ? { "to.number": s.bank.account_number } : { "to.address": wallet!.address, "to.asset": wallet!.asset, "to.chain": wallet!.network }) });
  if (same) return same;
  await payments.updateMany({ user_id: u.id, status: "pending" }, { $set: { status: "cancelled", updated_at: now } });
  // Amount and address are written into the order. A later change in Settings never changes what this buyer was told.
  const p: Payment = { id: code(), user_id: u.id, email: u.email, plan_id: plan.id, plan_name: plan.name, days: plan.days, method: way.method, currency: bank ? "NGN" : "USD", amount: bank ? plan.ngn : plan.usd, status: "pending", created_at: now, updated_at: now, country,
    expires_at: new Date(Date.now() + MINUTES * 60_000).toISOString(), to: bank ? { bank: s.bank.bank_name, name: s.bank.account_name, number: s.bank.account_number } : { asset: wallet!.asset, network: NETWORK[wallet!.network]!, chain: wallet!.network, address: wallet!.address } };
  await payments.insertOne({ ...p });
  queueQuietly("order:" + p.id, { kind: "account", to: u.email, subject: `How to pay: ${sum(p)}`, lines: [bank ? `Send exactly ${sum(p)} to ${p.to!["bank"]}, account ${p.to!["number"]}, ${p.to!["name"]}. Write ${p.id} as the note.` : `Send exactly ${sum(p)} on ${p.to!["network"]} to ${p.to!["address"]}`, bank ? "Then open the page again and give us the name on the account you paid from." : "Use only that coin and network, or the money can be lost. Then open the page again and paste the transaction hash.", `Order ${p.id}: ${p.plan_name}, ${p.days} days.`], button: { text: "Open my order", url: env.SITE_URL + "/app/plan" } });
  return p;
}

/** People paste the hash or the whole explorer link. Both work. */
export function hashOf(text: string, chain: string): string | null {
  const m = /(?:^|[^0-9a-fA-F])(?:0x)?([0-9a-fA-F]{64})(?![0-9a-fA-F])/.exec(text.trim());
  return m ? (chain === "ERC20" ? "0x" : "") + m[1]!.toLowerCase() : null;
}
export function senderOf(text: string): string | null {
  const n = text.trim().replace(/\s+/g, " ");
  return n.length <= 80 && /^[\p{L}\p{M}0-9 .,'&()-]+$/u.test(n) && (n.match(/\p{L}/gu)?.length ?? 0) >= 2 ? n : null;
}
export async function reportSent(u: User, id: string, text: string): Promise<Payment> {
  const p = await payments.findOne({ id, user_id: u.id });
  if (!p) throw new HttpError(404, "Order not found");
  if (p.status === "review" || p.status === "paid") return p;
  if (p.status !== "pending") throw new HttpError(409, "This order is closed. Start again, or contact support if you already paid.");
  const bank = p.method === "bank", sender = bank ? senderOf(text) : null, tx = bank ? null : hashOf(text, p.to?.["chain"] ?? "");
  if (bank && !sender) throw new HttpError(400, "Enter the name on the account you paid from");
  if (!bank && !tx) throw new HttpError(400, "That is not a transaction hash. It has 64 letters and numbers, and your wallet shows it after you send.");
  const now = nowIso();
  try {
    const r = await payments.updateOne({ id, status: "pending" }, { $set: { status: "review", submitted_at: now, updated_at: now, ...(bank ? { sender: sender! } : { tx: tx! }) } });
    if (!r.modifiedCount) return (await payments.findOne({ id }))!;
  } catch (e) { if ((e as { code?: number }).code === 11000) throw new HttpError(409, `That transaction was already used for another order. If it is yours, contact support with order ${id}.`); throw e; }
  if (env.ADMIN_EMAIL) queueQuietly("check:" + id, { kind: "account", to: env.ADMIN_EMAIL, subject: `Payment to check: ${sum(p)}`, lines: [`${u.email} says they sent ${sum(p)}${bank ? ` from ${sender}` : ` on ${p.to?.["network"]}`}.`, `Order ${id}`, ...(tx ? [`Transaction ${tx}`] : [])], button: { text: "Check and approve", url: env.SITE_URL + "/admin/payments" } });
  queueQuietly("sent:" + id, { kind: "account", to: u.email, subject: "We are checking your payment", lines: [`Thank you. We are checking your ${sum(p)} payment for order ${id}.`, "You get an email as soon as your days are added. You do not need to do anything else."] });
  return (await payments.findOne({ id }))!;
}
export async function cancelOrder(u: User, id: string): Promise<void> { await payments.updateOne({ id, user_id: u.id, status: "pending" }, { $set: { status: "cancelled", updated_at: nowIso() } }); }

/** Gives the days once and only once, however many times it is called. */
export async function fulfil(id: string, by: string): Promise<boolean> {
  const now = nowIso();
  // Marked paid first, so an approve and a reject at the same moment cannot both win.
  const p = await payments.findOneAndUpdate({ id, status: { $nin: ["rejected", "paid"] } }, { $set: { status: "paid", updated_at: now, checked_by: by } }, { returnDocument: "after" }) ?? await payments.findOne({ id });
  if (!p) throw new HttpError(404, "Payment not found");
  if (p.status !== "paid") throw new HttpError(409, "That payment was already rejected");
  const r = await users.updateOne({ id: p.user_id, credited: { $ne: id } }, [{ $set: {
    credited: { $concatArrays: [{ $ifNull: ["$credited", []] }, [id]] }, plan: "paid",
    access_until: { $dateToString: { date: { $add: [{ $toDate: { $cond: [{ $gt: ["$access_until", now] }, "$access_until", now] } }, p.days * 86_400_000] }, format: "%Y-%m-%dT%H:%M:%S.%LZ" } },
  } }]);
  await payments.updateOne({ id }, { $set: { done: true } });
  if (!r.modifiedCount) return false;
  await log(by, "payment.paid", { id, email: p.email, amount: p.amount, currency: p.currency });
  const u = await users.findOne({ id: p.user_id });
  queueQuietly("paid:" + id, { kind: "account", to: p.email, subject: "Payment received, your access is on", lines: [`Thank you. Your ${p.plan_name} plan runs until ${u?.access_until?.slice(0, 10)}.`, `Paid: ${sum(p)}. Order ${id}.`], button: { text: "Open today's picks", url: env.SITE_URL + "/app" } });
  return true;
}
/** If the server stopped between "paid" and adding the days, this adds them. */
export async function finishPaid(): Promise<void> { for (const p of await payments.find({ status: "paid", done: { $ne: true } }).limit(50).toArray()) await fulfil(p.id, p.checked_by ?? "system"); }
export async function reject(id: string, note: string, by: string): Promise<void> {
  // The hash is let go, so a buyer who made a small mistake can use it in a new order.
  const u = await payments.updateOne({ id, status: { $in: ["review", "pending"] } }, { $set: { status: "rejected", note, updated_at: nowIso(), checked_by: by }, $rename: { tx: "old_tx" } });
  if (!u.modifiedCount) throw new HttpError(409, "That payment was already handled");
  const p = (await payments.findOne({ id }))!;
  queueQuietly("rejected:" + id, { kind: "account", to: p.email, subject: "We could not confirm your payment", lines: [note || "We could not find this payment.", `Order ${id}, ${sum(p)}. If you did pay, do not pay again. Reply with your order number and we will look once more.`], button: { text: "Open my plan", url: env.SITE_URL + "/app/plan" } });
  await log(by, "payment.reject", { id, note });
}
