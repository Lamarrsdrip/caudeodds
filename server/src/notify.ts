import nodemailer from "nodemailer";
import * as webpush from "web-push";
import { devices, getKv, picks, pushSubs, setKv, slips, users } from "./db.js";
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
  const who = await users.find({ disabled: { $ne: true }, ...(onlyUser ? { id: onlyUser, ["notify." + filter]: true } : filter === "all" ? {} : { ["notify." + filter]: true }) }, { projection: { id: 1 } }).toArray();
  const subs = await pushSubs.find({ user_id: { $in: who.map((u) => u.id) } }).toArray();
  let sent = 0;
  for (let i = 0; i < subs.length; i += 50) await Promise.all(subs.slice(i, i + 50).map(async (s) => {
    try { await webpush.sendNotification(s["sub"], JSON.stringify({ url: "/", ...msg }), { TTL: 6 * 3600 }); sent++; }
    catch (e) { if ([404, 410].includes((e as { statusCode?: number }).statusCode ?? 0)) await pushSubs.deleteOne({ _id: s._id }); }
  }));
  return sent + (await phones(who.map((u) => u.id), msg));
}
/** Phone app alerts go through Expo's free push service, the same way as XauCloud. */
async function phones(ids: string[], msg: { title: string; body: string; url?: string }): Promise<number> {
  const rows = await devices.find({ user_id: { $in: ids } }).toArray();
  let sent = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const part = rows.slice(i, i + 100);
    try {
      const r = await fetch("https://exp.host/--/api/v2/push/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(part.map((d) => ({ to: d["token"], title: msg.title, body: msg.body, sound: "default", data: { url: msg.url ?? "/app" } }))), signal: AbortSignal.timeout(20_000) });
      const j = (await r.json()) as { data?: { status: string; details?: { error?: string } }[] };
      for (const [k, t] of (j.data ?? []).entries()) { if (t.status === "ok") sent++; else if (t.details?.error === "DeviceNotRegistered") await devices.deleteOne({ _id: part[k]!._id }); }
    } catch { /* alerts are best effort */ }
  }
  return sent;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export async function emailReady(): Promise<boolean> { return !!(await getSettings()).smtp_email && !!(await getSecret("smtp_password")); }
export async function sendEmail(to: string, subject: string, lines: string[], button?: { text: string; url: string }, stop?: string): Promise<boolean> {
  const s = await getSettings(), pass = await getSecret("smtp_password");
  if (!s.smtp_email || !pass) return false;
  const html = `<div style="background:#e6f5ec;padding:28px 12px;font-family:Arial,sans-serif;color:#0b2a22"><div style="max-width:480px;margin:auto;background:#fff;border-radius:24px;overflow:hidden">
<div style="padding:22px 24px 0"><img src="${env.SITE_URL}/mark.png" width="38" height="38" alt="" style="vertical-align:middle"> <b style="font-size:20px;vertical-align:middle;margin-left:6px">ClaudeOdds</b></div><div style="padding:24px">
${lines.map((l) => `<p style="font-size:15px;line-height:1.55;margin:0 0 14px">${esc(l)}</p>`).join("")}
${button ? `<a href="${esc(button.url)}" style="display:inline-block;background:#0a3b2e;color:#fff;text-decoration:none;padding:12px 20px;border-radius:99px;font-size:15px">${esc(button.text)}</a>` : ""}
</div><div style="padding:14px 24px;border-top:1px solid #e3e6eb;font-size:12px;color:#4d675f">18+. No pick is certain.${stop ? ` <a href="${esc(stop)}" style="color:#4d675f">Stop these emails</a>` : ""}</div></div></div>`;
  const t = nodemailer.createTransport({ host: s.smtp_host, port: 465, secure: true, auth: { user: s.smtp_email, pass }, connectionTimeout: 10_000 });
  await t.sendMail({ from: `ClaudeOdds <${s.smtp_email}>`, to, subject, html, text: lines.join("\n\n") + (button ? "\n\n" + button.url : "") + (stop ? "\n\nStop these emails: " + stop : ""), ...(stop ? { headers: { "List-Unsubscribe": `<${stop}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}) });
  return true;
}

/** Picks about to start: one alert per pick, sent once, about 30 minutes before kickoff. */
export async function kickoffAlerts(at = Date.now()): Promise<number> {
  const now = new Date(at).toISOString(), soon = new Date(at + 30 * 60_000).toISOString();
  const due = await picks.find({ status: "open", kind: "daily", kickoff: { $gt: now, $lte: soon }, kick_alert: { $exists: false } }).sort({ kickoff: 1 }).toArray();
  const mine: Record<string, any>[] = [];
  // The Picks page shows the Safe and Balanced slips, so on a day that has one, only their games ring. A game in both rings once.
  const soonSlips = await slips.find({ key: { $in: ["safe", "balanced"] }, status: "open", "legs.kickoff": { $gt: now, $lte: soon } }).sort({ key: -1 }).toArray();
  for (const s of soonSlips) for (const l of s["legs"] as Record<string, any>[]) if (l["kickoff"] > now && l["kickoff"] <= soon && (await slips.updateOne({ id: s["id"], kicked: { $ne: l["id"] } }, { $addToSet: { kicked: l["id"] } })).modifiedCount && !mine.some((m) => m["id"] === l["id"])) mine.push(l);
  const covered = new Set((await slips.find({ key: { $in: ["safe", "balanced"] }, day: { $in: due.map((p) => p["day"]) } }, { projection: { day: 1 } }).toArray()).map((s) => s["day"]));
  for (const p of due) if (!covered.has(p["day"]) && (await picks.updateOne({ id: p["id"], kick_alert: { $exists: false } }, { $set: { kick_alert: now } })).modifiedCount) mine.push(p);
  if (!mine.length) return 0;
  const first = mine[0]!, mins = Math.max(1, Math.round((Date.parse(first["kickoff"]) - at) / 60_000));
  await push("picks", mine.length === 1
    ? { title: `Starting in ${mins} min: ${first["home"]} v ${first["away"]}`, body: `Our pick: ${first["label"]}. Take it only at ${first["min_odds"]} or better.`, url: "/app" }
    : { title: `${mine.length} picks start within 30 minutes`, body: mine.slice(0, 3).map((p) => `${p["home"]} v ${p["away"]}`).join(", ") + (mine.length > 3 ? " and more" : ""), url: "/app" });
  return mine.length;
}
