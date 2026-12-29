import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { HttpError } from "./auth.js";
import { log, nowIso, payments, users, type Payment, type User } from "./db.js";
import { env } from "./env.js";
import { queueQuietly } from "./mail.js";
import { getSecret, getSettings } from "./settings.js";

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
  queueQuietly("paid:" + id, { kind: "account", to: p.email, subject: "Payment received, your access is on", lines: [`Thank you. Your ${p.plan_name} plan runs until ${u?.access_until?.slice(0, 10)}.`, `Paid: ${p.currency === "NGN" ? "₦" : "$"}${p.amount}. Reference: ${p.id}.`], button: { text: "Open today's picks", url: env.SITE_URL + "/app" } });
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

export async function manualPayment(u: User, b: { plan_id: string; method: "bank" | "crypto"; sender: string; reference: string; network?: string; proof?: string }): Promise<Payment> {
  const { s, plan } = await planFor(b.plan_id);
  if (b.method === "bank" && !s.bank.enabled) throw new HttpError(400, "Bank transfer is not available right now");
  if (b.method === "crypto" && !s.wallets.some((w) => w.asset + "-" + w.network === b.network)) throw new HttpError(400, "Pick one of the listed wallets");
  if (await payments.countDocuments({ user_id: u.id, status: "review" })) throw new HttpError(409, "You already have a payment waiting for approval");
  if (b.method === "crypto" && await payments.countDocuments({ method: "crypto", reference: b.reference, status: { $ne: "rejected" } })) throw new HttpError(409, "That transaction was already submitted");
  const p = row(u, plan, { method: b.method, currency: b.method === "bank" ? "NGN" : "USD", amount: b.method === "bank" ? plan.ngn : plan.usd, status: "review", sender: b.sender, reference: b.reference, network: b.network, proof: b.proof });
  await payments.insertOne({ ...p });
  if (env.ADMIN_EMAIL) queueQuietly("check:" + p.id, { kind: "account", to: env.ADMIN_EMAIL, subject: "New payment to check", lines: [`${u.email} sent ${p.currency} ${p.amount} by ${p.method}. Reference: ${p.reference}`], button: { text: "Open payments", url: env.SITE_URL + "/admin/payments" } });
  queueQuietly("sent:" + p.id, { kind: "account", to: u.email, subject: "We are checking your payment", lines: [`We got your note for ${p.currency === "NGN" ? "₦" : "$"}${p.amount}. You get another email as soon as your access is on.`] });
  return p;
}

// ------------------------------------------------- Bachs (same gateway as XauCloud)
const validKey = (k: string) => (env.DEV ? /^sk_sandbox_\S+$/ : /^sk_live_\S+$/).test(k);
export async function bachsReady(): Promise<boolean> { return (await getSettings()).bachs_enabled && validKey(await getSecret("bachs_api")) && !!(await getSecret("bachs_webhook")); }
async function bachs(path: string, body?: object, idem?: string): Promise<Record<string, unknown>> {
  const k = await getSecret("bachs_api");
  if (!validKey(k)) throw new HttpError(400, "Card payment is not set up yet");
  const base = k.startsWith("sk_live_") ? "https://api.bachs.io" : "https://sandbox-api.bachs.io";
  const r = await fetch(base + "/v1" + path, { method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { Authorization: "Bearer " + k, "Content-Type": "application/json", ...(idem ? { "Idempotency-Key": idem } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!r.ok) { console.warn("bachs", path, r.status); throw new HttpError(502, `The payment provider refused the request (${r.status})`); }
  return (await r.json()) as Record<string, unknown>;
}
export async function bachsTest(): Promise<void> { await bachs("/payments?limit=1"); }
export async function startBachs(u: User, planId: string): Promise<{ url: string; id: string }> {
  if (!(await bachsReady())) throw new HttpError(400, "Card payment is not set up yet");
  const { plan } = await planFor(planId);
  const p = row(u, plan, { method: "bachs", currency: "USD", amount: plan.usd, status: "pending" });
  const back = env.SITE_URL + "/app/plan?ref=" + p.id;
  const c = await bachs("/checkout-sessions", { pricing: { currency: "USD", amount: plan.usd.toFixed(2) }, reference: p.id, customer: { email: u.email, name: u.name }, metadata: { product: "ClaudeOdds " + plan.name }, success_url: back, cancel_url: back }, p.id);
  const url = new URL(String(c["checkout_url"] ?? "")), cid = String(c["checkout_id"] ?? "");
  if (!["https://checkout.bachs.io", "https://sandbox-checkout.bachs.io"].includes(url.origin) || !/^chk_[\w-]{1,128}$/.test(cid)) throw new HttpError(502, "The payment provider sent an unexpected reply");
  await payments.insertOne({ ...p, checkout_id: cid, checkout_url: url.toString() });
  return { url: url.toString(), id: p.id };
}
export const cents = (v: unknown): number => (typeof v === "string" && /^\d{1,9}(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : -1);
/** Always asks Bachs directly. A webhook or a return link alone never unlocks anything. */
export async function confirmBachs(p: Payment): Promise<boolean> {
  if (p.status === "paid") return true;
  if (!p.checkout_id) return false;
  const c = await bachs("/checkout-sessions/" + encodeURIComponent(p.checkout_id));
  const ok = c["checkout_id"] === p.checkout_id && c["reference"] === p.id && c["status"] === "completed" && c["payment_status"] === "succeeded" && c["currency"] === "USD" && cents(c["amount"]) === Math.round(p.amount * 100);
  if (ok) await fulfil(p.id, "bachs");
  return ok;
}
export function webhookOk(raw: Buffer | undefined, headers: Record<string, unknown>, secret: string, now = Date.now()): boolean {
  if (!raw || !secret) return false;
  const v2 = headers["x-bachs-signature-v2"], parts = typeof v2 === "string" ? v2.split(",").map((s) => s.trim()) : [];
  const ts = parts.length ? parts.find((s) => s.startsWith("t="))?.slice(2) : headers["x-bachs-timestamp"];
  const sigs = parts.length ? parts.filter((s) => s.startsWith("v1=")).map((s) => s.slice(3)) : [headers["x-bachs-signature"]];
  if (typeof ts !== "string" || !/^\d{1,12}$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > 300) return false;
  const want = createHmac("sha256", secret).update(ts + ".").update(raw).digest();
  return sigs.some((s) => typeof s === "string" && /^[a-f0-9]{64}$/i.test(s) && timingSafeEqual(want, Buffer.from(s, "hex")));
}
