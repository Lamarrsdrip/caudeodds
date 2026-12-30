import { Copy } from "lucide-react";
import { useState } from "react";
import { burst } from "./pop.js";
import { api, Sheet, useApp } from "./lib.jsx";

const NAMES = { sportybet: "SportyBet", stake: "Stake" };
/** Where the tap goes: the ready slip when there is a code or link, else the bookmaker's own page. */
function target(b, slip, links) {
  if (b === "sportybet") return slip?.code ? { url: "https://sportybet.com/?shareCode=" + slip.code, ready: true } : { url: links.sportybet, ready: false };
  return slip?.stake ? { url: slip.stake, ready: true } : { url: links.stake, ready: false };
}
export function Choose({ onPick, onClose }) {
  const { config } = useApp();
  return <Sheet title="Where do you bet?" onClose={onClose}><div className="row">{Object.keys(config?.links ?? NAMES).map((k) => <button key={k} className="btn line grow" onClick={(e) => { burst(e.currentTarget, k === "stake" ? "#a4d9f5" : "#ffb06b"); onPick(k); }}>{NAMES[k]}</button>)}</div><p className="small soft">You choose once. We open it for you and never ask for your password there.</p></Sheet>;
}
/** The picks as plain lines, in the bookmaker's own words. */
export const listText = (legs) => legs.map((l, i) => `${legs.length > 1 ? i + 1 + ". " : ""}${l.home} v ${l.away}: ${l.place ? `${l.place.where}, ${l.place.tap}` : l.label}`).join("\n");

/** Opens SportyBet with the match already searched. Its slip keeps every pick while you go to the next one. */
export function Taps({ legs, sporty, admin }) {
  const { config } = useApp(), [seen, setSeen] = useState([]), site = config?.sporty || (admin ? "https://www.sportybet.com/ng" : ""), at = (q) => `${site}/m/search?key=${encodeURIComponent(q)}`;
  const Go = ({ l, q, children, ...x }) => <a {...x} href={at(q)} target="_blank" rel="noopener noreferrer" onClick={() => setSeen((s) => [...new Set([...s, l.id])])}>{children}</a>;
  return <ol className="taps">{legs.map((l) => { const f = sporty && site && l.place?.find, on = seen.includes(l.id); return <li key={l.id} className={on ? "on" : ""}><div className="row between"><div className="grow"><div>{l.home} v {l.away}{l.when ? `, ${l.when}` : ""}</div>{l.place && <div className="soft">{l.place.where}</div>}<b>{l.place?.tap ?? l.label}</b></div>{f && <Go l={l} q={f[0]} className={"btn mini" + (on ? " line" : "")} aria-label={`Find ${l.home} v ${l.away} on SportyBet`}>{on ? "Again" : "Find"}</Go>}</div>{f && on && f[1] !== f[0] && <div className="small soft">Not there? <Go l={l} q={f[1]} className="link">Search {f[1]}</Go></div>}</li>; })}</ol>;
}

/** The booking code itself, right under the slip's name: tap it to copy, or open the whole slip. Nothing shows until there is one. */
export function SlipCode({ slip }) {
  const { user, config, toast } = useApp();
  if (!slip.code || !config?.links?.sportybet || user?.bookmaker === "stake") return null;
  const copy = async () => { try { await navigator.clipboard.writeText(slip.code); toast("Code copied"); } catch { toast("The code is " + slip.code); } };
  return <div className="row between"><button type="button" className="code" onClick={copy} aria-label={`Copy SportyBet code ${slip.code}`}><span className="soft">SportyBet code</span><b className="num">{slip.code}</b><Copy size={15} aria-hidden="true" /></button><a className="btn mini" href={target("sportybet", slip, {}).url} target="_blank" rel="noopener noreferrer">Open</a></div>;
}
/** With a booking code the whole slip opens ready. Without one, a short list says what to tap. */
export function BetButton({ slip, legs, big }) {
  const { user, setUser, config } = useApp(), [ask, setAsk] = useState(false), [how, setHow] = useState(null), mine = user?.bookmaker, all = slip?.legs ?? legs;
  if (!user) return null;
  // Opened first: phones block a new window that comes after waiting for something.
  const go = (b) => { const t = target(b, slip, config?.links ?? {}); if (t.ready) window.open(t.url, "_blank", "noopener"); else setHow({ b, url: t.url }); };
  const choose = (b) => { setAsk(false); go(b); api("/me", { bookmaker: b }, "PATCH").then((r) => setUser(r.user), () => undefined); };
  return <><button className={big ? "btn gold grow" : "btn mini"} onClick={() => (mine ? go(mine) : setAsk(true))}>{mine ? `Bet on ${NAMES[mine]}` : "Place this bet"}</button>{ask && <Choose onPick={choose} onClose={() => setAsk(false)} />}
    {how && <Sheet title={`On ${NAMES[how.b]}`} onClose={() => setHow(null)}><p className="small soft">{how.b === "sportybet" && config?.sporty ? `Press Find, then tap the bet shown here.${all.length > 1 ? " SportyBet keeps them all in one slip." : ""}` : "Find each match and tap these."}</p>
      <Taps legs={all} sporty={how.b === "sportybet"} />
      <a className={how.b === "sportybet" ? "btn line" : "btn gold"} href={how.url} target="_blank" rel="noopener noreferrer" onClick={() => { navigator.clipboard?.writeText(listText(all)).catch(() => undefined); }}>Copy the list and open {NAMES[how.b]}</a></Sheet>}</>;
}
export function BookmakerRow() {
  const { user, setUser, toast } = useApp(), [ask, setAsk] = useState(false);
  const pick = (b) => { setAsk(false); api("/me", { bookmaker: b }, "PATCH").then((r) => { setUser(r.user); toast(NAMES[b] + " is set"); }, (e) => toast(e.message)); };
  return <div className="row between pad"><span><b>Bookmaker</b><br /><span className="small soft">{user.bookmaker ? `${NAMES[user.bookmaker]} opens when you tap Bet` : "SportyBet or Stake"}</span></span><button className="btn line mini" onClick={() => setAsk(true)}>{user.bookmaker ? "Change" : "Choose"}</button>{ask && <Choose onPick={pick} onClose={() => setAsk(false)} />}</div>;
}
