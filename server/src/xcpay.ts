import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "./auth.js";
import { payments, type Payment } from "./db.js";
import { env } from "./env.js";
import { getSecret, getSettings } from "./settings.js";

// Payments are taken by XauCloud Pay. ClaudeOdds asks XauCloud for a checkout, the
// buyer pays there, XauCloud tells us, and we ask XauCloud once more before giving
// any days. ClaudeOdds never holds a card gateway key of its own.
const BASE = env.XAUCLOUD_PAY_URL, CHECKOUTS = "/api/pay/v1/checkouts";
export const HOOK_PATH = "/api/payments/xaucloud/webhook";
const key = async () => env.XAUCLOUD_PAY_SECRET || (await getSecret("xaucloud_pay"));
export async function payReady(): Promise<boolean> { return (await getSettings()).pay_enabled && (await key()).length >= 32; }

export function sign(secret: string, method: string, path: string, body: string, t = Math.floor(Date.now() / 1000)): string { return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${method}.${path}.${body}`).digest("hex")}`; }
export function hookOk(raw: Buffer | undefined, header: unknown, secret: string, now = Date.now()): boolean {
  const m = /^t=(\d{1,12}),v1=([a-f0-9]{64})$/.exec(String(header ?? ""));
  if (!m || !raw || !secret || Math.abs(now / 1000 - Number(m[1])) > 300) return false;
  return timingSafeEqual(Buffer.from(m[2]!, "hex"), createHmac("sha256", secret).update(`${m[1]}.POST.${HOOK_PATH}.`).update(raw).digest());
}
export const hookSecret = key;

async function call(method: "GET" | "POST", path: string, body?: object): Promise<Record<string, any>> {
  const secret = await key(), raw = body ? JSON.stringify(body) : "";
  if (secret.length < 32) throw new HttpError(400, "Add the XauCloud Pay key first");
  let r: Response;
  try { r = await fetch(BASE + path, { method, redirect: "error", signal: AbortSignal.timeout(25_000), headers: { "x-xaucloud-pay-site": "claudeodds", "x-xaucloud-pay-signature": sign(secret, method, path, raw), ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: raw } : {}) }); }
  catch { throw new HttpError(504, "XauCloud Pay did not answer. Try again in a minute."); }
  const j = (await r.json().catch(() => ({}))) as Record<string, any>;
  if (!r.ok) { console.warn("xaucloud pay", path.split("/").slice(0, 5).join("/"), r.status, String(j["error"] ?? "").slice(0, 80)); throw new HttpError(502, r.status === 401 ? "XauCloud Pay refused the key. Check both sites use the same one." : "The payment page could not be opened. Try again in a minute."); }
  return j;
}
/** For the admin page: is the key right, and is XauCloud ready to take payments? */
export async function payTest(): Promise<void> {
  const r = await call("GET", "/api/pay/v1/ping");
  if (r["site"] !== env.SITE_URL) throw new HttpError(400, `XauCloud sends buyers back to ${String(r["site"]).slice(0, 80)}, but this site is ${env.SITE_URL}. Set PUBLIC_SITE_URL here, or XAUCLOUD_PAY_CLAUDEODDS_SITE there.`);
  if (!r["ready"]) throw new HttpError(400, "Connected, but card payments are switched off in XauCloud's admin");
}

export const minor = (p: Pick<Payment, "amount">) => Math.round(p.amount * 100);
export async function openCheckout(p: Payment, name: string): Promise<string> {
  const r = await call("POST", CHECKOUTS, { reference: p.id, currency: p.currency, amount_minor: minor(p), product: p.plan_name, return_url: `${env.SITE_URL}/app/plan?ref=${p.id}`, customer: { email: p.email, name } });
  const u = new URL(String(r["checkout_url"] ?? "about:blank"));
  if (r["reference"] !== p.id || !["https://checkout.bachs.io", "https://sandbox-checkout.bachs.io"].includes(u.origin)) throw new HttpError(502, "The payment page could not be opened. Try again in a minute.");
  return u.toString();
}
/** True only when XauCloud itself says this exact payment, amount and currency is paid. */
export async function isPaid(p: Payment): Promise<{ paid: boolean; over: boolean }> {
  const r = await call("GET", `${CHECKOUTS}/${p.id}`);
  return { paid: r["status"] === "PAID" && r["reference"] === p.id && r["currency"] === p.currency && r["amount_minor"] === minor(p), over: r["status"] === "EXPIRED" };
}
/** Open checkouts from the last three days, oldest check first. */
export const openPayments = () => payments.find({ method: "xaucloud", status: "pending", created_at: { $gt: new Date(Date.now() - 3 * 86_400_000).toISOString() } }).sort({ updated_at: 1 }).limit(15).toArray();
