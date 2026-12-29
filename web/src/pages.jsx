import { ArrowUp, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Chance, Crest, ScoreMap, Stage } from "./art.jsx";
import { BetButton } from "./bet.jsx";
import { DaySlip, PickCard, Price, Status, Where } from "./cards.jsx";
import { AddPick } from "./myslip.jsx";
import { api, Bar, clock, date, Empty, Fail, dayOf, pct, Seg, Spin, stakes, useApp, useJob, useLoad } from "./lib.jsx";

const DAYS = [[-1, "Yesterday"], [0, "Today"], [1, "Tomorrow"]];
const SPORTS = [["top", "Best"], ["football", "Football"], ["basketball", "Basketball"]];

export function Picks() {
  const [d, setD] = useState(0), { user } = useApp(), { data, error, reload } = useLoad("/today?day=" + dayOf(d), 60);
  const slips = data?.slips ?? [], daily = data?.daily ?? [], locked = slips.some((s) => s.locked) || daily.some((p) => p.locked), free = locked ? daily.filter((p) => !p.locked) : [], top = slips.length ? [] : daily.filter((p) => !p.locked).slice(0, 5);
  return <div className="stack day">
    <Stage title={d === 0 ? "Today's picks" : d === 1 ? "Tomorrow's picks" : "Yesterday's picks"}><Seg label="Day" value={d} onChange={setD} options={DAYS} /></Stage>
    {error && !data ? <Fail error={error} retry={reload} /> : !data ? <Spin /> : <>
      {locked && <div className="note row between wrap"><span>{user ? "Your access has ended. Choose a plan to open every pick." : "One pick a day is free. Start your free trial to open the rest."}</span><Link className="btn mini" to={user ? "/app/plan" : "/join"}>{user ? "See plans" : "Start free"}</Link></div>}
      {free.length > 0 && slips.length > 0 && <div className="card list">{free.slice(0, 1).map((p) => <PickCard key={p.id} p={p} />)}</div>}
      {slips.length > 0 ? <DaySlip key={data.day} slips={slips} /> : top.length > 0 ? <div className="card list">{top.map((p) => <PickCard key={p.id} p={p} />)}</div> : <Empty title="No picks here yet">Picks go live up to 30 hours before kick-off, once the engine is sure enough.</Empty>}
      {d >= 0 && <Link className="btn line" to={"/app/matches?day=" + d}>Pick your own from all matches</Link>}</>}
  </div>;
}

