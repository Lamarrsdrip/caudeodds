import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

export async function api(path, body, method) {
  let r;
  try {
    r = await fetch("/api" + path, { method: method || (body ? "POST" : "GET"), credentials: "same-origin", headers: { "x-tz": zone, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  } catch { throw Object.assign(new Error("No connection. Check your internet and try again."), { code: 0 }); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "Something went wrong. Try again."), { code: r.status });
  return j;
}
export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);
const kept = new Map();
export const forget = () => kept.clear();
/** Shows what it had last time at once, then refreshes quietly. Can also poll. */
export function useLoad(path, every) {
  const [s, set] = useState({ path, data: kept.get(path) ?? null, error: null }), live = useRef(path);
  live.current = path;
  const load = useCallback(() => path && api(path).then((data) => { kept.set(path, data); if (live.current === path) set({ path, data, error: null }); }, (error) => { if (error.code === 401 || error.code === 402) kept.delete(path); if (live.current === path) set((o) => ({ path, data: kept.get(path) ?? null, error })); }), [path]);
  useEffect(() => {
    load();
    if (!every) return undefined;
    const go = () => document.visibilityState === "visible" && load(), t = setInterval(go, every * 1000);
    document.addEventListener("visibilitychange", go);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", go); };
  }, [load, every]);
  return { data: s.path === path ? s.data : kept.get(path) ?? null, error: s.path === path ? s.error : null, reload: load };
}
export const pct = (p) => (p == null ? "–" : Math.round(p * 100) + "%");
/** A chance in words people feel, never rounded up by much: "7 times in 10", "1 time in 4". */
export const often = (p) => (p >= .35 ? `${Math.min(9, Math.floor(p * 10 + 0.2))} times in 10` : `1 time in ${Math.max(2, Math.round(1 / p))}`);
export const money = (n, c = "USD") => (c === "NGN" ? "₦" + Math.round(n).toLocaleString("en-US") : "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0 }));
/** A person's own stakes, with the money sign of where they live. */
export const stakes = (n, sign = "$") => sign + Math.round(n).toLocaleString("en-US");
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
export const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const date = (iso, o = { day: "numeric", month: "short" }) => new Date(iso).toLocaleDateString("en-GB", o);
/** A day of games runs from 05:00 to 05:00 UTC, the same as on the server, so tonight's NBA games are under Today. */
export const dayOf = (add = 0) => new Date(Date.now() + add * 864e5 - 5 * 36e5).toISOString().slice(0, 10);
export const weekday = (add) => new Date(dayOf(add) + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
/** When a day's picks are published: 12 hours before that day starts. */
export const opensAt = (add) => new Date(Date.parse(dayOf(add) + "T05:00:00Z") - 12 * 36e5).toISOString();
export const ago = (iso) => { if (!iso) return "never"; const m = Math.round((Date.now() - Date.parse(iso)) / 6e4); return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " days ago"; };
export const daysLeft = (iso) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 864e5)) || 0;

export function Bar({ p, price }) {
  const need = price > 1 ? 1 / price : null;
  return <div className="bar" role="img" aria-label={`Chance ${pct(p)}${need ? `, the price needs ${pct(need)}` : ""}`}><i style={{ width: p * 100 + "%" }} />{need && need < 1 && <b style={{ left: need * 100 + "%" }} />}</div>;
}
export const Spin = () => <div className="skel" role="status" aria-label="Loading" style={{ padding: "14px 0" }}><i /><i /><i /></div>;
export const Empty = ({ title, children }) => <div className="card empty"><b>{title}</b>{children}</div>;
export const Fail = ({ error, retry }) => <div className="card empty"><b>{error.message}</b><button className="link" onClick={retry}>Try again</button></div>;
export function Seg({ value, onChange, options, label }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([v, t]) => <button key={String(v)} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{t}</button>)}</div>;
}
export function Sheet({ title, onClose, children }) {
  const box = useRef(null);
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose(), was = document.activeElement;
    addEventListener("keydown", k);
    box.current?.querySelector("input,select,textarea,button")?.focus();
    return () => { removeEventListener("keydown", k); was?.focus?.(); };
  }, []); // eslint-disable-line
  return <div className="sheet" onClick={(e) => e.target === e.currentTarget && onClose()}><div role="dialog" aria-modal="true" aria-label={title} ref={box} className="stack"><h2>{title}</h2>{children}</div></div>;
}
/** Form button state: runs the job once, shows the error, never double-submits. */
export function useJob() {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const run = async (fn) => { if (busy) return undefined; setBusy(true); setError(""); try { return await fn(); } catch (e) { setError(e.message); return undefined; } finally { setBusy(false); } };
  return { busy, error, run, setError };
}
export const Brand = () => <><img src="/mark.png" alt="" width="30" height="30" />ClaudeOdds</>;
export function deviceId() {
  try { let d = localStorage.getItem("co_device"); if (!d) { d = crypto.randomUUID(); localStorage.setItem("co_device", d); } return d; } catch { return undefined; }
}
/** SportScore lets us use its fixtures and scores for free as long as this link shows on every page that has them. */
export const Source = () => <p className="source">Sports data: <a href="https://sportscore.com/" target="_blank" rel="noopener">SportScore</a></p>;
