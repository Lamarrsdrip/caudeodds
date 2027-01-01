import * as Clipboard from "expo-clipboard";
import { useNavigation } from "@react-navigation/native";
import { ChevronDown, ChevronUp, Copy, Lock } from "lucide-react-native";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { api, clock, often, pct } from "./api";
import { useApp } from "./app-state";
import type { Go } from "./nav";
import { C } from "./theme";
import type { Bookmaker, Leg, LockedPick, LockedSlip, Option, Pick, Slip, User } from "./types";
import { Chance } from "./bubbles";
import { Btn, Crest, Field, Note, Row, Seg, Sheet, Soft, st, Status, T, Tag, useJob } from "./ui";

export const BOOK: Record<Bookmaker, string> = { sportybet: "SportyBet", stake: "Stake" };
type Placed = { home: string; away: string; label: string; place?: Option["place"] };
/** The picks as plain lines, in SportyBet's own words. */
export const listText = (l: Placed[]) => l.map((x, i) => `${l.length > 1 ? i + 1 + ". " : ""}${x.home} v ${x.away}: ${x.place ? `${x.place.where}, ${x.place.tap}` : x.label}`).join("\n");
export function Where({ o }: { o: { place?: Option["place"] } }) { return o.place ? <Soft style={{ flexShrink: 1 }}>{o.place.where}: <T w="b" size={13.5}>{o.place.tap}</T></Soft> : <View />; }

export function ChooseBookmaker({ onClose, then }: { onClose: () => void; then?: (b: Bookmaker) => void }) {
  const { setUser, say, config } = useApp();
  const pick = (b: Bookmaker) => { onClose(); then?.(b); api<{ user: User }>("/me", { bookmaker: b }, "PATCH").then((r) => setUser(r.user), (e: Error) => say(e.message)); };
  return <Sheet title="Where do you bet?" onClose={onClose}><Row>{(Object.keys(config?.links ?? BOOK) as Bookmaker[]).map((b) => <View key={b} style={{ flex: 1 }}><Btn kind="line" onPress={() => pick(b)}>{BOOK[b]}</Btn></View>)}</Row><Soft>You choose once. We open it for you and never ask for your password there.</Soft></Sheet>;
}
/** The booking code itself, right under the slip's name: tap it to copy, or open the whole slip. */
function SlipCode({ slip }: { slip: Slip }) {
  const { user, config, say } = useApp(), code = slip.code;
  if (!code || !config?.links.sportybet || user?.bookmaker === "stake") return null;
  return <Row between><Pressable accessibilityRole="button" accessibilityLabel={`Copy SportyBet code ${code}`} onPress={() => void Clipboard.setStringAsync(code).then(() => say("Code copied"), () => say("The code is " + code))} style={{ flexDirection: "row", alignItems: "center", gap: 7, minHeight: 40, paddingHorizontal: 14, borderRadius: 99, backgroundColor: "rgba(10,59,46,.055)" }}><Soft>SportyBet code</Soft><T w="b" size={16} num>{code}</T><Copy size={15} color={C.soft} /></Pressable><Btn small onPress={() => void Linking.openURL("https://sportybet.com/?shareCode=" + code).catch(() => say("Could not open SportyBet"))}>Open</Btn></Row>;
}
/** With a booking code the whole slip opens ready. Without one, a short list says what to tap. */
export function BetButton({ slip, legs }: { slip?: Slip; legs?: Placed[] }) {
  const { user, config, say } = useApp(), [ask, setAsk] = useState(false), [how, setHow] = useState<{ b: Bookmaker; url: string } | null>(null), mine = user?.bookmaker, all: Placed[] = slip?.legs ?? legs ?? [];
  const finds = how?.b === "sportybet" ? config?.sporty : "";
  const open = (url: string, b: Bookmaker) => Linking.openURL(url).catch(() => say(`Could not open ${BOOK[b]}`));
  const go = (b: Bookmaker) => {
    const ready = b === "sportybet" ? slip?.code && "https://sportybet.com/?shareCode=" + slip.code : slip?.stake, url = config?.links[b];
    if (ready) return void open(ready, b);
    return url ? setHow({ b, url }) : say("No connection. Try again.");
  };
  return <><Btn small onPress={() => (mine ? go(mine) : setAsk(true))}>{mine ? `Bet on ${BOOK[mine]}` : "Place this bet"}</Btn>{ask && <ChooseBookmaker onClose={() => setAsk(false)} then={go} />}
    {how && <Sheet title={`On ${BOOK[how.b]}`} onClose={() => setHow(null)}><Soft>{finds ? `Press Find, then tap the bet shown here.${all.length > 1 ? " SportyBet keeps them all in one slip." : ""}` : "Find each match and tap these. We copy the list for you."}</Soft>
      {all.map((l, i) => <Row key={i} style={{ alignItems: "flex-start" }}><View style={{ width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: "#86e3b1" }}><T w="b" size={13}>{i + 1}</T></View><View style={{ flex: 1 }}><T size={15}>{l.home} v {l.away}</T>{l.place && <Soft>{l.place.where}</Soft>}<T w="b" size={17}>{l.place?.tap ?? l.label}</T></View>{finds && l.place?.find && <Btn small kind="line" onPress={() => void open(`${finds}/m/search?key=${encodeURIComponent(l.place!.find![0])}`, "sportybet")}>Find</Btn>}</Row>)}
      <Btn onPress={async () => { await Clipboard.setStringAsync(listText(all)).catch(() => undefined); void open(how.url, how.b); }}>{`Copy the list and open ${BOOK[how.b]}`}</Btn></Sheet>}</>;
}
export function TrackSheet({ item, onClose }: { item: { id: string; label: string; title: string; p: number; price: number | null }; onClose: () => void }) {
  const { say, user } = useApp(), job = useJob(), [odds, setOdds] = useState(item.price?.toFixed(2) ?? ""), [stake, setStake] = useState(""), o = Number(odds.replace(",", ".")), s = Number(stake.replace(/\D/g, "")), low = o > 1 && o * item.p < 1;
  return <Sheet title="Track this bet" onClose={onClose}><View><T w="s">{item.label}</T><Soft>{item.title}</Soft></View>
    <Row><View style={{ flex: 1 }}><Field label="Odds you got" keyboardType="decimal-pad" value={odds} onChangeText={setOdds} /></View><View style={{ flex: 1 }}><Field label={`Stake (${user?.sign.trim() ?? "$"})`} keyboardType="number-pad" value={stake} onChangeText={setStake} /></View></Row>
    {low && <Soft>These odds are too low. You need {(Math.ceil(100 / item.p) / 100).toFixed(2)} or higher for a fair price.</Soft>}{!!job.error && <Note bad>{job.error}</Note>}
    <Btn busy={job.busy} off={!(o > 1) || !(s > 0)} onPress={() => job.run(async () => { await api("/bets", { ref: item.id, odds: o, stake: s }); say("Added to my bets"); onClose(); })}>Track it</Btn><Soft>This keeps your own record. It does not place the bet.</Soft></Sheet>;
}