export function Matches() {
  const [sp, setSp] = useSearchParams(), d = Math.min(3, Math.max(0, Number(sp.get("day")) || 0)), sport = ["football", "basketball"].includes(sp.get("sport")) ? sp.get("sport") : "top", [q, setQ] = useState("");
  const go = (k, v) => { const n = new URLSearchParams(sp); n.set(k, v); setSp(n, { replace: true }); }, setD = (v) => go("day", v), setSport = (v) => go("sport", v), best = sport === "top";
  const { data, error, reload } = useLoad(best ? `/today?day=${dayOf(d)}` : `/matches?day=${dayOf(d)}&sport=${sport}`, 60);
  const strong = useMemo(() => { const t = q.trim().toLowerCase(), seen = new Set(); return [...(data?.daily ?? []), ...(data?.value ?? [])].filter((p) => !seen.has(p.id) && seen.add(p.id) && (!t || (!p.locked && `${p.home} ${p.away} ${p.league_name}`.toLowerCase().includes(t)))); }, [data, q]);
  const groups = useMemo(() => {
    const g = new Map(), t = q.trim().toLowerCase();
    for (const m of data?.matches ?? []) if (!t || `${m.home} ${m.away} ${m.league_name} ${m.country}`.toLowerCase().includes(t)) { const k = m.country + ", " + m.league_name; g.set(k, [...(g.get(k) ?? []), m]); }
    return [...g];
  }, [data, q]);
  return <div className="stack" style={{ maxWidth: 1028, margin: "auto" }}><Stage title="Matches"><Seg label="Show" value={sport} onChange={setSport} options={SPORTS} /><Seg label="Day" value={d} onChange={setD} options={[[0, "Today"], [1, "Tomorrow"], [2, date(Date.now() + 2 * 864e5, { weekday: "short" })], [3, date(Date.now() + 3 * 864e5, { weekday: "short" })]]} /></Stage>
    <div className="stack" style={{ width: "100%", maxWidth: 776, margin: "0 auto" }}><input className="input" type="search" placeholder="Find a team or league" aria-label="Find a team or league" value={q} onChange={(e) => setQ(e.target.value)} />
    {error && !data ? <Fail error={error} retry={reload} /> : !data ? <Spin /> : best ? (strong.length ? <div className="card list">{strong.map((p) => <PickCard key={p.id} p={p} add />)}</div> : <Empty title={q ? "No match found" : "No picks here yet"}>{q ? "Try a shorter name." : "Look under Football or Basketball for every game."}</Empty>) : !groups.length ? <Empty title={q ? "No match found" : "No games listed"}>{q ? "Try a shorter name." : "Try another day."}</Empty>
      : groups.map(([name, list]) => <section key={name} className="stack tight"><h2 className="small soft" style={{ marginTop: 8 }}>{name}</h2><div className="card list">{list.map((m) => <MatchRow key={m.id} m={m} />)}</div></section>)}</div>
  </div>;
}
const short = (o) => (o.place?.where ?? "Pick").replace(" (incl. overtime)", "").replace("Double Chance", "DC").replace("Over/Under", "O/U");
function MatchRow({ m }) {
  const body = <><div className="soft small num" style={{ width: 40 }}>{m.state === "scheduled" ? clock(m.kickoff) : m.state === "live" ? <span className="win">Live</span> : m.state === "final" ? "FT" : "Off"}</div>
    <div className="grow stack" style={{ gap: 4 }}>{[["home", "logo_h", "hs"], ["away", "logo_a", "as"]].map(([k, l, s]) => <div className="row" style={{ gap: 7 }} key={k}><Crest src={m[l]} name={m[k]} size={22} /><span className="cut grow">{m[k]}</span>{m.state !== "scheduled" && <b className="num">{m[s]}</b>}</div>)}{m.pick && <div className="small soft">{short(m.pick)}: <b>{m.pick.place?.tap ?? m.pick.label}</b></div>}</div>
    {m.pick ? <><Chance p={m.pick.p} size={46} />{m.state === "scheduled" && <AddPick m={m} o={m.pick} />}</> : <span className="small soft">{m.locked ? "Locked" : ""}</span>}</>;
  return <Link className="row pad" style={{ textDecoration: "none", padding: "11px 15px" }} to={m.locked ? "/app/plan" : "/app/match/" + encodeURIComponent(m.id)}>{body}</Link>;
}

