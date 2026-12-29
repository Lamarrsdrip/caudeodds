import { ChevronDown, Lock, Plus } from "lucide-react";
import { BetButton } from "./bet.jsx";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Chance, Duo, ScoreMap } from "./art.jsx";
import { burst } from "./pop.js";
import { api, clock, pct, Sheet, useApp, useJob } from "./lib.jsx";

export const Status = ({ s, live }) => s === "won" ? <span className="tag won">Won</span> : s === "lost" ? <span className="tag lost">Lost</span> : s === "void" ? <span className="tag">Void</span>
  : live?.state === "live" ? <span className="tag on">{live.hs}–{live.as} · {live.clock}</span> : null;
const TIER = { banker: "Banker", strong: "Strong", lean: "Lean" };

/** We only show a price when a real bookmaker offered it. */
export const Price = ({ o, value }) => o.price_known ? <span>{value ? "Best price" : "Odds"} <b className="num">{(value ? o.best_price : o.price).toFixed(2)}</b> <span className="soft">good from {o.min_odds.toFixed(2)}</span></span> : <span>Take it at <b className="num">{o.min_odds.toFixed(2)}</b> or higher</span>;

export function PickCard({ p, track = true }) {
  const [open, setOpen] = useState(false), [bet, setBet] = useState(false), started = Date.parse(p.kickoff) < Date.now(), value = p.kind === "value";
  if (p.locked) return <div className="lockrow"><Lock size={16} className="soft" aria-hidden="true" /><div className="grow"><div className="small"><b>{p.league_name}</b> <span className="soft">{clock(p.kickoff)}</span></div><div className="ghost" style={{ width: "62%", marginTop: 6 }} /></div><span className={"tag " + p.tier}>{TIER[p.tier]}</span></div>;
  const price = value ? p.best_price : p.price;
  return <article className="pick">
    <button className="body" aria-expanded={open} onClick={() => setOpen(!open)}>
      <div className="row between small"><span className="soft cut">{p.league_name}, {clock(p.kickoff)}</span><span className="row" style={{ gap: 6 }}>{p.free && <span className="tag on">Free today</span>}{p.status === "open" && !value && <span className={"tag " + p.tier}>{TIER[p.tier]}</span>}<Status s={p.status} live={p.live} /></span></div>
      <div className="pickrow"><Duo p={p} /><div className="grow"><h3>{p.label}</h3><div className="small soft cut">{p.home} {p.score ? <b className="num" style={{ color: "var(--ink)" }}>{p.score.join("–")}</b> : "v"} {p.away}</div></div><Chance p={p.p} price={p.price_known ? price : null} /></div>
      <div className="row between small"><Price o={p} value={value} /><ChevronDown size={17} className="soft" style={{ transform: open ? "rotate(180deg)" : "" }} aria-hidden="true" /></div>
    </button>
    {open && <div className="stack tight small">{p.live?.grid && <ScoreMap grid={p.live.grid} home={p.home} away={p.away} />}<ul>{p.reasons?.map((r) => <li key={r}>{r}</li>)}</ul>
      <div className="row wrap">{!started && p.status === "open" && <BetButton text={`${p.home} v ${p.away}: ${p.label}`} />}<Link className="btn line mini" to={"/app/match/" + encodeURIComponent(p.match_id)}>All chances</Link>{track && !started && <button className="btn line mini" onClick={() => setBet(true)}><Plus size={15} />Track</button>}</div></div>}
    {bet && <BetSheet item={{ id: p.id, title: `${p.home} v ${p.away}`, label: p.label, p: p.p, price: p.price_known ? price : null }} onClose={() => setBet(false)} />}
  </article>;
}

export function BetSheet({ item, onClose }) {
  const { toast, user } = useApp(), job = useJob(), btn = useRef(null), [odds, setOdds] = useState(item.price?.toFixed(2) || ""), [stake, setStake] = useState("");
  const o = Number(odds), s = Number(stake), edge = o > 1 ? o * item.p - 1 : null;
  return <Sheet title="Track this bet" onClose={onClose}>
    <div className="small"><b>{item.label}</b><br /><span className="soft">{item.title}</span></div>
    <form className="stack" onSubmit={(e) => { e.preventDefault(); job.run(async () => { await api("/bets", { ref: item.id, odds: o, stake: s }); burst(btn.current, "#86e3b1"); toast("Added to my bets"); onClose(); }); }}>
      <div className="row" style={{ alignItems: "end" }}><label className="field grow">Odds you got<input inputMode="decimal" required value={odds} onChange={(e) => setOdds(e.target.value)} /></label><label className="field grow">Stake ({user.sign.trim()})<input inputMode="numeric" required value={stake} onChange={(e) => setStake(e.target.value)} /></label></div>
      {edge != null && <p className="small soft">{edge >= 0 ? "At these odds the price is fair for the chance." : `These odds are too low. You need ${(Math.ceil(100 / item.p) / 100).toFixed(2)} or higher for a fair price.`}</p>}
      {job.error && <div className="note bad" role="alert">{job.error}</div>}
      <button ref={btn} className="btn" disabled={job.busy || !(o > 1) || !(s > 0)}>Track it</button><p className="small soft">This keeps your own record. It does not place the bet.</p>
    </form></Sheet>;
}

export function Slip({ s }) {
  const [open, setOpen] = useState(false), [bet, setBet] = useState(false);
  if (s.locked) return <div className="slip"><Link to="/app/plan" style={{ textDecoration: "none", color: "inherit", display: "flex", justifyContent: "space-between", alignItems: "center", padding: "13px 15px" }}><span><b>{s.name} slip</b><br /><span className="small soft">{s.count} legs, {pct(s.p)} chance</span></span><span className="row num" style={{ fontSize: 25 }}>{s.price.toFixed(2)}<Lock size={15} /></span></Link></div>;
  return <div className="slip">
    <button aria-expanded={open} onClick={() => setOpen(!open)}><span><b>{s.name} slip</b>{s.status !== "open" && <> <Status s={s.status} /></>}<br /><span className="small soft">{s.legs.length} legs, {pct(s.p)} chance all land</span></span><span className="row num" style={{ fontSize: 25 }}>{s.price.toFixed(2)}<ChevronDown size={17} style={{ transform: open ? "rotate(180deg)" : "" }} aria-hidden="true" /></span></button>
    {open && <div className="legs">{s.legs.map((l) => <div className="leg row between" key={l.id}><div className="grow"><div style={{ fontWeight: 600 }}>{l.label}</div><div className="small soft cut">{l.home} v {l.away}, {clock(l.kickoff)}</div></div>{l.status !== "open" ? <Status s={l.status} /> : <span className="num">{l.price.toFixed(2)}</span>}</div>)}
      {s.status === "open" && Date.parse(s.kickoff) > Date.now() && <div className="row wrap" style={{ marginTop: 13 }}><BetButton slip={s} text={s.legs.map((l) => `${l.home} v ${l.away}: ${l.label}`).join("\n")} /><button className="btn line mini" onClick={() => setBet(true)}><Plus size={15} />Track</button></div>}</div>}
    {bet && <BetSheet item={{ id: s.id, title: `${s.legs.length} legs`, label: s.name + " slip", p: s.p, price: s.price }} onClose={() => setBet(false)} />}
  </div>;
}
