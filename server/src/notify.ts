import nodemailer from "nodemailer";
import * as webpush from "web-push";
import { getKv, pushSubs, setKv, users } from "./db.js";
import { env } from "./env.js";
import { getSecret, getSettings } from "./settings.js";

export async function vapid(): Promise<{ publicKey: string; privateKey: string }> {
  let k = await getKv<{ publicKey: string; privateKey: string } | null>("vapid", null);
  if (!k) { k = webpush.generateVAPIDKeys(); await setKv("vapid", k); }
  return k;
}
export async function push(filter: "picks" | "results" | "all", msg: { title: string; body: string; url?: string }, onlyUser?: string): Promise<number> {
  const k = await vapid();
  webpush.setVapidDetails("mailto:" + (env.ADMIN_EMAIL || "admin@example.com"), k.publicKey, k.privateKey);
  const who = await users.find({ disabled: { $ne: true }, ...(onlyUser ? { id: onlyUser } : filter === "all" ? {} : { ["notify." + filter]: true }) }, { projection: { id: 1 } }).toArray();
  const subs = await pushSubs.find({ user_id: { $in: who.map((u) => u.id) } }).toArray();
  let sent = 0;
  for (let i = 0; i < subs.length; i += 50) await Promise.all(subs.slice(i, i + 50).map(async (s) => {
    try { await webpush.sendNotification(s["sub"], JSON.stringify({ url: "/", ...msg }), { TTL: 6 * 3600 }); sent++; }
    catch (e) { if ([404, 410].includes((e as { statusCode?: number }).statusCode ?? 0)) await pushSubs.deleteOne({ _id: s._id }); }
  }));
  return sent;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export async function emailReady(): Promise<boolean> { return !!(await getSettings()).smtp_email && !!(await getSecret("smtp_password")); }
export async function sendEmail(to: string, subject: string, lines: string[], button?: { text: string; url: string }): Promise<boolean> {
  const s = await getSettings(), pass = await getSecret("smtp_password");
  if (!s.smtp_email || !pass) return false;
  const html = `<div style="background:#eef1f6;padding:28px 12px;font-family:Arial,sans-serif;color:#0c1a33"><div style="max-width:480px;margin:auto;background:#fff;border-radius:14px;overflow:hidden">
<div style="background:#0c1a33;padding:18px 24px;font:600 20px Georgia,serif;color:#f2e8d5">Claude<span style="color:#dcae4a">Odds</span></div><div style="padding:24px">
${lines.map((l) => `<p style="font-size:15px;line-height:1.55;margin:0 0 14px">${esc(l)}</p>`).join("")}
${button ? `<a href="${esc(button.url)}" style="display:inline-block;background:#0c1a33;color:#fff;text-decoration:none;padding:12px 20px;border-radius:9px;font-size:15px">${esc(button.text)}</a>` : ""}
</div></div></div>`;
  const t = nodemailer.createTransport({ host: s.smtp_host, port: 465, secure: true, auth: { user: s.smtp_email, pass }, connectionTimeout: 10_000 });
  await t.sendMail({ from: `ClaudeOdds <${s.smtp_email}>`, to, subject, html, text: lines.join("\n\n") + (button ? "\n\n" + button.url : "") });
  return true;
}
/** Email must never break a sign-up or a payment. */
export const sendQuietly = (...a: Parameters<typeof sendEmail>) => { sendEmail(...a).catch((e) => console.warn("email failed:", (e as Error).message)); };