export function Match() {
  const { id } = useParams(), nav = useNavigate(), { data, error, reload } = useLoad("/match/" + encodeURIComponent(id), 90);
  if (error) return error.code === 402 ? <Empty title="This one is for members"><Link className="link" to="/app/plan">See plans</Link></Empty> : <Fail error={error} retry={reload} />;
  if (!data) return <Spin />;
  const m = data.match, foot = m.sport === "football", o = Object.fromEntries(m.options.map((x) => [x.market, x]));
  const sides = foot ? [["1", m.home], ["X", "Draw"], ["2", m.away]] : [["H", m.home], ["A", m.away]];
  const markets = [...m.options.reduce((g, x) => { const k = x.place?.where ?? "Other"; return g.set(k, [...(g.get(k) ?? []), x]); }, new Map())];
  return <div className="stack loose" style={{ maxWidth: 720, margin: "auto" }}>
    <header className="stack tight" style={{ paddingTop: 12 }}><button className="link" style={{ justifySelf: "start" }} onClick={() => nav(-1)}>Back</button>
      <div className="mhead"><p className="small">{m.league_name}, {date(m.kickoff, { weekday: "short", day: "numeric", month: "short" })}, {clock(m.kickoff)}</p><h1><span><Crest src={m.logo_h} name={m.home} size={52} />{m.home}<Form list={m.form[0]} /></span><i>{m.state !== "scheduled" && m.hs != null ? `${m.hs}–${m.as}` : "v"}</i><span><Crest src={m.logo_a} name={m.away} size={52} />{m.away}<Form list={m.form[1]} /></span></h1></div></header>
    <div><div className={"tribar " + m.sport}>{sides.map(([k]) => <span key={k} className={{ 1: "h", H: "h", X: "d", 2: "a", A: "a" }[k]} style={{ flex: Math.max(.12, o[k].p) }}>{pct(o[k].p)}</span>)}</div><div className="triname">{sides.map(([k, n]) => <span className="cut" key={k}>{n}</span>)}</div></div>
    {m.grid && <section className="stack"><h2>Score map</h2><ScoreMap grid={m.grid} home={m.home} away={m.away} /></section>}
    {m.pick && <section className="stack"><h2>The pick</h2><div className="card pick"><div className="row between"><div className="grow stack tight"><h3>{m.pick.label}</h3><p className="small"><Where o={m.pick} /></p><p className="small"><Price o={m.pick} /></p></div><Chance p={m.pick.p} price={m.pick.price_known ? m.pick.price : null} size={92} /></div>{m.pick.place?.means && <p className="small">{m.pick.place.means}</p>}<ul className="small">{m.reasons.map((r) => <li key={r}>{r}</li>)}</ul>{m.state === "scheduled" && <div className="row wrap"><BetButton legs={[{ ...m.pick, id: m.id, home: m.home, away: m.away }]} /><AddPick wide m={m} o={m.pick} /></div>}</div></section>}
    <section className="stats"><div><div className="v num">{m.exp.map((x) => (foot ? x.toFixed(1) : x)).join(" – ")}</div><div className="k">{foot ? "Expected goals" : "Projected score"}</div></div>{foot && m.scores && <div><div className="v num">{m.scores[0].slice(0, 2).join("–")}</div><div className="k">Likeliest score, {pct(m.scores[0][2])}</div></div>}{m.corners && <div><div className="v num">{m.corners}</div><div className="k">Expected corners</div></div>}<div><div className="v num">{m.rating.join(" / ")}</div><div className="k">Team rating</div></div></section>
    <section className="stack"><h2>Pick your own</h2><div className="card list">{markets.map(([name, list]) => <div key={name} className="mkt"><h3 className="small soft">{name}</h3>{list.map((x) => <div className="mk" key={x.market}><b>{x.place?.tap ?? x.label}</b><Bar p={x.p} price={x.price_known ? x.price : null} sport={m.sport} /><b className="num">{pct(x.p)}</b><AddPick m={m} o={x} /></div>)}</div>)}</div><p className="small soft">The bar is our chance. Tap + to put a bet in your slip.</p></section>
    {m.form.some((f) => f.length) && <section className="stack"><h2>Last games</h2><div className="cols" style={{ gap: 14 }}>{[m.home, m.away].map((n, i) => <div className="card list" key={n}><div className="pad small"><b>{n}</b></div>{[...m.form[i]].reverse().map((g) => <div className="row small" style={{ padding: "8px 15px" }} key={g[5]}><Form list={[g]} /><b className="num">{g[1]}–{g[2]}</b><span className="grow cut soft">{g[4] === "H" ? "v" : "at"} {g[3]}</span></div>)}</div>)}</div></section>}
  </div>;
}
const Form = ({ list }) => <span className="formdots">{list.map((g, i) => <span key={i} className={g[0]}>{g[0]}</span>)}</span>;

