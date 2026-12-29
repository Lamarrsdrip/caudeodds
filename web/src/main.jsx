import { CalendarDays, ChartNoAxesColumn, MessageSquare, Target, UserRound } from "lucide-react";
import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigationType } from "react-router-dom";
import { Auth, Me } from "./account.jsx";
import { Plan } from "./pay.jsx";
import { api, Brand, Ctx, daysLeft, Spin, useApp, Source } from "./lib.jsx";
import { Ask, Bets, Match, Matches, Picks, Record } from "./pages.jsx";
import { InstallBar } from "./install.jsx";
import { MySlip } from "./myslip.jsx";
import "./feel.js";
import "./style.css";

const Admin = lazy(() => import("./admin.jsx"));
const TABS = [["/app", "Picks", Target], ["/app/matches", "Matches", CalendarDays], ["/app/ask", "Ask", MessageSquare], ["/app/record", "Record", ChartNoAxesColumn], ["/app/me", "Me", UserRound]];

function Shell() {
  const { user } = useApp(), { pathname } = useLocation(), chat = pathname === "/app/ask" && user;
  return <><header className="top"><div className="in"><Link to="/app" className="brand"><Brand /></Link><nav className="nav row" style={{ gap: 2 }}>{TABS.map(([p, t]) => <NavLink key={p} to={p} end={p === "/app"}>{t}</NavLink>)}</nav>
    {!user ? <Link className="pill" to="/join">Start free</Link> : user.admin ? <Link className="pill" to="/admin">Admin</Link> : user.plan !== "paid" || !user.active ? <Link className="pill" to="/app/plan">{user.active ? `${daysLeft(user.access_until)} free days left` : "See plans"}</Link> : <span />}</div></header>
    {chat ? <Outlet /> : <main className="main"><Outlet />{/^\/app(\/matches|\/match\/.*|\/record)?$/.test(pathname) && <Source />}</main>}
    <MySlip /><InstallBar /><nav className="tabs" aria-label="Main">{TABS.map(([p, t, I]) => <NavLink key={p} to={p} end={p === "/app"}><I size={21} aria-hidden="true" />{t}</NavLink>)}</nav></>;
}
const Member = () => (useApp().user ? <Outlet /> : <Navigate to="/join" replace />);
const spots = new Map();
/** Going back returns to where you were. Opening something new starts at the top. */
function Scroll() {
  const { pathname, key } = useLocation(), how = useNavigationType();
  useEffect(() => { const y = how === "POP" ? spots.get(key) ?? 0 : 0; scrollTo({ top: y, behavior: "instant" }); const keep = () => spots.set(key, scrollY); addEventListener("scroll", keep, { passive: true }); return () => removeEventListener("scroll", keep); }, [pathname, key, how]);
  return null;
}

/** A crash in one screen shows a way out instead of a blank page. */
class Catch extends Component {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  render() { return this.state.bad ? <div className="auth"><div className="card empty"><b>This screen did not load</b><button className="link" onClick={() => location.assign("/app")}>Open it again</button></div></div> : this.props.children; }
}

function App() {
  const [user, setUser] = useState(undefined), [config, setConfig] = useState(null), [msg, setMsg] = useState(""), t = useRef();
  const refresh = useCallback(() => api("/me").then((r) => setUser(r.user), (e) => setUser((u) => (e.code === 401 ? null : u ?? null))), []);
  const reloadConfig = useCallback(() => api("/config").then(setConfig, () => undefined), []);
  const toast = useCallback((m) => { setMsg(m); clearTimeout(t.current); t.current = setTimeout(() => setMsg(""), 3200); }, []);
  useEffect(() => { refresh(); reloadConfig(); }, [refresh, reloadConfig]);
  const ctx = useMemo(() => ({ user, setUser, config, toast, refresh, reloadConfig }), [user, config, toast, refresh, reloadConfig]);
  if (user === undefined) return <Spin />;
  return <Ctx.Provider value={ctx}><BrowserRouter><Scroll /><Suspense fallback={<Spin />}><Routes>
    <Route path="/join" element={<Auth mode="join" />} /><Route path="/login" element={<Auth mode="login" />} />
    <Route path="/app" element={<Shell />}><Route index element={<Picks />} /><Route path="matches" element={<Matches />} /><Route path="record" element={<Record />} /><Route element={<Member />}><Route path="match/:id" element={<Match />} /><Route path="ask" element={<Ask />} /><Route path="me" element={<Me />} /><Route path="plan" element={<Plan />} /><Route path="bets" element={<Bets />} /></Route></Route>
    <Route path="/admin/*" element={<Admin />} /><Route path="*" element={<Navigate to="/app" replace />} /></Routes></Suspense></BrowserRouter>{msg && <div className="toast" role="status">{msg}</div>}</Ctx.Provider>;
}
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("/sw.js");
createRoot(document.getElementById("root")).render(<Catch><App /></Catch>);
