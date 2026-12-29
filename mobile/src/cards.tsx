import * as Clipboard from "expo-clipboard";
import { useNavigation } from "@react-navigation/native";
import { ChevronDown, ChevronUp, Lock } from "lucide-react-native";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { api, clock, pct } from "./api";
import { useApp } from "./app-state";
import type { Go } from "./nav";
import { C } from "./theme";
import type { Bookmaker, LockedPick, LockedSlip, Option, Pick, Slip, User } from "./types";
import { Bar, Btn, Crest, Field, Note, Row, Sheet, Soft, Status, T, Tag, useJob } from "./ui";

export const BOOK: Record<Bookmaker, string> = { sportybet: "SportyBet", stake: "Stake" };
const TIER: Record<string, string> = { banker: "Banker", strong: "Strong", lean: "Lean" };

export function ChooseBookmaker({ onClose, then }: { onClose: () => void; then?: (b: Bookmaker) => void }) {
  const { setUser, say } = useApp();
  const pick = (b: Bookmaker) => { onClose(); then?.(b); api<{ user: User }>("/me", { bookmaker: b }, "PATCH").then((r) => setUser(r.user), (e: Error) => say(e.message)); };
  return <Sheet title="Where do you bet?" onClose={onClose}><Row>{(Object.keys(BOOK) as Bookmaker[]).map((b) => <View key={b} style={{ flex: 1 }}><Btn kind="line" onPress={() => pick(b)}>{BOOK[b]}</Btn></View>)}</Row><Soft>You choose once. We open it for you and never ask for your password there.</Soft></Sheet>;
}
/** Opens the bookmaker with the slip ready when we have its code, or with the pick copied. */
export function BetButton({ slip, text }: { slip?: Slip; text: string }) {
  const { user, config, say } = useApp(), [ask, setAsk] = useState(false), mine = user?.bookmaker;
  const go = async (b: Bookmaker) => {
    const ready = b === "sportybet" ? slip?.code && "https://sportybet.com/?shareCode=" + slip.code : slip?.stake, url = ready || config?.links[b];
    if (!url) return say("No connection. Try again.");
    if (!ready) { await Clipboard.setStringAsync(text).catch(() => undefined); say(`Pick copied. Find it on ${BOOK[b]}.`); }
    return Linking.openURL(url).catch(() => say(`Could not open ${BOOK[b]}`));
  };
  return <><Btn small onPress={() => (mine ? void go(mine) : setAsk(true))}>{mine ? `Bet on ${BOOK[mine]}` : "Place this bet"}</Btn>{ask && <ChooseBookmaker onClose={() => setAsk(false)} then={(b) => void go(b)} />}</>;
}
export function TrackSheet({ item, onClose }: { item: { id: string; label: string; title: string; p: number; price: number | null }; onClose: () => void }) {
  const { say } = useApp(), job = useJob(), [odds, setOdds] = useState(item.price?.toFixed(2) ?? ""), [stake, setStake] = useState(""), o = Number(odds.replace(",", ".")), s = Number(stake.replace(/\D/g, "")), low = o > 1 && o * item.p < 1;
  return <Sheet title="Track this bet" onClose={onClose}><View><T w="s">{item.label}</T><Soft>{item.title}</Soft></View>
    <Row><View style={{ flex: 1 }}><Field label="Odds you got" keyboardType="decimal-pad" value={odds} onChangeText={setOdds} /></View><View style={{ flex: 1 }}><Field label="Stake (₦)" keyboardType="number-pad" value={stake} onChangeText={setStake} /></View></Row>
    {low && <Soft>These odds are too low. You need {(Math.ceil(100 / item.p) / 100).toFixed(2)} or higher for a fair price.</Soft>}{!!job.error && <Note bad>{job.error}</Note>}
    <Btn busy={job.busy} off={!(o > 1) || !(s > 0)} onPress={() => job.run(async () => { await api("/bets", { ref: item.id, odds: o, stake: s }); say("Added to my bets"); onClose(); })}>Track it</Btn><Soft>This keeps your own record. It does not place the bet.</Soft></Sheet>;
}

