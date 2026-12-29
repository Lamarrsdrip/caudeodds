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
export function BetButton({ slip, text }) {
  const { user, setUser, config, toast } = useApp(), [ask, setAsk] = useState(false), mine = user?.bookmaker;
  if (!user) return null;
  const go = (b) => {
    const t = target(b, slip, config?.links ?? {});
    // Opened first: phones block a new window that comes after waiting for something.
    window.open(t.url, "_blank", "noopener");
    if (!t.ready) navigator.clipboard?.writeText(text).then(() => toast(`Pick copied. Find it on ${NAMES[b]}.`), () => undefined);
  };
  const choose = (b) => { setAsk(false); go(b); api("/me", { bookmaker: b }, "PATCH").then((r) => setUser(r.user), () => undefined); };
  return <><button className="btn mini" onClick={() => (mine ? go(mine) : setAsk(true))}>{mine ? `Bet on ${NAMES[mine]}` : "Place this bet"}</button>{ask && <Choose onPick={choose} onClose={() => setAsk(false)} />}</>;
}
export function BookmakerRow() {
  const { user, setUser, toast } = useApp(), [ask, setAsk] = useState(false);
  const pick = (b) => { setAsk(false); api("/me", { bookmaker: b }, "PATCH").then((r) => { setUser(r.user); toast(NAMES[b] + " is set"); }, (e) => toast(e.message)); };
  return <div className="row between pad"><span><b>Bookmaker</b><br /><span className="small soft">{user.bookmaker ? `${NAMES[user.bookmaker]} opens when you tap Bet` : "SportyBet or Stake"}</span></span><button className="btn line mini" onClick={() => setAsk(true)}>{user.bookmaker ? "Change" : "Choose"}</button>{ask && <Choose onPick={pick} onClose={() => setAsk(false)} />}</div>;
}
