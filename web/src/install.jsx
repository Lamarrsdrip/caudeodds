import { Share, SquarePlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Sheet, useApp } from "./lib.jsx";

// Same idea as XauCloud: one tap on Android, three short steps on iPhone.
const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), phone = ios || /Android/i.test(ua);
const installed = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
let offer = null;
const waiting = new Set();
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); offer = e; waiting.forEach((f) => f()); });
function useInstall() {
  const [, tick] = useState(0), [guide, setGuide] = useState(false);
  useEffect(() => { const f = () => tick((n) => n + 1); waiting.add(f); return () => waiting.delete(f); }, []);
  const go = async () => { if (!offer) return setGuide(true); offer.prompt(); const { outcome } = await offer.userChoice; offer = null; if (outcome === "accepted") waiting.forEach((f) => f()); return undefined; };
  return { can: phone && !installed(), go, guide: guide && <Guide onClose={() => setGuide(false)} /> };
}
function Guide({ onClose }) {
  return <Sheet title="Add to your Home Screen" onClose={onClose}><ol className="guide">{ios ? <><li><span className="grow">Tap Share. In newer iPhones it is inside the ••• button</span><Share size={20} aria-hidden="true" /></li><li><span className="grow">Tap Add to Home Screen</span><SquarePlus size={20} aria-hidden="true" /></li><li><span className="grow">Tap Add, then open it from your Home Screen</span></li></> : <><li><span className="grow">Open your browser menu</span></li><li><span className="grow">Tap Install app or Add to Home screen</span></li><li><span className="grow">Open it from your Home screen</span></li></>}</ol><button className="btn" onClick={onClose}>Done</button></Sheet>;
}
export function HomeScreenRow() {
  const i = useInstall();
  return i.can ? <div className="row between pad"><span><b>Home Screen</b><br /><span className="small soft">Open it like an app and get alerts</span></span><button className="btn line mini" onClick={i.go}>Add</button>{i.guide}</div> : null;
}
/** A single quiet line above the tabs. Closing it hides it for 30 days. */
export function InstallBar() {
  const i = useInstall(), { user } = useApp(), { pathname } = useLocation(), [hide, setHide] = useState(() => { try { return Date.now() - Number(localStorage.getItem("co_install") || 0) < 30 * 864e5; } catch { return false; } });
  const close = () => { setHide(true); try { localStorage.setItem("co_install", Date.now()); } catch { /* private mode */ } };
  if (hide || !user || !i.can || pathname !== "/app") return i.guide || null;
  return <><div className="install" style={{ position: "fixed", left: 12, right: 12, bottom: "calc(66px + env(safe-area-inset-bottom))", background: "#fff", zIndex: 15 }}><img src="/icon-192.png" alt="" /><span className="grow">Add ClaudeOdds to your Home Screen</span><button className="btn mini" onClick={i.go}>Add</button><button className="icon" aria-label="Not now" onClick={close} style={{ width: 32, height: 32 }}><X size={17} /></button></div>{i.guide}</>;
}
