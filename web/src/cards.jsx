import { ChevronDown, Lock } from "lucide-react";
import { BetButton, SlipCode } from "./bet.jsx";
import { AddAll, AddPick } from "./myslip.jsx";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Chance, Duo, ScoreMap } from "./art.jsx";
import { burst } from "./pop.js";
import { api, clock, often, pct, Seg, Sheet, useApp, useJob } from "./lib.jsx";

export const Status = ({ s, live }) => s === "won" ? <span className="tag won">Won</span> : s === "lost" ? <span className="tag lost">Lost</span> : s === "void" ? <span className="tag">Void</span>
  : live?.state === "live" ? <span className="tag on">{live.hs}–{live.as} · {live.clock}</span> : null;
/** Real odds when a bookmaker offered them, else the lowest odds worth taking. */
export const Price = ({ o, value }) => o.price_known ? <span className="nob">Odds <b className="num">{((value && o.best_price) || o.price).toFixed(2)}</b></span> : <span className="nob"><b className="num">{o.min_odds.toFixed(2)}</b> or more</span>;
/** The market and the button, in SportyBet's words. */
export const Where = ({ o }) => (o.place ? <span>{o.place.where}: <b className="nob">{o.place.tap}</b></span> : <span />);

export function PickCard({ p, leg }) {
  const [open, setOpen] = useState(false), [bet, setBet] = useState(false), started = Date.parse(p.kickoff) < Date.now(), value = p.kind === "value";
  if (p.locked) return <div className="lockrow"><Lock size={16} className="soft" aria-hidden="true" /><div className="grow"><div className="small"><b>{p.league_name}</b> <span className="soft">{clock(p.kickoff)}</span></div><div className="ghost" style={{ width: "62%", marginTop: 6 }} /></div></div>;
  const price = value ? p.best_price : p.price, before = !started && p.status === "open";
  return <article className={"pick" + (before ? " can" : "")}>
    <button className="body" aria-expanded={open} onClick={() => setOpen(!open)}>
      <div className="row between small"><span className="soft cut grow">{p.league_name}, {clock(p.kickoff)}</span><span className="row" style={{ gap: 6 }}>{p.free && <span className="tag on">Free today</span>}{value && p.status === "open" && <span className="tag">Value</span>}<Status s={p.status} live={p.live} /></span></div>
      <div className="pickrow"><Duo p={p} /><div><h3>{p.label}</h3><div className="small soft">{p.home} {Array.isArray(p.score) ? <b className="num" style={{ color: "var(--ink)" }}>{p.score.join("–")}</b> : "v"} {p.away}</div></div><Chance p={p.p} price={p.price_known ? price : null} /></div>
      <div className="row between small"><Where o={p} /><span className="row" style={{ gap: 6 }}><Price o={p} value={value} /><ChevronDown size={17} className="soft" style={{ transform: open ? "rotate(180deg)" : "" }} aria-hidden="true" /></span></div>
    </button>{before && <AddPick m={{ id: p.match_id, home: p.home, away: p.away, kickoff: p.kickoff }} o={{ ...p, price }} />}
    {open && <div className="stack tight small">{p.place?.means && <p>{p.place.means}</p>}{p.live?.grid && <ScoreMap grid={p.live.grid} home={p.home} away={p.away} />}{p.reasons?.length > 0 && <ul>{p.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      <div className="row wrap">{before && <BetButton legs={[p]} />}<Link className="btn line mini" to={"/app/match/" + encodeURIComponent(p.match_id)}>All chances</Link>{before && !leg && <button className="btn line mini" onClick={() => setBet(true)}>Track</button>}</div></div>}
    {bet && <BetSheet item={{ id: p.id, title: `${p.home} v ${p.away}`, label: p.label, p: p.p, price: p.price_known ? price : null }} onClose={() => setBet(false)} />}
  </article>;
}

/** The day's picks: Safe on top with its sizes inside one card, Balanced right under it. Every leg is shown like a pick, with one button for all of it. */
const SLIPS = ["safe", "safe2", "safe4", "safe6", "balanced"], count = (s) => (s.locked ? s.count : s.legs.length), isSafe = (s) => s.key.startsWith("safe");
export function DaySlips({ slips }) {
  const [want, setWant] = useState(0), sizes = [], rest = [];
  for (const s of [...slips].sort((a, b) => SLIPS.indexOf(a.key) - SLIPS.indexOf(b.key) || (a.status !== "open") - (b.status !== "open"))) (isSafe(s) && !sizes.some((x) => count(x) === count(s)) ? sizes : rest).push(s);
  const now = sizes.find((s) => count(s) === want) ?? sizes[0], mark = (s) => (s.status === "won" ? " ✓" : s.status === "lost" ? " ✗" : "");
  return <>{now && <DaySlip s={now} title="Safe" base={count(sizes[0])} tabs={sizes.length > 1 && <Seg label="How many games" value={count(now)} onChange={setWant} options={sizes.map((s) => [count(s), `${count(s)} games${mark(s)}`])} />} />}{rest.map((s) => <DaySlip key={s.id} s={s} title={s.name} />)}</>;
}
function DaySlip({ s, title, tabs, base }) {
  const [bet, setBet] = useState(false), n = count(s);
  const before = s.status === "open" && Date.parse(s.kickoff) > Date.now();
  return <section className="card list"><div className="pad stack"><div className="row between"><h2>{title}</h2><span className="row" style={{ gap: 7 }}><Status s={s.status} /><span className="small soft">Odds</span><b className="num" style={{ fontSize: 23 }}>{s.price.toFixed(2)}</b></span></div>{tabs}{s.key === "safe2" && <p className="small soft">The day's 2 strongest picks</p>}{(s.key === "safe4" || s.key === "safe6") && <p className="small soft">{base === 2 ? `The same 2 and ${n - 2} more. ` : ""}Bigger odds, lands less often</p>}{s.key === "balanced" && s.price <= 3 && <p className="small soft">Bigger odds, lands less often</p>}{before && !s.locked && <SlipCode slip={s} />}</div>
    {s.locked ? <div className="lockrow"><Lock size={16} className="soft" aria-hidden="true" /><span className="grow">{n} picks for members</span></div> : s.legs.map((l) => <PickCard key={l.id} p={l} leg />)}
    <div className="pad stack"><p className="small">{n === 2 ? "Both" : `All ${n}`} must land to win. We give that a <b>{pct(s.p)}</b> chance, about {often(s.p)}.</p>
      {before && !s.locked && <><div className="row"><BetButton big slip={s} /></div><div className="row half"><AddAll picks={s.legs.map((l) => ({ ...l, id: l.match_id }))} /><button className="btn line" onClick={() => setBet(true)}>Track</button></div></>}</div>
    {bet && <BetSheet item={{ id: s.id, title: `${n} picks`, label: s.name + " slip", p: s.p, price: s.price }} onClose={() => setBet(false)} />}</section>;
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

