import { Check, Plus, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { BetButton, listText } from "./bet.jsx";
import { burst } from "./pop.js";
import { clock, pct, Sheet, useApp } from "./lib.jsx";

// The slip a person builds by hand from any pick or match. It lives on their phone only.
const KEY = "co_myslip", MAX = 12, subs = new Set();
let legs = [];
try { legs = JSON.parse(localStorage.getItem(KEY) || "[]"); if (!Array.isArray(legs)) legs = []; } catch { legs = []; }
const save = (next) => { legs = next; try { localStorage.setItem(KEY, JSON.stringify(legs)); } catch { /* private mode: it still works until the page closes */ } subs.forEach((f) => f()); };
const alive = () => { if (legs.some((l) => Date.parse(l.kickoff) <= Date.now())) legs = legs.filter((l) => Date.parse(l.kickoff) > Date.now()); return legs; };
export const useSlip = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, alive);

const line = (m, o) => ({ id: m.id, home: m.home, away: m.away, kickoff: m.kickoff, market: o.market, label: o.label, place: o.place, p: o.p, price: o.price });

/** One pick per match. Choosing another bet on the same match swaps it. */
export function AddPick({ m, o }) {
  const mine = useSlip().find((l) => l.id === m.id), on = mine?.market === o.market, { toast } = useApp();
  if (Date.parse(m.kickoff) <= Date.now()) return <span className="addp" />;
  const tap = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (on) return save(legs.filter((l) => l.id !== m.id));
    if (!mine && legs.length >= MAX) return toast(`A slip holds ${MAX} picks at most`);
    burst(e.currentTarget, "#86e3b1");
    return save([...legs.filter((l) => l.id !== m.id), line(m, o)]);
  };
  return <button type="button" className="addp" aria-pressed={on} aria-label={`${on ? "Remove from" : "Add to"} my slip: ${o.label}`} onClick={tap}>{on ? <Check size={16} /> : <Plus size={16} />}</button>;
}

/** Puts every leg of a ready slip (Balanced, Safe) into the person's own slip, where they can drop or add some. */
export function AddAll({ picks }) {
  const mine = useSlip(), { toast } = useApp(), ids = new Set(picks.map((l) => l.id)), on = picks.every((x) => mine.some((l) => l.id === x.id && l.market === x.market));
  const tap = (e) => {
    const rest = legs.filter((l) => !ids.has(l.id));
    if (on) return save(rest);
    if (rest.length + picks.length > MAX) return toast(`A slip holds ${MAX} picks at most`);
    burst(e.currentTarget, "#86e3b1");
    return save([...rest, ...picks.map((x) => line(x, x))]);
  };
  return <button type="button" className="btn line" aria-pressed={on} aria-label={on ? "Remove all from my slip" : "Add all to my slip"} onClick={tap}>{on ? <Check size={16} /> : <Plus size={16} />}{on ? "Added" : "Add all"}</button>;
}

/** A small pill above the tabs. It only shows once there is something in the slip. */
export function MySlip() {
  const l = useSlip(), [open, setOpen] = useState(false), { pathname } = useLocation();
  if (!l.length || !/^\/app(\/matches|\/match\/.*)?$/.test(pathname)) return null;
  const price = l.reduce((a, x) => a * x.price, 1), p = l.reduce((a, x) => a * x.p, 1), odds = price >= 1000 ? Math.round(price).toLocaleString("en-US") : price.toFixed(2);
  return <><button className="myslip" onClick={() => setOpen(true)}><b>My slip</b><span>{l.length} {l.length === 1 ? "pick" : "picks"}</span><b className="num">{odds}</b></button>
    {open && <Sheet title="My slip" onClose={() => setOpen(false)}>
      <div className="card list">{l.map((x) => <div className="row between pad" key={x.id}><div className="grow"><b>{x.label}</b><div className="small soft">{x.home} v {x.away}, {clock(x.kickoff)}</div>{x.place && <div className="small">{x.place.where}: <b>{x.place.tap}</b></div>}</div><span className="num">{x.price.toFixed(2)}</span><button className="icon" aria-label={"Remove " + x.label} onClick={() => save(legs.filter((y) => y.id !== x.id))}><X size={17} /></button></div>)}</div>
      <div className="row between"><span>Odds about <b className="num">{odds}</b></span><span>Chance <b className="num">{p < .01 ? "under 1%" : pct(p)}</b></span></div>
      {l.length > 1 && <p className="small soft">All {l.length} must land to win. Fewer picks land more often.</p>}
      <div className="row"><BetButton big text={listText(l)} legs={l} /><button className="btn line" onClick={() => { save([]); setOpen(false); }}>Clear</button></div></Sheet>}</>;
}
