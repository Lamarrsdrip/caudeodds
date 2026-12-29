import { Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { BookmakerRow } from "./bet.jsx";
import { HomeScreenRow } from "./install.jsx";
import { api, Brand, date, daysLeft, deviceId, Fail, money, Seg, Sheet, Spin, useApp, useJob, useLoad } from "./lib.jsx";

export function Auth({ mode }) {
  const { user, setUser, config } = useApp(), job = useJob(), nav = useNavigate(), [sp] = useSearchParams(), [f, setF] = useState({ email: "", password: "", name: "", code: "", adult: false }), [step, setStep] = useState(mode);
  useEffect(() => { setStep(mode); job.setError(""); }, [mode]); // eslint-disable-line
  if (user) return <Navigate to="/app" replace />;
  const on = (k) => ({ value: f[k], onChange: (e) => setF({ ...f, [k]: e.target.value }) }), join = step === "join";
  const go = (e) => { e.preventDefault(); job.run(async () => {
    if (step === "forgot") { await api("/auth/forgot", { email: f.email }); return setStep("reset"); }
    const r = join ? await api("/auth/register", { email: f.email, password: f.password, name: f.name, adult: f.adult, device: deviceId(), ref: sp.get("ref") || undefined }) : step === "reset" ? await api("/auth/reset", { email: f.email, code: f.code, password: f.password }) : await api("/auth/login", { email: f.email, password: f.password });
    setUser(r.user); return nav(join && !r.trial ? "/app/plan" : "/app");
  }); };
  return <><header className="top"><div className="in"><a href="/" className="brand"><Brand /></a></div></header><div className="auth stack">
    <h1>{{ join: `Start your ${config?.trial_days ?? 3} free days`, login: "Sign in", forgot: "Reset your password", reset: "Enter your code" }[step]}</h1>
    {join && <p className="soft">Full access, no card needed.</p>}{step === "reset" && <p className="soft">We sent a 6-digit code to {f.email}.</p>}
    <form className="stack" onSubmit={go}>
      {join && <label className="field">Name<input required autoComplete="name" maxLength={60} {...on("name")} /></label>}
      {step !== "reset" && <label className="field">Email<input required type="email" autoComplete="email" {...on("email")} /></label>}
      {step === "reset" && <label className="field">Code<input required inputMode="numeric" autoComplete="one-time-code" {...on("code")} /></label>}
      {step !== "forgot" && <label className="field">{step === "reset" ? "New password" : "Password"}<input required type="password" minLength={step === "login" ? undefined : 8} autoComplete={step === "login" ? "current-password" : "new-password"} {...on("password")} /></label>}
      {join && <label className="check"><input type="checkbox" required checked={f.adult} onChange={(e) => setF({ ...f, adult: e.target.checked })} /><span>I am 18 or older and I agree to the <a href="/terms" target="_blank" rel="noreferrer">terms</a>.</span></label>}
      {job.error && <div className="note bad" role="alert">{job.error}</div>}
      <button className="btn" disabled={job.busy}>{{ join: "Create account", login: "Sign in", forgot: "Send code", reset: "Save password" }[step]}</button></form>
    <div className="row between small">{join ? <span>Have an account? <Link to="/login">Sign in</Link></span> : <span>New here? <Link to="/join">Start free</Link></span>}{step === "login" && <button className="link small" onClick={() => setStep("forgot")}>Forgot password</button>}</div>
  </div></>;
}

export function Plan() {
  const { user, refresh, toast } = useApp(), { data, error, reload } = useLoad("/pay"), [sp, setSp] = useSearchParams(), job = useJob(), [pid, setPid] = useState(null), [how, setHow] = useState(null), [f, setF] = useState({ sender: "", reference: "", proof: undefined, net: 0 });
  const ref = sp.get("ref");
  useEffect(() => {
    if (!ref) return undefined;
    let n = 0, stop = false;
    const look = async () => { const r = await api("/pay/" + ref).catch(() => null); if (stop) return; if (r?.status === "paid") { toast("Payment received. You are in."); setSp({}); refresh(); reload(); } else if (++n < 20 && r?.status !== "expired") setTimeout(look, 4000); };
    look();
    return () => { stop = true; };
  }, [ref]); // eslint-disable-line
  if (error && !data) return <Fail error={error} retry={reload} />;
  if (!data) return <Spin />;
  const plan = data.plans.find((p) => p.id === pid) ?? data.plans[0], ways = [data.bank && ["bank", "Bank transfer"], data.wallets.length && ["crypto", "Crypto"]].filter(Boolean), way = how ?? ways[0]?.[0], w = data.wallets[f.net], waiting = data.history.find((h) => h.status === "review");
  const copy = (t) => navigator.clipboard.writeText(t).then(() => toast("Copied"), () => toast("Press and hold to copy"));
  const file = (e) => { const x = e.target.files[0]; if (!x) return; if (x.size > 2_800_000) return job.setError("That picture is too large. Use one under 2.8 MB."); const r = new FileReader(); r.onload = () => setF((o) => ({ ...o, proof: r.result })); r.readAsDataURL(x); };
  const send = (e) => { e.preventDefault(); job.run(async () => { await api("/pay/manual", { plan_id: plan.id, method: way, sender: f.sender, reference: f.reference, proof: f.proof, ...(way === "crypto" ? { network: w.asset + "-" + w.network } : {}) }); setF({ sender: "", reference: "", proof: undefined, net: 0 }); reload(); }); };
  return <div className="stack loose" style={{ maxWidth: 520, margin: "auto" }}>
    <header className="stack tight" style={{ paddingTop: 20 }}><h1>{user.active ? "Your plan" : "Choose a plan"}</h1><p className="soft">{user.active ? `${user.plan === "trial" ? "Free trial" : "Full access"} until ${date(user.access_until, { day: "numeric", month: "long" })}. Extra days are added on top.` : "Every pick, every match, both slips and the chat. Nothing renews by itself."}</p></header>
    {ref && <div className="note">Checking your payment. This can take a minute.</div>}
    {waiting && <div className="note">We are checking your {money(waiting.amount, waiting.currency)} payment. You get an email when access is on.</div>}
    <div className="card list" role="radiogroup" aria-label="Plan">{data.plans.map((p) => <label className="row between pad" key={p.id} style={{ cursor: "pointer" }}><span className="row"><input type="radio" name="plan" checked={p.id === plan.id} onChange={() => setPid(p.id)} style={{ accentColor: "var(--navy)" }} /><span><b>{p.name}</b><br /><span className="small soft">{p.days} days</span></span></span><span className="num" style={{ fontSize: 19 }}>{p.price}</span></label>)}</div>
    {data.pay ? <section className="stack"><button className="btn gold big" disabled={job.busy} onClick={() => job.run(async () => { location.href = (await api("/pay/start", { plan_id: plan.id })).url; })}>{job.busy ? "Opening" : `Pay ${plan.price}`}</button><p className="small soft" style={{ textAlign: "center" }}>{data.ways}. Secure payment by XauCloud Pay.</p></section>
      : !waiting && (ways.length ? <section className="stack">{ways.length > 1 && <Seg label="How to pay" value={way} onChange={setHow} options={ways} />}
        <form className="card pad stack" onSubmit={send}>
          {way === "bank" ? <div className="stack tight"><p>Send <b className="num">{plan.price}</b> to:</p><div className="row between"><span><b>{data.bank.bank_name}</b><br />{data.bank.account_name}<br /><span className="num" style={{ fontSize: 18 }}>{data.bank.account_number}</span></span><button type="button" className="icon" aria-label="Copy account number" onClick={() => copy(data.bank.account_number)}><Copy size={17} /></button></div></div>
            : <div className="stack tight">{data.wallets.length > 1 && <label className="field">Coin<select value={f.net} onChange={(e) => setF({ ...f, net: Number(e.target.value) })}>{data.wallets.map((x, i) => <option key={x.address} value={i}>{x.asset} on {x.network}</option>)}</select></label>}<p>Send exactly <b className="num">{plan.coin} {w.asset}</b> on <b>{w.network}</b> to:</p><div className="row between"><span className="num grow" style={{ overflowWrap: "anywhere" }}>{w.address}</span><button type="button" className="icon" aria-label="Copy address" onClick={() => copy(w.address)}><Copy size={17} /></button></div></div>}
          {way === "bank" && <label className="field">Name on the sending account<input required value={f.sender} onChange={(e) => setF({ ...f, sender: e.target.value })} /></label>}
          <label className="field">{way === "bank" ? "Transfer reference or session ID" : "Transaction hash"}<input required minLength={3} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value.trim() })} /></label>
          <label className="field">Receipt picture <span className="soft">Optional, helps us check faster</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={file} /></label>
          <button className="btn" disabled={job.busy}>I have paid</button></form></section> : <div className="note">Payments open soon. Please check back.</div>)}
    {job.error && <div className="note bad" role="alert">{job.error}</div>}
    {data.history.length > 0 && <section className="stack tight"><h2>Payments</h2><div className="card list">{data.history.map((h) => <div className="row between small" style={{ padding: "10px 15px" }} key={h.id}><span>{h.plan_name}, {date(h.created_at)}{h.note ? <><br /><span className="loss">{h.note}</span></> : null}</span><span className="row"><b className="num">{money(h.amount, h.currency)}</b><span className={"tag " + (h.status === "paid" ? "won" : h.status === "rejected" ? "lost" : "")}>{{ paid: "Paid", review: "Checking", rejected: "Not accepted", pending: "Not finished", expired: "Not finished" }[h.status]}</span></span></div>)}</div></section>}
  </div>;
}