export function PriceLine({ o, value }: { o: { price_known: boolean; price: number; best_price?: number; min_odds: number }; value?: boolean }) {
  return o.price_known ? <Soft>Odds <T w="b" size={13.5} num>{((value && o.best_price) || o.price).toFixed(2)}</T></Soft> : <Soft><T w="b" size={13.5} num>{o.min_odds.toFixed(2)}</T> or more</Soft>;
}
export function PickCard({ p, leg }: { p: Pick | LockedPick | (Leg & { kind?: undefined }); leg?: boolean }) {
  const nav = useNavigation<Go>(), [open, setOpen] = useState(false), [track, setTrack] = useState(false);
  if (p.locked) return <Row style={{ padding: 15 }}><Lock size={16} color={C.soft} /><View style={{ flex: 1 }}><T size={14}>{p.league_name} <Soft>{clock(p.kickoff)}</Soft></T></View></Row>;
  const value = p.kind === "value", price = p.price_known ? (value ? p.best_price ?? p.price : p.price) : null, before = p.status === "open" && Date.parse(p.kickoff) > Date.now(), Chev = open ? ChevronUp : ChevronDown;
  return <View style={{ padding: 15, gap: 12 }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={{ gap: 11 }}>
      <Row between><Soft lines={1} style={{ flex: 1 }}>{p.league_name}, {clock(p.kickoff)}</Soft><Row style={{ gap: 6 }}>{p.free && <Tag tone="won">Free today</Tag>}{p.status === "open" && p.live?.state === "live" ? <Tag tone="won">{p.live.hs}–{p.live.as}</Tag> : p.status === "open" && value ? <Tag>Value</Tag> : <Status s={p.status} />}</Row></Row>
      <Row><View style={{ width: 46, height: 38 }}><Crest src={p.logo_h} name={p.home} size={28} /><View style={{ position: "absolute", right: 0, bottom: 0 }}><Crest src={p.logo_a} name={p.away} size={28} /></View></View><View style={{ flex: 1 }}><T w="s" size={16.5}>{p.label}</T><Soft>{p.home} {p.score ? p.score.join("–") : "v"} {p.away}</Soft></View><Chance p={p.p} price={price} /></Row>
      <Row between><Where o={p} /><Row style={{ gap: 6 }}><PriceLine o={p} value={value} /><Chev size={17} color={C.soft} /></Row></Row>
    </Pressable>
    {open && <View style={{ gap: 12 }}>{!!p.place?.means && <T size={14}>{p.place.means}</T>}{!!p.reasons?.length && <View style={{ gap: 5 }}>{p.reasons.map((r) => <Row key={r} style={{ alignItems: "flex-start", gap: 8 }}><T size={14} color={C.mid}>–</T><T size={14} style={{ flex: 1 }}>{r}</T></Row>)}</View>}
      <Row style={{ flexWrap: "wrap" }}>{before && <BetButton legs={[p]} />}<Btn small kind="line" onPress={() => nav.navigate("Match", { id: p.match_id })}>All chances</Btn>{before && !leg && <Btn small kind="line" onPress={() => setTrack(true)}>Track</Btn>}</Row></View>}
    {track && <TrackSheet item={{ id: p.id, title: `${p.home} v ${p.away}`, label: p.label, p: p.p, price }} onClose={() => setTrack(false)} />}</View>;
}
/** The day's picks: Safe on top with its sizes inside one card, Balanced right under it. */
type Any = Slip | LockedSlip;
const SLIPS = ["safe", "safe2", "safe4", "safe6", "balanced"], count = (s: Any) => (s.locked ? s.count : s.legs.length);
export function DaySlips({ slips }: { slips: Any[] }) {
  const [want, setWant] = useState(0), sizes: Any[] = [], rest: Any[] = [];
  for (const s of [...slips].sort((a, b) => SLIPS.indexOf(a.key) - SLIPS.indexOf(b.key) || Number(b.status === "open") - Number(a.status === "open"))) (s.key.startsWith("safe") && !sizes.some((x) => count(x) === count(s)) ? sizes : rest).push(s);
  const now = sizes.find((s) => count(s) === want) ?? sizes[0], mark = (s: Any) => (s.status === "won" ? " ✓" : s.status === "lost" ? " ✗" : "");
  return <>{now && <DaySlip s={now} title="Safe" base={count(sizes[0]!)} tabs={sizes.length > 1 ? <Seg label="How many games" value={count(now)} onChange={setWant} options={sizes.map((s) => [count(s), `${count(s)} games${mark(s)}`] as const)} /> : null} />}{rest.map((s) => <DaySlip key={s.id} s={s} title={s.name} />)}</>;
}
function DaySlip({ s, title, tabs, base }: { s: Any; title: string; tabs?: React.ReactNode; base?: number }) {
  const [track, setTrack] = useState(false), n = count(s);
  const row = { borderTopWidth: 1, borderColor: C.line } as const;
  return <View style={st.card}><View style={{ padding: 15, gap: 12 }}><Row between><T w="b" size={20}>{title}</T><Row style={{ gap: 7 }}><Status s={s.status} /><Soft>Odds</Soft><T w="b" size={23} num>{s.price.toFixed(2)}</T></Row></Row>{tabs}{s.key === "safe2" && <Soft>The day's 2 strongest picks</Soft>}{(s.key === "safe4" || s.key === "safe6") && <Soft>{base === 2 ? `The same 2 and ${n - 2} more. ` : ""}Bigger odds, lands less often</Soft>}{s.key === "balanced" && s.price <= 3 && <Soft>Bigger odds, lands less often</Soft>}{!s.locked && s.status === "open" && Date.parse(s.kickoff) > Date.now() && <SlipCode slip={s} />}</View>
    {s.locked ? <Row style={{ ...row, padding: 15 }}><Lock size={16} color={C.soft} /><T>{n} picks for members</T></Row> : s.legs.map((l) => <View key={l.id} style={row}><PickCard p={l} leg /></View>)}
    <View style={{ ...row, padding: 15, gap: 12 }}><T size={14}>{n === 2 ? "Both" : `All ${n}`} must land to win. We give that a <T w="b" size={14}>{pct(s.p)}</T> chance, about {often(s.p)}.</T>
      {!s.locked && s.status === "open" && Date.parse(s.kickoff) > Date.now() && <Row><BetButton slip={s} /><Btn small kind="line" onPress={() => setTrack(true)}>Track</Btn></Row>}</View>
    {track && !s.locked && <TrackSheet item={{ id: s.id, title: `${n} picks`, label: s.name + " slip", p: s.p, price: s.price }} onClose={() => setTrack(false)} />}</View>;
}