export function PriceLine({ o, value }: { o: Option; value?: boolean }) {
  return o.price_known ? <Soft>{value ? "Best price" : "Odds"} <T w="b" size={13.5} num>{((value && o.best_price) || o.price).toFixed(2)}</T> · fair from {o.min_odds.toFixed(2)}</Soft> : <Soft>Take it at <T w="b" size={13.5} num>{o.min_odds.toFixed(2)}</T> or higher</Soft>;
}
export function PickCard({ p }: { p: Pick | LockedPick }) {
  const nav = useNavigation<Go>(), [open, setOpen] = useState(false), [track, setTrack] = useState(false);
  if (p.locked) return <Row style={{ padding: 15 }}><Lock size={16} color={C.soft} /><View style={{ flex: 1 }}><T size={14}>{p.league_name} <Soft>{clock(p.kickoff)}</Soft></T></View><Tag>{TIER[p.tier] ?? p.tier}</Tag></Row>;
  const value = p.kind === "value", price = p.price_known ? (value ? p.best_price ?? p.price : p.price) : null, before = p.status === "open" && Date.parse(p.kickoff) > Date.now(), Chev = open ? ChevronUp : ChevronDown;
  return <View style={{ padding: 15, gap: 12 }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={{ gap: 11 }}>
      <Row between><Soft lines={1} style={{ flex: 1 }}>{p.league_name} · {clock(p.kickoff)}</Soft><Row style={{ gap: 6 }}>{p.free && <Tag>Free today</Tag>}{p.status === "open" && p.live?.state === "live" ? <Tag tone="won">{p.live.hs}–{p.live.as}</Tag> : p.status === "open" && !value ? <Tag>{TIER[p.tier] ?? p.tier}</Tag> : <Status s={p.status} />}</Row></Row>
      <Row><View style={{ width: 46, height: 38 }}><Crest src={p.logo_h} name={p.home} size={28} ring /><View style={{ position: "absolute", right: 0, bottom: 0 }}><Crest src={p.logo_a} name={p.away} size={28} ring /></View></View><View style={{ flex: 1 }}><T w="s" size={16.5}>{p.label}</T><Soft lines={1}>{p.home} {p.score ? p.score.join("–") : "v"} {p.away}</Soft></View><T w="b" size={26} num>{pct(p.p)}</T></Row>
      <View style={{ flexDirection: "row" }}><Bar p={p.p} need={price ? 1 / price : null} /></View><Row between><PriceLine o={p} value={value} /><Chev size={17} color={C.soft} /></Row>
    </Pressable>
    {open && <View style={{ gap: 12 }}>{!!p.reasons?.length && <View style={{ gap: 5 }}>{p.reasons.map((r) => <Row key={r} style={{ alignItems: "flex-start", gap: 8 }}><T size={14} color={C.mid}>–</T><T size={14} style={{ flex: 1 }}>{r}</T></Row>)}</View>}
      <Row style={{ flexWrap: "wrap" }}>{before && <BetButton text={`${p.home} v ${p.away}: ${p.label}`} />}<Btn small kind="line" onPress={() => nav.navigate("Match", { id: p.match_id })}>All chances</Btn>{before && <Btn small kind="line" onPress={() => setTrack(true)}>Track</Btn>}</Row></View>}
    {track && <TrackSheet item={{ id: p.id, title: `${p.home} v ${p.away}`, label: p.label, p: p.p, price }} onClose={() => setTrack(false)} />}</View>;
}
export function SlipCard({ s }: { s: Slip | LockedSlip }) {
  const [open, setOpen] = useState(false), [track, setTrack] = useState(false), n = s.locked ? s.count : s.legs.length, Chev = open ? ChevronUp : ChevronDown;
  return <View style={{ borderWidth: 1, borderColor: C.line, borderRadius: 10 }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} disabled={s.locked} onPress={() => setOpen(!open)} style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 14 }}><View style={{ flex: 1 }}><Row style={{ gap: 7 }}><T w="s" size={16}>{s.name} slip</T><Status s={s.status} /></Row><Soft>{n} legs · {pct(s.p)} chance all land</Soft></View><T w="b" size={22} num>{s.price.toFixed(2)}</T>{s.locked ? <Lock size={16} color={C.soft} /> : <Chev size={17} color={C.soft} />}</Pressable>
    {open && !s.locked && <View style={{ borderTopWidth: 1, borderColor: C.line, paddingHorizontal: 15, paddingBottom: 14 }}>{s.legs.map((l) => <Row key={l.id} between style={{ paddingVertical: 10, borderBottomWidth: 1, borderColor: C.line }}><View style={{ flex: 1 }}><T w="s">{l.label}</T><Soft lines={1}>{l.home} v {l.away} · {clock(l.kickoff)}</Soft></View>{l.status === "open" ? <T w="s" num>{l.price.toFixed(2)}</T> : <Status s={l.status} />}</Row>)}
      {s.status === "open" && Date.parse(s.kickoff) > Date.now() && <Row style={{ marginTop: 13 }}><BetButton slip={s} text={s.legs.map((l) => `${l.home} v ${l.away}: ${l.label}`).join("\n")} /><Btn small kind="line" onPress={() => setTrack(true)}>Track</Btn></Row>}</View>}
    {track && !s.locked && <TrackSheet item={{ id: s.id, title: `${s.legs.length} legs`, label: s.name + " slip", p: s.p, price: s.price }} onClose={() => setTrack(false)} />}</View>;
}