export function Me() {
  const { user, setUser, config, toast } = useApp(), [pw, setPw] = useState(false), [del, setDel] = useState(false), job = useJob(), [push, setPush] = useState(typeof Notification !== "undefined" && Notification.permission === "granted");
  const save = (b) => api("/me", b, "PATCH").then((r) => setUser(r.user), (e) => toast(e.message)), link = location.origin + "/join?ref=" + user.ref_code;
  const enable = () => job.run(async () => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("On iPhone, add ClaudeOdds to your Home Screen first, then open it from there.");
    if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked in your phone settings.");
    const reg = await navigator.serviceWorker.ready, key = Uint8Array.from(atob(config.push_key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    await api("/push", (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })).toJSON()); setPush(true); toast("Alerts are on");
  });
  return <div className="stack loose" style={{ maxWidth: 520, margin: "auto" }}>
    <header style={{ paddingTop: 20 }}><h1>{user.name}</h1><p className="soft">{user.email}</p></header>
    <div className="card list"><Link className="row between pad" to="/app/plan" style={{ textDecoration: "none" }}><span><b>{user.active ? (user.plan === "trial" ? "Free trial" : "Full access") : "No plan"}</b><br /><span className="small soft">{user.active ? `${daysLeft(user.access_until)} days left` : "Choose a plan to open the picks"}</span></span><span className="btn mini">{user.active ? "Add days" : "See plans"}</span></Link><Link className="row between pad" to="/app/bets" style={{ textDecoration: "none" }}><span><b>My bets</b><br /><span className="small soft">Your own profit and monthly limit</span></span><span className="btn line mini">Open</span></Link><BookmakerRow /><HomeScreenRow /></div>
    <section className="stack"><h2>Alerts and emails</h2><div className="card list">{!push && <div className="row between pad"><span>Alerts on this phone</span><button className="btn mini" onClick={enable} disabled={job.busy}>Turn on</button></div>}{[["picks", "Alert: daily picks are ready"], ["results", "Alert: my bets and slips"], ["mail_picks", "Email: daily picks"], ["mail_week", "Email: weekly results"]].map(([k, t]) => <label className="row between pad check" key={k}><span>{t}</span><input type="checkbox" checked={user.notify[k]} onChange={(e) => save({ notify: { ...user.notify, [k]: e.target.checked } })} /></label>)}</div>{job.error && <div className="note bad">{job.error}</div>}</section>
    <section className="stack"><h2>Invite a friend</h2><div className="card pad stack tight"><p className="small soft">They get {(config?.trial_days ?? 3) + (config?.referral_days ?? 2)} free days instead of {config?.trial_days ?? 3}.</p><div className="row"><span className="grow cut num">{link.replace(/^https?:\/\//, "")}</span><button className="btn line mini" onClick={() => navigator.clipboard.writeText(link).then(() => toast("Link copied"), () => toast(link))}>Copy</button></div></div></section>
    <div className="row wrap"><button className="btn line" onClick={() => setPw(true)}>Change password</button><button className="btn line" onClick={() => api("/auth/logout", {}).finally(() => location.assign("/"))}>Sign out</button><button className="link small loss" onClick={() => setDel(true)}>Delete account</button></div>
    {config?.support && <p className="small soft">Need help? {config.support}</p>}
    {pw && <Secret title="Change password" fields={[["current", "Current password"], ["next", "New password"]]} action="Save" onClose={() => setPw(false)} run={async (v) => { await api("/me/password", v); toast("Password changed"); }} />}
    {del && <Secret title="Delete account" text="This removes your account, bets and chats for good. Remaining days are lost." fields={[["password", "Your password"]]} action="Delete my account" bad onClose={() => setDel(false)} run={async (v) => { await api("/me", v, "DELETE"); location.assign("/"); }} />}
  </div>;
}
export function Secret({ title, text, fields, action, bad, run, onClose }) {
  const [v, setV] = useState({}), job = useJob();
  return <Sheet title={title} onClose={onClose}>{text && <p className="small soft">{text}</p>}<form className="stack" onSubmit={(e) => { e.preventDefault(); job.run(async () => { await run(v); onClose(); }); }}>{fields.map(([k, l]) => <label className="field" key={k}>{l}<input type="password" required value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></label>)}{job.error && <div className="note bad" role="alert">{job.error}</div>}<div className="row"><button className={"btn " + (bad ? "bad" : "")} disabled={job.busy}>{action}</button><button type="button" className="btn line" onClick={onClose}>Cancel</button></div></form></Sheet>;
}
