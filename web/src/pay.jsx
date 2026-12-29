import { Check, ChevronRight, Copy, Landmark, QrCode } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { burst } from "./pop.js";
import { api, date, Fail, Spin, useApp, useJob, useLoad } from "./lib.jsx";

const two = (n) => String(n).padStart(2, "0");
/** The time left, as a bubble that empties. */
function Timer({ left, total }) {
  const end = useMemo(() => Date.now() + left * 1000, [left]), [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.round((end - now) / 1000));
  return <span className="cb time" role="timer" aria-label={`${Math.ceil(s / 60)} minutes left`} style={{ "--p": s / (total * 60), "--d": "74px" }}><b className="num">{two(Math.floor(s / 60))}:{two(s % 60)}</b></span>;
}
function CopyRow({ label, value, copy = value, big }) {
  const [ok, setOk] = useState(false), { toast } = useApp();
  const go = () => navigator.clipboard.writeText(copy).then(() => { setOk(true); setTimeout(() => setOk(false), 1600); }, () => toast("Press and hold the text to copy"));
  return <div className="row between pad"><div className="grow"><div className="small soft">{label}</div><div className={big ? "num copyv big" : "copyv"}>{value}</div></div><button type="button" className="btn line mini" onClick={go} aria-label={"Copy " + label.toLowerCase()}>{ok ? <Check size={16} /> : <Copy size={16} />}{ok ? "Copied" : "Copy"}</button></div>;
}
function Qr({ value }) {
  const [svg, setSvg] = useState(null);
  const show = async () => { const make = (await import("qrcode-generator")).default, q = make(0, "M"); q.addData(value); q.make(); const n = q.getModuleCount(); let d = ""; for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`; setSvg({ n, d }); };
  return svg ? <div className="pad" style={{ display: "grid", justifyItems: "center", gap: 8 }}><svg role="img" aria-label="QR code of the address" width="176" height="176" viewBox={`-2 -2 ${svg.n + 4} ${svg.n + 4}`} shapeRendering="crispEdges" style={{ borderRadius: 12, background: "#fff" }}><path d={svg.d} fill="#0b2a22" /></svg><span className="small soft">It holds the address only. Type the amount yourself.</span></div>
    : <button type="button" className="row pad qrb" onClick={show}><QrCode size={17} />Show QR code</button>;
}

export function Plan() {
  const { user, refresh, toast } = useApp(), [live, setLive] = useState(false), { data, error, reload } = useLoad("/pay", live ? 10 : 0), [pid, setPid] = useState(null), [done, setDone] = useState(null), job = useJob(), was = useRef(null), top = useRef(null);
  const order = data?.order ?? null;
  // The owner approves by hand, so the page watches for the answer by itself.
  useEffect(() => {
    if (!data) return;
    setLive(!!order);
    const ended = was.current && !order && data.history.find((h) => h.id === was.current);
    was.current = order?.id ?? null;
    if (ended) { setDone(ended); if (ended.status === "paid") refresh(); }
  }, [data]); // eslint-disable-line
  useEffect(() => { if (done?.status === "paid") burst(top.current); }, [done]);
  useEffect(() => { scrollTo({ top: 0, behavior: "instant" }); }, [order?.id, order?.status, done]);
  if (error && !data) return <Fail error={error} retry={reload} />;
  if (!data) return <Spin />;
  const wrap = (x) => <div className="stack loose" style={{ maxWidth: 480, margin: "auto", paddingTop: 20 }}>{x}{data.support && <p className="small soft">Need help? {data.support}</p>}</div>;
  if (done?.status === "paid" && !order) return wrap(<><header className="row between"><div className="grow stack tight"><h1>You are in</h1><p className="soft">{done.days} days added. Your access runs until {date(user.access_until, { day: "numeric", month: "long" })}.</p></div><span className="cb" ref={top} aria-hidden="true" style={{ "--p": 1, "--d": "74px" }}><b><Check size={30} strokeWidth={3} style={{ display: "block" }} /></b></span></header><Link className="btn big" to="/app">Open today's picks</Link></>);
  if (order?.status === "review") return wrap(<><header className="row between"><div className="grow stack tight"><h1>We are checking it</h1><p className="soft">You can close this page. We email you when your days are added.</p></div><span className="cb wait" aria-hidden="true" style={{ "--p": .5, "--d": "74px" }} /></header><div className="card list"><div className="row between pad"><span className="soft">Amount</span><b className="num">{order.amount}</b></div><div className="row between pad"><span className="soft">For</span><span>{order.plan_name}, {order.days} days</span></div><div className="row between pad"><span className="soft">Order</span><span className="num">{order.id}</span></div></div></>);
  if (order) return wrap(<Send key={order.id} o={order} minutes={data.minutes} job={job} reload={reload} />);
  const plan = data.plans.find((p) => p.id === pid) ?? data.plans[0];
  const start = (way) => job.run(async () => { setDone(null); await api("/pay/order", { plan_id: plan.id, way: way.id }); await reload(); });
  return wrap(<>
    <header className="stack tight"><h1>{user.active ? "Add more days" : "Choose how to pay"}</h1><p className="soft">{user.admin && !user.access_until ? "Your admin access never runs out. This is the page buyers see." : user.active ? `${user.plan === "trial" ? "Your free days run" : "Your access runs"} until ${date(user.access_until, { day: "numeric", month: "long" })}. New days are added on top.` : "Every pick, every match, both slips and the chat. Nothing renews by itself."}</p></header>
    {done?.status === "rejected" && <div className="note bad" role="alert">{done.note || "We could not find that payment."} If you did send it, do not pay again. Contact us with order {done.id}.</div>}
    {data.plans.length > 1 ? <div className="card list" role="radiogroup" aria-label="Plan">{data.plans.map((p) => <label className="row between pad" key={p.id}><span className="row"><input type="radio" name="plan" checked={p.id === plan.id} onChange={() => setPid(p.id)} /><span><b>{p.name}</b><br /><span className="small soft">{p.days} days</span></span></span><span className="num" style={{ fontSize: 21 }}>{p.price}</span></label>)}</div>
      : <div className="card pad row between"><span><b>{plan.name}</b><br /><span className="small soft">{plan.days} days</span></span><span className="num" style={{ fontSize: 27 }}>{plan.price}</span></div>}
    {data.ways.length ? <section className="stack"><h2>Pay with</h2><div className="card list">{data.ways.map((w) => <button key={w.id} className="row between pad way" disabled={job.busy} onClick={() => start(w)}><span className="coin" data-c={w.asset ?? "bank"} aria-hidden="true">{w.method === "bank" ? <Landmark size={18} /> : w.asset === "USDT" ? "₮" : "$"}</span><span className="grow"><b>{w.name}</b><br /><span className="small soft">{w.network ?? "From any bank app"}</span></span><span className="num">{w.method === "bank" ? plan.price : `${plan.coin} ${w.asset}`}</span><ChevronRight size={18} className="soft" /></button>)}</div></section>
      : <div className="note">Payments open soon. Please check back.</div>}
    {job.error && <div className="note bad" role="alert">{job.error}</div>}
    {data.history.length > 0 && <section className="stack"><h2>Past payments</h2><div className="card list">{data.history.map((h) => <div className="row between small pad" key={h.id}><span>{h.plan_name}, {date(h.created_at)}<br /><span className="soft">{h.id}</span></span><span className="row"><b className="num">{h.amount}</b><span className={"tag " + (h.status === "paid" ? "won" : "lost")}>{h.status === "paid" ? "Paid" : "Not found"}</span></span></div>)}</div></section>}</>);
}

function Send({ o, minutes, job, reload }) {
  const [v, setV] = useState(""), bank = o.method === "bank", t = o.to;
  const sent = (e) => { e.preventDefault(); job.run(async () => { await api(`/pay/order/${o.id}/sent`, { proof: v }); await reload(); }); };
  const back = () => job.run(async () => { await api(`/pay/order/${o.id}/cancel`, {}); await reload(); });
  return <>
    <header className="row between"><div className="grow stack tight"><h1>Send {o.amount}</h1><p className="soft">{bank ? "By bank transfer, exactly this amount" : <>On <b>{t.network}</b>, exactly this amount</>}</p></div>{!o.late && <Timer left={o.left} total={minutes} />}</header>
    {o.late ? <div className="note">Time is up. If you already sent it, tell us below and do not pay again. If not, <button type="button" className="link" onClick={back} disabled={job.busy}>start again</button>.</div>
      : <div className="card list">{bank ? <><CopyRow label="Account number" value={t.number} big /><div className="pad"><div className="small soft">Bank and name</div><div className="copyv">{t.bank}, {t.name}</div></div><CopyRow label="Amount" value={o.amount} copy={o.copy} /><CopyRow label="Write this as the note" value={o.id} /></> : <><CopyRow label="To this address" value={t.address} /><CopyRow label="Amount" value={o.amount} copy={o.copy} /><Qr value={t.address} /></>}</div>}
    {!bank && !o.late && <p className="small soft">Only send {t.asset} on {t.network}. Another coin or network can lose the money. The network fee is extra.</p>}
    <form className="stack" onSubmit={sent}><label className="field">{bank ? "Name on the account you paid from" : "Transaction hash"}<input required value={v} onChange={(e) => setV(e.target.value)} autoComplete={bank ? "name" : "off"} autoCapitalize={bank ? "words" : "none"} spellCheck={false} placeholder={bank ? "" : "Paste it from your wallet"} /></label>{job.error && <div className="note bad" role="alert">{job.error}</div>}<button className="btn gold big" disabled={job.busy || v.trim().length < 2}>I have sent it</button></form>
    <div className="row between small soft"><span>Order {o.id}, also in your email</span>{!o.late && <button type="button" className="link small" onClick={back} disabled={job.busy}>Pay another way</button>}</div></>;
}
