import { randomUUID } from "node:crypto";
import { HttpError } from "./auth.js";
import { log, nowIso, payments, users, type Payment, type User } from "./db.js";
import { env } from "./env.js";
import { queueQuietly } from "./mail.js";
import { payCurrency, price } from "./region.js";
import { getSettings } from "./settings.js";
import { isPaid, openCheckout, openPayments, payReady } from "./xcpay.js";

/** Gives the days once and only once, however many times it is called. */
export async function fulfil(id: string, by: string): Promise<boolean> {
  const p = await payments.findOne({ id });
  if (!p) throw new HttpError(404, "Payment not found");
  const now = nowIso();
  const r = await users.updateOne({ id: p.user_id, credited: { $ne: id } }, [{ $set: {
    credited: { $concatArrays: [{ $ifNull: ["$credited", []] }, [id]] }, plan: "paid",
    access_until: { $dateToString: { date: { $add: [{ $toDate: { $cond: [{ $gt: ["$access_until", now] }, "$access_until", now] } }, p.days * 86_400_000] }, format: "%Y-%m-%dT%H:%M:%S.%LZ" } },
  } }]);
  await payments.updateOne({ id }, { $set: { status: "paid", updated_at: now }, $unset: { proof: "" } });
  if (!r.modifiedCount) return false;
  await log(by, "payment.paid", { id, email: p.email, amount: p.amount, currency: p.currency });
  const u = await users.findOne({ id: p.user_id });
  queueQuietly("paid:" + id, { kind: "account", to: p.email, subject: "Payment received, your access is on", lines: [`Thank you. Your ${p.plan_name} plan runs until ${u?.access_until?.slice(0, 10)}.`, `Paid: ${price(p.amount, p.currency)}. Reference: ${p.id}.`], button: { text: "Open today's picks", url: env.SITE_URL + "/app" } });
  return true;
}

async function planFor(planId: string) {
  const s = await getSettings(), plan = s.plans.find((x) => x.id === planId);
  if (!plan) throw new HttpError(400, "That plan is no longer available");
  return { s, plan };
}
function row(u: User, plan: { id: string; name: string; days: number }, extra: Partial<Payment> & Pick<Payment, "method" | "currency" | "amount" | "status">): Payment {
  return { id: "CO-" + randomUUID().replace(/-/g, "").slice(0, 20).toUpperCase(), user_id: u.id, email: u.email, plan_id: plan.id, plan_name: plan.name, days: plan.days, created_at: nowIso(), updated_at: nowIso(), ...extra };
}

export async function manualPayment(u: User, b: { plan_id: string; method: "bank" | "crypto"; sender: string; reference: string; network?: string; proof?: string }, country = ""): Promise<Payment> {
  const { s, plan } = await planFor(b.plan_id);
  if (await payReady()) throw new HttpError(400, "Use the pay button on this page");
  if (b.method === "bank" && (!s.bank.enabled || payCurrency(country) !== "NGN")) throw new HttpError(400, "Bank transfer is not available right now");
  if (b.method === "crypto" && !s.wallets.some((w) => w.asset + "-" + w.network === b.network)) throw new HttpError(400, "Pick one of the listed wallets");
  if (await payments.countDocuments({ user_id: u.id, status: "review" })) throw new HttpError(409, "You already have a payment waiting for approval");
  if (b.method === "crypto" && await payments.countDocuments({ method: "crypto", reference: b.reference, status: { $ne: "rejected" } })) throw new HttpError(409, "That transaction was already submitted");
  const p = row(u, plan, { method: b.method, currency: b.method === "bank" ? "NGN" : "USD", amount: b.method === "bank" ? plan.ngn : plan.usd, status: "review", sender: b.sender, reference: b.reference, network: b.network, proof: b.proof, country });
  await payments.insertOne({ ...p });
  if (env.ADMIN_EMAIL) queueQuietly("check:" + p.id, { kind: "account", to: env.ADMIN_EMAIL, subject: "New payment to check", lines: [`${u.email} sent ${p.currency} ${p.amount} by ${p.method}. Reference: ${p.reference}`], button: { text: "Open payments", url: env.SITE_URL + "/admin/payments" } });
  queueQuietly("sent:" + p.id, { kind: "account", to: u.email, subject: "We are checking your payment", lines: [`We got your note for ${price(p.amount, p.currency)}. You get another email as soon as your access is on.`] });
  return p;
}

// ------------------------------------------------------- card, bank and crypto through XauCloud Pay
export async function startPayment(u: User, planId: string, country = ""): Promise<{ url: string; id: string }> {
  if (!(await payReady())) throw new HttpError(400, "Payments are not available right now");
  const { plan } = await planFor(planId), currency = payCurrency(country), p = row(u, plan, { method: "xaucloud", currency, amount: currency === "NGN" ? plan.ngn : plan.usd, status: "pending", country });
  await payments.insertOne({ ...p });
  try { const url = await openCheckout(p, u.name); await payments.updateOne({ id: p.id }, { $set: { checkout_url: url } }); return { url, id: p.id }; }
  catch (e) { await payments.deleteOne({ id: p.id, status: "pending", checkout_url: { $exists: false } }); throw e; }
}
/** Always asks XauCloud. A webhook or a return link alone never unlocks anything. */
export async function confirmPayment(p: Payment): Promise<boolean> {
  if (p.status === "paid") return true;
  if (p.method !== "xaucloud") return false;
  const { paid, over } = await isPaid(p);
  if (paid) await fulfil(p.id, "xaucloud pay");
  else await payments.updateOne({ id: p.id, status: "pending" }, { $set: { updated_at: nowIso(), ...(over ? { status: "expired" as const } : {}) } });
  return paid;
}
/** Every five minutes, in case a message from XauCloud got lost. */
export async function checkOpenPayments(): Promise<void> { if (await payReady()) for (const p of await openPayments()) await confirmPayment(p).catch(() => undefined); }
