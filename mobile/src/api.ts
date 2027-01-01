import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";

export const SITE = (process.env.EXPO_PUBLIC_SITE || (Constants.expoConfig?.extra?.site as string) || "").replace(/\/$/, "");
/** Buying a plan is only offered in the Android file from our own site. The stores have their own payment rules. */
export const CAN_BUY = Platform.OS === "android" && process.env.EXPO_PUBLIC_EDITION === "website-apk";

const box = {
  get: (k: string) => (Platform.OS === "web" ? Promise.resolve(globalThis.localStorage?.getItem(k) ?? null) : SecureStore.getItemAsync(k)),
  set: (k: string, v: string | null) => (Platform.OS === "web" ? Promise.resolve(v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v)) : v == null ? SecureStore.deleteItemAsync(k) : SecureStore.setItemAsync(k, v)),
};
const zone = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } })();
let token: string | null = null;
export const loadToken = async () => { token = await box.get("co_token").catch(() => null); return token; };
export const saveToken = async (t: string | null) => { token = t; await box.set("co_token", t); };
export async function deviceId(): Promise<string> {
  let id = await box.get("co_device").catch(() => null);
  if (!id) { id = Crypto.randomUUID(); await box.set("co_device", id); }
  return id;
}

export class ApiError extends Error { constructor(message: string, public code: number) { super(message); } }
let signedOut: () => void = () => undefined;
export const onSignedOut = (f: () => void) => { signedOut = f; };
export async function api<T>(path: string, body?: object, method = body ? "POST" : "GET"): Promise<T> {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), path === "/chat" && body ? 90_000 : 20_000);
  let r: Response;
  try {
    r = await fetch(SITE + "/api" + path, { method, credentials: "omit", signal: stop.signal, headers: { "x-client": "app", "x-tz": zone, ...(token ? { Authorization: "Bearer " + token } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new ApiError("No connection. Check your internet and try again.", 0); } finally { clearTimeout(t); }
  const j = (await r.json().catch(() => ({}))) as { error?: string };
  if (r.status === 401 && token) signedOut();
  if (!r.ok) throw new ApiError(j.error || "Something went wrong. Try again.", r.status);
  return j as T;
}

const kept = new Map<string, unknown>();
export const forget = () => kept.clear();
/** Shows what it had last time at once, then refreshes quietly while the screen is open. */
export function useLoad<T>(path: string | null, every?: number) {
  const [s, set] = useState<{ path: string | null; data: T | null; error: ApiError | null }>({ path, data: null, error: null }), [pulling, setPulling] = useState(false), live = useRef(path);
  live.current = path;
  const load = useCallback(async () => {
    if (!path) return;
    try { const data = await api<T>(path); kept.set(path, data); if (live.current === path) set({ path, data, error: null }); }
    catch (e) { if (live.current === path) set({ path, data: (kept.get(path) as T) ?? null, error: e as ApiError }); }
  }, [path]);
  useEffect(() => {
    void load();
    if (!every) return undefined;
    const t = setInterval(() => { if (AppState.currentState === "active") void load(); }, every * 1000), a = AppState.addEventListener("change", (x) => { if (x === "active") void load(); });
    return () => { clearInterval(t); a.remove(); };
  }, [load, every]);
  const pull = useCallback(async () => { setPulling(true); await load(); setPulling(false); }, [load]);
  return { data: s.path === path && s.data ? s.data : path ? ((kept.get(path) as T) ?? null) : null, error: s.path === path ? s.error : null, reload: load, pull, pulling };
}

const two = (n: number) => String(n).padStart(2, "0"), DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const pct = (p: number | null | undefined) => (p == null ? "–" : Math.round(p * 100) + "%");
/** A chance in words people feel, never rounded up by much: "7 times in 10", "1 time in 4". */
export const often = (p: number) => (p >= 0.35 ? `${Math.min(9, Math.floor(p * 10 + 0.2))} times in 10` : `1 time in ${Math.max(2, Math.round(1 / p))}`);
export const clock = (iso: string) => { const d = new Date(iso); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
export const date = (iso: string) => { const d = new Date(iso); return `${DAY[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`; };
/** A day of games runs from 05:00 to 05:00 UTC, the same as on the server. */
export const dayOf = (plus = 0) => new Date(Date.now() + plus * 864e5 - 5 * 36e5).toISOString().slice(0, 10);
export const weekday = (plus: number) => DAY[new Date(dayOf(plus) + "T12:00:00Z").getUTCDay()]!;
/** When a day's picks are published: 12 hours before that day starts. */
export const opensAt = (plus: number) => new Date(Date.parse(dayOf(plus) + "T05:00:00Z") - 12 * 36e5).toISOString();
export const money = (n: number, sign = "$") => sign + (n % 1 && sign === "$" ? n.toFixed(2) : Math.round(n).toString()).replace(/\B(?=(\d{3})+$)/g, ",");
