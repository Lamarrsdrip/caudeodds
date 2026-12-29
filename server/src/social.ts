import { createHash, randomBytes } from "node:crypto";
import { HttpError } from "./auth.js";
import { getKv, lagosDay, matches, nowIso, picks, posts, setKv } from "./db.js";
import { env } from "./env.js";
import { freePick } from "./record.js";
import { getSecret, getSettings, setSecret } from "./settings.js";
import { matchUrl, SITE } from "./site/kit.js";
import { matchCard, resultsCard } from "./site/og.js";

// Two posts a day at most: the free pick, then how the day ended. Losses are
// posted the same way as wins. Paid picks are never posted before they settle.
type Channel = "x" | "telegram";
const pct = (p: number) => Math.round(p * 100) + "%", hour = (iso: string) => new Date(Date.parse(iso) + 3600_000).toISOString().slice(11, 16);

export async function makePosts(now = Date.now()): Promise<void> {
  const s = await getSettings(), on = await connected(), channels = (["x", "telegram"] as const).filter((c) => on[c]);
  if (!channels.length) return;
  const add = async (kind: "free" | "results", day: string, text: string, ref: string) => {
    for (const c of channels) if (s.social[`${c}_${kind}`]) await posts.updateOne({ key: `${kind}:${day}:${c}` }, { $setOnInsert: { key: `${kind}:${day}:${c}`, channel: c, kind, day, text, ref, status: "waiting", tries: 0, at: nowIso() } }, { upsert: true });
  };
  const day = lagosDay(now), h = new Date(now + 3600_000).getUTCHours();
  const f = h >= 8 ? await freePick(day) : null;
  if (f && f["status"] === "open" && Date.parse(f["kickoff"]) > now + 600_000) {
    const m = await matches.findOne({ id: f["match_id"] });
    await add("free", day, `Free pick today: ${f["label"]}\n${f["home"]} v ${f["away"]}, ${hour(f["kickoff"])} Lagos time\n\nChance ${pct(f["p"])}. Only take it at ${f["min_odds"].toFixed(2)} or higher.\n\n18+. No pick is certain.\n${m ? SITE + matchUrl(m) : SITE + "/predictions"}`, f["match_id"]);
  }
  const before = lagosDay(now - 86_400_000), done = h >= 8 ? await picks.find({ day: before, kind: "daily" }).toArray() : [], real = done.filter((p) => p["status"] !== "void");
  if (real.length >= 3 && done.every((p) => p["status"] !== "open")) {
    const won = real.filter((p) => p["status"] === "won").length, said = real.reduce((a, p) => a + p["p"], 0) / real.length;
    await add("results", before, `Yesterday ${won} of ${real.length} picks landed.\n\nWe expected ${pct(said)}, we got ${pct(won / real.length)}.\n\nEvery pick, won or lost:\n${SITE}/record`, before);
  }
}

export async function connected(): Promise<{ x: string | null; telegram: string | null }> {
  const s = await getSettings();
  return { x: (await getSecret("x_tokens")) ? await getKv<string>("x_name", "connected") : null, telegram: (await getSecret("telegram_token")) && s.telegram_chat ? s.telegram_chat : null };
}
/** `sure` means the other side clearly refused, so trying again cannot post twice. */
class PostError extends Error { constructor(message: string, public sure: boolean) { super(message); } }

async function picture(p: { kind: string; ref: string; day: string }): Promise<Buffer | null> {
  if (p.kind === "results") return resultsCard(p.day, (await picks.find({ day: p.day, kind: "daily", status: { $in: ["won", "lost"] } }).sort({ p: -1 }).toArray()) as never);
  const m = await matches.findOne({ id: p.ref });
  return m ? matchCard(m, true) : null;
}
let busy = false;
export async function sendPosts(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    await posts.updateMany({ status: "waiting", at: { $lt: new Date(Date.now() - 12 * 3600_000).toISOString() } }, { $set: { status: "skipped", error: "Too late to be useful" } });
    // Cut off by a restart: it may already be up, so it is flagged and never sent twice.
    await posts.updateMany({ status: "sending", started: { $lt: new Date(Date.now() - 600_000).toISOString() } }, { $set: { status: "unsure", error: "The server restarted while posting" } });
    for (let i = 0; i < 4; i++) {
      const p = await posts.findOneAndUpdate({ status: "waiting", next: { $not: { $gt: nowIso() } } }, { $set: { status: "sending", started: nowIso() }, $inc: { tries: 1 } }, { sort: { at: 1 }, returnDocument: "after" });
      if (!p) return;
      try {
        const img = await picture(p as never).catch(() => null), id = p["channel"] === "x" ? await toX(p["text"], img) : await toTelegram(p["text"], img);
        await posts.updateOne({ _id: p._id }, { $set: { status: "sent", post_id: id, sent_at: nowIso() }, $unset: { error: "" } });
      } catch (e) {
        const sure = e instanceof PostError && e.sure, again = sure && p["tries"] < 4;
        await posts.updateOne({ _id: p._id }, { $set: { status: again ? "waiting" : sure ? "failed" : "unsure", error: (e as Error).message.slice(0, 200), next: new Date(Date.now() + 300_000 * 2 ** p["tries"]).toISOString() } });
      }
    }
  } finally { busy = false; }
}
export async function testPost(c: Channel): Promise<string> {
  const text = "ClaudeOdds is connected. The daily free pick and results will be posted here.";
  try { return c === "x" ? await toX(text, null) : await toTelegram(text, null); } catch (e) { throw new HttpError(400, (e as Error).message); }
}