const ASK = ["What are the best picks today?", "Give me a slip around 2 odds", "Which prices look too high?", "How good is your record?"];
export function Ask() {
  const { user } = useApp(), { data, error, reload } = useLoad("/chat"), [msgs, setMsgs] = useState([]), [left, setLeft] = useState(null), [text, setText] = useState(""), job = useJob(), end = useRef(null);
  useEffect(() => { if (data) { setMsgs(data.messages); setLeft(data.left); } }, [data]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs, job.busy]);
  const send = (t) => { if (!t.trim() || job.busy) return; setText(""); setMsgs((m) => [...m, { role: "user", content: t }]); job.run(async () => { try { const r = await api("/chat", { text: t }); setMsgs((m) => [...m, { role: "assistant", content: r.reply }]); setLeft(r.left); } catch (e) { setMsgs((m) => m.slice(0, -1)); setText(t); throw e; } }); };
  return <div className="chat"><div className="log" aria-live="polite">
    {error ? <Fail error={error} retry={reload} /> : !data ? <Spin /> : !msgs.length && <div className="stack"><h1>Ask about any game</h1><p className="soft">Answers come from the engine's own numbers for the next few days.</p><div className="chips">{ASK.map((a) => <button key={a} onClick={() => send(a)} disabled={!user.active}>{a}</button>)}</div></div>}
    {msgs.map((m, i) => m.role === "user" ? <div key={i} className="bub user">{m.content}</div> : <div key={i} className="bub assistant">{m.content.replace(/\*\*(.+?)\*\*/g, "$1")}</div>)}
    {job.busy && <div className="bub assistant dots" role="status" aria-label="Thinking"><i /><i /><i /></div>}
    {job.error && <div className="note bad" role="alert">{job.error}</div>}<div ref={end} /></div>
    {user.active ? <><form onSubmit={(e) => { e.preventDefault(); send(text); }}><input className="input" aria-label="Your question" placeholder="Ask about a team or a slip" maxLength={1500} value={text} onChange={(e) => setText(e.target.value)} /><button className="btn" aria-label="Send" disabled={job.busy || !text.trim()} style={{ padding: "0 13px" }}><ArrowUp size={19} /></button></form>
      <div className="row between small soft" style={{ padding: "0 16px 10px" }}><span>{left != null && left < 10 ? `${left} questions left today` : ""}</span>{msgs.length > 0 && <button className="link small" style={{ padding: 0 }} onClick={() => job.run(async () => { await api("/chat", undefined, "DELETE"); setMsgs([]); })}>New chat</button>}</div></>
      : <div className="note" style={{ margin: 16 }}>Your access has ended. <Link to="/app/plan">Choose a plan</Link> to keep asking.</div>}</div>;
}

export function Record() {
  const { data, error, reload } = useLoad("/record");
  if (error && !data) return <Fail error={error} retry={reload} />;
  if (!data) return <Spin />;
  const a = data.all, b = data.backtest;
  return <div className="stack loose" style={{ maxWidth: 1028, margin: "auto" }}>
    <Stage title="The record" sub="Picks lock before kick-off. Wins and losses both stay." />
    <div className="stack loose" style={{ width: "100%", maxWidth: 776, margin: "0 auto" }}><section className="stack">
      {a.daily.n ? <div className="stats"><Stat v={pct(a.daily.hit)} k={`${a.daily.won} of ${a.daily.n} daily picks landed`} /><Stat v={pct(a.daily.claimed)} k="What we said it would be" /><Stat v={(a.daily.units > 0 ? "+" : "") + a.daily.units} k={`Profit in stakes, on ${a.daily.priced} picks with a known price`} />{a.value.n > 0 && <Stat v={pct(a.value.hit)} k={`Value picks, ${a.value.won} of ${a.value.n}`} />}{Object.values(a.slips).map((s) => <Stat key={s.name} v={`${s.won} of ${s.n}`} k={s.name + " slips landed"} />)}</div> : <Empty title="No settled picks yet">The first results show here as soon as the first games finish.</Empty>}{data.recent.length > 4 && <div className="card pad stack tight"><b className="small">Last {Math.min(60, data.recent.length)} picks, newest first</b><div className="strip" role="img" aria-label="Won and lost picks in order">{data.recent.slice(0, 60).map((p) => <i key={p.id} className={p.status} />)}</div></div>}</section>
    {data.recent.length > 0 && <section className="stack"><h2>Latest results</h2><div className="card list">{data.recent.slice(0, 30).map((p) => <div className="row between" style={{ padding: "10px 15px" }} key={p.id}><div className="grow"><div className="cut" style={{ fontWeight: 600 }}>{p.label}</div><div className="small soft cut">{date(p.kickoff)}, {p.home} {p.score?.join("–") ?? "v"} {p.away}</div></div><span className="small soft num">{pct(p.p)}</span><Status s={p.status} /></div>)}</div></section>}
    {b && <section className="stack"><div><h2>Test on past seasons</h2><p className="small soft">{date(b.from, { month: "short", year: "numeric" })} to {date(b.to, { month: "short", year: "numeric" })}. The engine only saw games from before each one it picked. This is a test, not money won.</p></div>
      <div className="stats"><Stat v={pct(b.daily_hit)} k={`of ${b.daily_picks.toLocaleString()} daily picks landed`} /><Stat v={pct(b.slips.safe?.hit)} k={`Safe slips landed, average odds ${b.slips.safe?.avg_price}`} /><Stat v={pct(b.slips.balanced?.hit)} k={`Balanced slips landed, average odds ${b.slips.balanced?.avg_price}`} />{b.value && <Stat v={(b.value.roi > 0 ? "+" : "") + (b.value.roi * 100).toFixed(1) + "%"} k={`Return on ${b.value.bets.toLocaleString()} value picks at the best price`} />}</div>
      <Calibration rows={b.calibration} /><a className="btn line" style={{ justifySelf: "start" }} href="/test">See all {b.daily_picks.toLocaleString()} test picks</a>
      <div className="note">Be clear on this: landing often is not the same as making money. Safe picks have short odds, so the same stake on every daily pick lost about {Math.round(-(b.daily_roi ?? 0) * 100)}% in this test, and slips lost about {Math.round(-(b.slips.safe?.roi ?? 0) * 100)}% of stakes over time. Value picks at the best price did best, and even that gain is small and not certain.</div></section>}</div>
  </div>;
}
const Stat = ({ v, k }) => <div><div className="v num">{v}</div><div className="k">{k}</div></div>;
function Calibration({ rows }) {
  return <div className="card pad stack"><h3>When we say 75%, does it land 75%?</h3>{rows.map((r) => <div className="row small" key={r.claimed}><span className="num" style={{ width: 62 }}>Said {pct(r.claimed)}</span><div className="grow bar" role="img" aria-label={`Said ${pct(r.claimed)}, landed ${pct(r.real)}`}><i className="football" style={{ width: r.real * 100 + "%" }} /><b style={{ left: r.claimed * 100 + "%" }} /></div><span className="num" style={{ width: 82, textAlign: "right" }}>Landed {pct(r.real)}</span></div>)}</div>;
}