// ------------------------------------------------------------------ Telegram
async function telegram(method: string, body: FormData): Promise<Record<string, any>> {
  const t = await getSecret("telegram_token");
  if (!/^\d{5,15}:[\w-]{30,60}$/.test(t)) throw new PostError("Add the Telegram bot token first", true);
  let r: Response;
  try { r = await fetch(`https://api.telegram.org/bot${t}/${method}`, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(20_000) }); }
  catch { throw new PostError("Telegram did not answer", false); } // the address holds the token, so the real error is never passed on
  const j = (await r.json().catch(() => ({}))) as Record<string, any>;
  if (!j["ok"]) throw new PostError(j["error_code"] === 403 || /chat not found|not enough rights/i.test(j["description"] ?? "") ? "Make the bot an admin of your channel, then try again" : j["error_code"] === 401 ? "Telegram refused the bot token" : `Telegram refused the post (${j["error_code"] ?? r.status})`, r.status < 500);
  return j["result"];
}
async function toTelegram(text: string, img: Buffer | null): Promise<string> {
  const f = new FormData();
  f.set("chat_id", (await getSettings()).telegram_chat);
  f.set(img ? "caption" : "text", text);
  if (img) f.set("photo", new Blob([new Uint8Array(img)], { type: "image/png" }), "pick.png");
  return String((await telegram(img ? "sendPhoto" : "sendMessage", f))["message_id"]);
}

// ------------------------------------------------------------------------ X
export const X_BACK = env.SITE_URL + "/api/x/callback";
const SCOPES = "tweet.read tweet.write users.read offline.access media.write";
export async function startX(): Promise<string> {
  const id = await getSecret("x_client_id");
  if (!id || !(await getSecret("x_client_secret"))) throw new HttpError(400, "Save the X Client ID and Client Secret first");
  const state = randomBytes(24).toString("base64url"), verifier = randomBytes(48).toString("base64url");
  await setKv("x_state", { state, verifier, until: Date.now() + 600_000 });
  const u = new URL("https://x.com/i/oauth2/authorize");
  for (const [k, v] of Object.entries({ response_type: "code", client_id: id, redirect_uri: X_BACK, scope: SCOPES, state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" })) u.searchParams.set(k, v);
  return u.toString();
}
async function xToken(body: Record<string, string>): Promise<Record<string, any>> {
  const [id, secret] = await Promise.all([getSecret("x_client_id"), getSecret("x_client_secret")]);
  const r = await fetch("https://api.x.com/2/oauth2/token", { method: "POST", headers: { Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: id, ...body }), signal: AbortSignal.timeout(20_000) });
  const j = (await r.json().catch(() => ({}))) as Record<string, any>;
  if (!r.ok || !j["access_token"]) throw new PostError(`X did not accept the sign-in (${r.status}). Connect X again.`, true);
  // Saved at once: X's refresh token works a single time, so losing the new one means signing in again.
  await setSecret("x_tokens", JSON.stringify({ access: j["access_token"], refresh: j["refresh_token"] ?? body["refresh_token"] ?? "", until: Date.now() + Number(j["expires_in"] ?? 0) * 1000 }));
  return j;
}
export async function finishX(state: string, code: string): Promise<void> {
  const s = await getKv<{ state: string; verifier: string; until: number } | null>("x_state", null);
  await setKv("x_state", null);
  if (!s || !state || s.state !== state || s.until < Date.now()) throw new HttpError(400, "That X link has expired. Start again.");
  const t = await xToken({ grant_type: "authorization_code", code, redirect_uri: X_BACK, code_verifier: s.verifier });
  const me = await fetch("https://api.x.com/2/users/me", { headers: { Authorization: "Bearer " + t["access_token"] }, signal: AbortSignal.timeout(20_000) }).then((r) => r.json()).catch(() => null) as Record<string, any> | null;
  await setKv("x_name", me?.["data"]?.["username"] ? "@" + me["data"]["username"] : "connected");
}
let renewing: Promise<string> | null = null;
async function xAccess(): Promise<string> {
  const t = JSON.parse((await getSecret("x_tokens")) || "null") as { access: string; refresh: string; until: number } | null;
  if (!t) throw new PostError("Connect X first", true);
  if (t.until > Date.now() + 60_000) return t.access;
  renewing ??= xToken({ grant_type: "refresh_token", refresh_token: t.refresh }).then((j) => j["access_token"] as string).finally(() => { renewing = null; });
  return renewing;
}
async function toX(text: string, img: Buffer | null): Promise<string> {
  const headers = { Authorization: "Bearer " + (await xAccess()) };
  let media = "";
  if (img) try { // a post without its picture is still worth sending
    const f = new FormData();
    f.set("media", new Blob([new Uint8Array(img)], { type: "image/png" }), "pick.png"); f.set("media_category", "tweet_image");
    const j = (await (await fetch("https://api.x.com/2/media/upload", { method: "POST", headers, body: f, signal: AbortSignal.timeout(30_000) })).json()) as Record<string, any>;
    media = String(j["data"]?.["id"] ?? "");
  } catch { /* text only */ }
  let r: Response;
  try { r = await fetch("https://api.x.com/2/tweets", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ text, ...(media ? { media: { media_ids: [media] } } : {}) }), signal: AbortSignal.timeout(20_000) }); }
  catch { throw new PostError("X did not answer, so the post may or may not be up", false); }
  const j = (await r.json().catch(() => ({}))) as Record<string, any>;
  if (!r.ok) throw new PostError(r.status === 402 || r.status === 429 ? "Your X developer account is out of posting credit" : r.status === 403 ? "X refused the post. Check the app has Read and Write access." : `X refused the post (${r.status})`, r.status < 500);
  return String(j["data"]?.["id"] ?? "");
}
export async function disconnectX(): Promise<void> { await setSecret("x_tokens", ""); await setKv("x_name", null); }