export function Bets() {
  const { data, error, reload } = useLoad("/bets"), { toast, user } = useApp(), money = (n) => stakes(n, user.sign), job = useJob(), [lim, setLim] = useState(null);
  if (error && !data) return <Fail error={error} retry={reload} />;
  if (!data) return <Spin />;
  const s = data.stats, over = s.limit && s.month > s.limit;
  return <div className="stack loose" style={{ maxWidth: 1028, margin: "auto" }}><Stage title="My bets" /><div className="stack loose" style={{ width: "100%", maxWidth: 720, margin: "0 auto" }}>
    <div className="stats"><Stat v={<span className={s.profit < 0 ? "loss" : "win"}>{s.profit < 0 ? "−" : "+"}{money(Math.abs(s.profit))}</span>} k="Profit so far" /><Stat v={s.settled ? pct(s.won / s.settled) : "–"} k={`${s.won} of ${s.settled} won`} /><Stat v={money(s.month)} k={s.limit ? `Staked this month, limit ${money(s.limit)}` : "Staked this month"} /></div>
    {over && <div className="note bad">You have passed your monthly limit. It is a good time to stop until next month.</div>}
    <form className="row" style={{ alignItems: "end" }} onSubmit={(e) => { e.preventDefault(); job.run(async () => { await api("/me", { stake_limit: Number(lim) || null }, "PATCH"); toast("Limit saved"); reload(); }); }}><label className="field grow">Monthly limit ({user.sign.trim()})<input inputMode="numeric" placeholder="No limit set" value={lim ?? s.limit ?? ""} onChange={(e) => setLim(e.target.value.replace(/\D/g, ""))} /></label><button className="btn line" disabled={job.busy || lim == null}>Save</button></form>{job.error && <div className="note bad">{job.error}</div>}
    {data.bets.length ? <div className="card list">{data.bets.map((b) => <div className="row between" style={{ padding: "10px 15px" }} key={b.id}><div className="grow"><div className="cut" style={{ fontWeight: 600 }}>{b.label}</div><div className="small soft cut">{b.title}, {money(b.stake)} at {b.odds.toFixed(2)}</div></div><Status s={b.status} />{b.status === "open" && <button className="icon" aria-label={"Remove " + b.label} onClick={() => api("/bets/" + b.id, undefined, "DELETE").then(reload, (e) => toast(e.message))}><Trash2 size={16} /></button>}</div>)}</div> : <Empty title="Nothing here yet">Open a pick and tap Track. Results fill in by themselves.</Empty>}
  </div></div>;
}
