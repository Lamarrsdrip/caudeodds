import { useNavigation, useRoute } from "@react-navigation/native";
import { ArrowUp, ChevronLeft } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, SectionList, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, clock, date, dayOf, opensAt, pct, SITE, useLoad, weekday } from "../api";
import { useApp } from "../app-state";
import { BetButton, DaySlips, PickCard, PriceLine, Where } from "../cards";
import { Backdrop, Chance } from "../bubbles";
import type { Go } from "../nav";
import { C } from "../theme";
import type { Chat, FormGame, Match as M, RecordData, Sport, Today } from "../types";
import * as Web from "expo-web-browser";
import { Bar, Block, Btn, Card, Crest, Empty, Fail, Head, Lines, Note, Page, Row, Seg, Skeleton, Soft, Source, st, Stats, Status, T, useJob } from "../ui";

const SHOW = [["football", "Football"], ["basketball", "Basketball"]] as const;
export function Picks() {
  const [d, setD] = useState(0), nav = useNavigation<Go>(), { data, error, reload, pull, pulling } = useLoad<Today>("/today?day=" + dayOf(d), 60), slips = data?.slips ?? [], daily = data?.daily ?? [], free = daily.filter((p) => !p.locked), locked = !!data && !data.open && (slips.some((s) => s.locked) || daily.some((p) => p.locked));
  return <Page pull={pull} pulling={pulling} head={<Head title={d === 0 ? "Today's picks" : d === 1 ? "Tomorrow's picks" : "Yesterday's picks"}><Seg label="Day" value={d} onChange={setD} options={[[-1, "Yesterday"], [0, "Today"], [1, "Tomorrow"]]} /></Head>}>
    {!data ? error ? <Fail error={error} retry={reload} /> : <Skeleton /> : <>
      {locked && <Card style={{ padding: 15, gap: 11, alignItems: "flex-start" }}><T>Your access has ended. You still get one free pick every day.</T><Btn small onPress={() => nav.navigate("Plan")}>My plan</Btn></Card>}
      {locked && slips.length > 0 && free.length > 0 && <Lines items={free.slice(0, 1).map((p) => <PickCard key={p.id} p={p} />)} />}
      {slips.length > 0 ? <DaySlips slips={slips} /> : free.length > 0 ? <Lines items={free.slice(0, 5).map((p) => <PickCard key={p.id} p={p} />)} /> : <Empty title="No picks here yet">{Date.parse(opensAt(d)) > Date.now() ? `They go live around ${clock(opensAt(d))}.` : "The engine found nothing strong enough."}</Empty>}
      {d >= 0 && <Btn kind="line" onPress={() => nav.navigate("Matches" as never)}>Pick your own from all matches</Btn>}</>}
    <Source />
  </Page>;
}

const minute = (c?: string) => (/^\d+(\+\d*)?'$/.test(c ?? "") ? c! : /half.?time/i.test(c ?? "") ? "HT" : "Live");
export function Matches() {
  const [d, setD] = useState(0), [sport, setSport] = useState<Sport>("football"), [q, setQ] = useState(""), nav = useNavigation<Go>(), { data, error, reload, pull, pulling } = useLoad<{ matches: M[] }>(`/matches?day=${dayOf(d)}&sport=${sport}`, 60);
  const sections = useMemo(() => { const g = new Map<string, M[]>(), t = q.trim().toLowerCase(); for (const m of data?.matches ?? []) if (!t || `${m.home} ${m.away} ${m.league_name} ${m.country}`.toLowerCase().includes(t)) { const k = `${m.country}, ${m.league_name}`; g.set(k, [...(g.get(k) ?? []), m]); } return [...g].map(([title, x]) => ({ title, data: x })); }, [data, q]);
  return <View style={{ flex: 1 }}><Backdrop /><Head title="Matches"><Seg label="Sport" value={sport} onChange={setSport} options={SHOW} /><Seg label="Day" value={d} onChange={setD} options={[[0, "Today"], [1, "Tomorrow"], [2, weekday(2)], [3, weekday(3)]]} /></Head>
    <SectionList sections={sections} keyExtractor={(m) => m.id} onRefresh={pull} refreshing={pulling} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" stickySectionHeadersEnabled={false} contentContainerStyle={{ paddingBottom: 120, paddingHorizontal: 16 }}
      ListHeaderComponent={<View style={{ paddingTop: 10, paddingBottom: 2 }}><TextInput accessibilityLabel="Find a team or league" placeholder="Find a team or league" placeholderTextColor={C.mid} value={q} onChangeText={setQ} autoCorrect={false} style={st.input} /></View>}
      ListFooterComponent={<Source />}
      ListEmptyComponent={<View style={{ paddingTop: 14 }}>{!data ? error ? <Fail error={error} retry={reload} /> : <Skeleton /> : <Empty title={q ? "No match found" : "No games listed"}>{q ? "Try a shorter name." : "Try another day."}</Empty>}</View>}
      renderSectionHeader={({ section }) => <View style={{ paddingTop: 18, paddingBottom: 8 }}><Soft w="s">{section.title}</Soft></View>}
      renderItem={({ item: m, index: i, section }) => <Pressable accessibilityRole="button" onPress={() => (m.locked ? nav.navigate("Plan") : nav.navigate("Match", { id: m.id }))} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11, paddingHorizontal: 15, borderTopWidth: i ? 1 : 0, borderColor: C.line, backgroundColor: pressed ? "#fff" : C.glass, borderTopLeftRadius: i ? 0 : 22, borderTopRightRadius: i ? 0 : 22, borderBottomLeftRadius: i === section.data.length - 1 ? 22 : 0, borderBottomRightRadius: i === section.data.length - 1 ? 22 : 0 })}>
        <Soft w="s" num style={{ width: 42 }} color={m.state === "live" ? C.win : C.soft}>{m.state === "scheduled" ? clock(m.kickoff) : m.state === "live" ? minute(m.clock) : m.state === "final" ? "FT" : "Off"}</Soft>
        <View style={{ flex: 1, gap: 5 }}>{([[m.home, m.logo_h, m.hs], [m.away, m.logo_a, m.as]] as const).map(([n, l, s]) => <Row key={n} style={{ gap: 8 }}><Crest src={l} name={n} /><T lines={1} style={{ flex: 1 }}>{n}</T>{m.state !== "scheduled" && s != null && <T w="b" num>{s}</T>}</Row>)}{m.pick && <Where o={m.pick} />}</View>
        {m.pick ? <Chance p={m.pick.p} size={46} /> : m.locked ? <Soft>Locked</Soft> : null}</Pressable>} /></View>;
}

function Form({ list }: { list: FormGame[] }) { return <Row style={{ gap: 3 }}>{list.map((g, i) => <View key={i} style={{ width: 19, height: 19, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: g[0] === "W" ? C.win : g[0] === "L" ? C.loss : C.mid }}><T w="b" size={11} color="#fff">{g[0]}</T></View>)}</Row>; }
function ScoreMap({ grid, home, away }: { grid: number[][]; home: string; away: string }) {
  const flat = grid.flat(), max = Math.max(...flat), top = flat.indexOf(max), mix = (s: number) => { const k = s * 0.88 + 0.03, c = (a: number) => Math.round(255 + (a - 255) * k); return `rgb(${c(10)},${c(59)},${c(46)})`; };
  return <View accessible accessibilityLabel={`Likeliest score: ${home} ${Math.floor(top / 6)}, ${away} ${top % 6}`} style={{ gap: 3 }}>{grid.map((r, i) => <Row key={i} style={{ gap: 3 }}>{r.map((v, j) => { const s = v / max; return <View key={j} style={{ flex: 1, height: 38, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: mix(s), borderWidth: i * 6 + j === top ? 2.5 : 0, borderColor: C.gold }}>{s >= 0.3 && <T w="s" size={12.5} color={s > 0.45 ? "#fff" : C.ink}>{i}–{j}</T>}</View>; })}</Row>)}<Soft style={{ marginTop: 7 }}>Darker means likelier. {home} goals go down, {away} goals go across.</Soft></View>;
}
export function Match() {
  const { id } = useRoute().params as { id: string }, nav = useNavigation<Go>(), { top } = useSafeAreaInsets(), { data, error, reload, pull, pulling } = useLoad<{ match: M }>("/match/" + encodeURIComponent(id), 90), m = data?.match;
  const back = <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={12} onPress={() => nav.goBack()} style={{ alignSelf: "flex-start" }}><ChevronLeft color={C.ink} size={26} /></Pressable>;
  if (!m) return <Page head={<View style={{ paddingTop: top + 10, paddingHorizontal: 14 }}>{back}</View>}>{error ? error.code === 402 ? <Empty title="This one is for members">Your access has ended.</Empty> : <Fail error={error} retry={reload} /> : <Skeleton />}</Page>;
  const foot = m.sport === "football", o = Object.fromEntries(m.options.map((x) => [x.market, x])), sides = (foot ? [["1", m.home, C.navy], ["X", "Draw", "#8fa9a0"], ["2", m.away, "#2b7fae"]] : [["H", m.home, C.navy], ["A", m.away, "#2b7fae"]]).filter(([k]) => o[k!]) as [string, string, string][];
  const rest = m.options.filter((x) => !sides.some(([k]) => k === x.market)).filter((x) => foot || x.p >= 0.5);
  return <Page pull={pull} pulling={pulling} head={<View style={{ paddingTop: top + 10, paddingHorizontal: 14, paddingBottom: 8, gap: 10 }}>{back}<Soft style={{ textAlign: "center", marginTop: -34 }}>{m.league_name}, {date(m.kickoff)}, {clock(m.kickoff)}</Soft>
    <Row style={{ alignItems: "flex-start", marginTop: 14 }}>{([[m.home, m.logo_h, 0], [m.away, m.logo_a, 1]] as const).map(([n, l, i]) => <View key={n} style={{ flex: 1, alignItems: "center", gap: 8, order: i } as object}><Crest src={l} name={n} size={52} /><T w="b" size={20} style={{ textAlign: "center" }}>{n}</T><Form list={m.form[i]} /></View>)}</Row>
    {m.state !== "scheduled" && m.hs != null && <T w="b" size={30} num style={{ textAlign: "center" }}>{m.hs}–{m.as}</T>}</View>}>
    <View><View style={{ flexDirection: "row", gap: 3, borderRadius: 23, overflow: "hidden" }}>{sides.map(([k, , c]) => <View key={k} style={{ flex: Math.max(0.12, o[k]!.p), height: 46, borderRadius: 8, backgroundColor: c, alignItems: "center", justifyContent: "center" }}><T w="s" size={17} color="#fff" num>{pct(o[k]!.p)}</T></View>)}</View><Row between style={{ marginTop: 6 }}>{sides.map(([k, n]) => <Soft key={k} lines={1} style={{ flexShrink: 1 }}>{n}</Soft>)}</Row></View>
    {m.pick && <Block title="The pick"><Card style={{ padding: 15, gap: 12 }}><Row between><View style={{ flex: 1, gap: 5 }}><T w="s" size={20}>{m.pick.label}</T><Where o={m.pick} /><PriceLine o={m.pick} /></View><Chance p={m.pick.p} price={m.pick.price_known ? m.pick.price : null} size={92} /></Row>{m.reasons.map((r) => <Row key={r} style={{ alignItems: "flex-start", gap: 8 }}><T size={14} color={C.mid}>–</T><T size={14} style={{ flex: 1 }}>{r}</T></Row>)}{m.state === "scheduled" && <Row><BetButton legs={[{ ...m.pick, home: m.home, away: m.away }]} /></Row>}</Card></Block>}
    {m.grid && <Block title="Score map"><ScoreMap grid={m.grid} home={m.home} away={m.away} /></Block>}
    <Block title="Every chance" note="Fair is the odds with no bookmaker cut."><Lines items={rest.map((x) => <Row key={x.market} style={{ paddingHorizontal: 15, paddingVertical: 11 }}><View style={{ flex: 1.3 }}>{x.place ? <><Soft size={12.5}>{x.place.where}</Soft><T w="b" size={14.5}>{x.place.tap}</T></> : <T size={14.5}>{x.label}</T>}</View><Bar p={x.p} need={x.price_known ? 1 / x.price : null} /><T w="b" size={14.5} num style={{ width: 40, textAlign: "right" }}>{pct(x.p)}</T><Soft num style={{ width: 42, textAlign: "right" }}>{x.fair.toFixed(2)}</Soft></Row>)} /></Block>
    {m.form.some((f) => f.length) && <Block title="Last games">{[m.home, m.away].map((n, i) => <Lines key={n} items={[<View key="t" style={{ paddingHorizontal: 15, paddingVertical: 10 }}><T w="s">{n}</T></View>, ...[...m.form[i as 0 | 1]].reverse().map((g) => <Row key={g[5]} style={{ paddingHorizontal: 15, paddingVertical: 8 }}><Form list={[g]} /><T w="s" num>{g[1]}–{g[2]}</T><Soft lines={1} style={{ flex: 1 }}>{g[4] === "H" ? "v" : "at"} {g[3]}</Soft></Row>)]} />)}</Block>}
    <Source />
  </Page>;
}

/** True while the keyboard is up, so the box sits right on top of it. */
function useKeyboard() { const [on, set] = useState(false); useEffect(() => { const a = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => set(true)), b = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => set(false)); return () => { a.remove(); b.remove(); }; }, []); return on; }
const IDEAS = ["What are the best picks today?", "Give me a slip around 2 odds", "Which prices look too high?", "How good is your record?"];
export function Ask() {
  const { user } = useApp(), nav = useNavigation<Go>(), { data, error, reload } = useLoad<Chat>("/chat"), [msgs, setMsgs] = useState<Chat["messages"]>([]), [left, setLeft] = useState<number | null>(null), [text, setText] = useState(""), job = useJob(), { bottom } = useSafeAreaInsets(), typing = useKeyboard(), list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => { if (data) { setMsgs(data.messages); setLeft(data.left); } }, [data]);
  const send = (t: string) => { if (!t.trim() || job.busy) return; setText(""); Keyboard.dismiss(); setMsgs((m) => [...m, { role: "user", content: t }]); void job.run(async () => { try { const r = await api<{ reply: string; left: number }>("/chat", { text: t }); setMsgs((m) => [...m, { role: "assistant", content: r.reply }]); setLeft(r.left); } catch (e) { setMsgs((m) => m.slice(0, -1)); setText(t); throw e; } }); };
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}><Backdrop /><Head title="Ask" side={msgs.length ? <Pressable accessibilityRole="button" hitSlop={10} onPress={() => job.run(async () => { await api("/chat", undefined, "DELETE"); setMsgs([]); })}><T w="s" color={C.soft}>New chat</T></Pressable> : undefined} />
    <ScrollView ref={list} style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 14 }} keyboardShouldPersistTaps="handled" onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}>
      {!data ? error ? <Fail error={error} retry={reload} /> : <Skeleton /> : !msgs.length && <View style={{ gap: 6 }}><T w="b" size={22}>Ask about any game</T><Soft size={15}>Answers come from the engine's own numbers for the next few days.</Soft><View style={{ marginTop: 14, flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{IDEAS.map((a) => <Pressable key={a} accessibilityRole="button" disabled={!user?.active} onPress={() => send(a)} style={({ pressed }) => ({ paddingVertical: 11, paddingHorizontal: 16, borderRadius: 99, borderWidth: 1, borderColor: C.edge, backgroundColor: C.glass, transform: [{ scale: pressed ? 0.95 : 1 }] })}><T w="s" size={14.5}>{a}</T></Pressable>)}</View></View>}
      {msgs.map((m, i) => m.role === "user" ? <View key={i} style={{ alignSelf: "flex-end", maxWidth: "88%", backgroundColor: C.navy, borderRadius: 20, borderBottomRightRadius: 5, paddingHorizontal: 15, paddingVertical: 10 }}><T color="#fff">{m.content}</T></View> : <Card key={i} style={{ paddingHorizontal: 15, paddingVertical: 11, borderBottomLeftRadius: 5 }}><T>{m.content.replace(/\*\*(.+?)\*\*/g, "$1")}</T></Card>)}
      {job.busy && <Soft>Checking the numbers…</Soft>}{!!job.error && <Note bad>{job.error}</Note>}</ScrollView>
    {user?.active ? <View style={{ paddingTop: 8, paddingHorizontal: 16, paddingBottom: typing ? 10 : bottom + 92, gap: 6 }}><Row style={{ gap: 8 }}><TextInput accessibilityLabel="Your question" placeholder="Ask about a team or a slip" placeholderTextColor={C.mid} maxLength={1500} multiline value={text} onChangeText={setText} style={[st.input, { flex: 1, maxHeight: 120, paddingVertical: 12 }]} /><Pressable accessibilityRole="button" accessibilityLabel="Send" disabled={job.busy || !text.trim()} onPress={() => send(text)} style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: C.navy, alignItems: "center", justifyContent: "center", opacity: job.busy || !text.trim() ? 0.4 : 1 }}><ArrowUp color="#fff" size={20} /></Pressable></Row>{left != null && left < 10 && <Soft>{left} questions left today</Soft>}</View>
      : <View style={{ padding: 16, paddingBottom: bottom + 92, gap: 10 }}><Soft size={15}>Your access has ended.</Soft><Btn onPress={() => nav.navigate("Plan")}>My plan</Btn></View>}</KeyboardAvoidingView>;
}

export function Record() {
  const { data, error, reload, pull, pulling } = useLoad<RecordData>("/record"), a = data?.all, b = data?.backtest;
  return <Page pull={pull} pulling={pulling} head={<Head title="The record" sub="Wins and losses both stay" />}>{!data || !a ? error ? <Fail error={error} retry={reload} /> : <Skeleton /> : <>
    {a.daily.n ? <Stats items={[[pct(a.daily.hit), `${a.daily.won} of ${a.daily.n} daily picks landed`], [pct(a.daily.claimed), "What we said it would be"], [(a.daily.units > 0 ? "+" : "") + a.daily.units, `Profit in stakes, on ${a.daily.priced} picks with a known price`]]} /> : <Empty title="No settled picks yet">The first results show here when the first games finish.</Empty>}
    {data.recent.length > 4 && <Card style={{ padding: 15, gap: 9 }}><T w="s" size={14}>Last {Math.min(60, data.recent.length)} picks, newest first</T><View accessible accessibilityLabel="Won and lost picks in order" style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>{data.recent.slice(0, 60).map((p) => <View key={p.id} style={{ width: 13, height: 13, borderRadius: 7, backgroundColor: p.status === "won" ? "#3cbf84" : p.status === "lost" ? "#e4676d" : C.mid }} />)}</View></Card>}
    {b && <Block title={`Test on ${b.daily_picks.toLocaleString("en-US")} past picks`} note={`${pct(b.daily_hit)} landed. The same stake on all of them still lost about ${Math.round(-b.daily_roi * 100)}%, because likely picks pay low odds.`}><Row><Btn small kind="line" onPress={() => void Web.openBrowserAsync(SITE + "/test")}>See every one</Btn></Row></Block>}
    {data.recent.length > 0 && <Block title="Latest results"><Lines items={data.recent.slice(0, 30).map((p) => <Row key={p.id} style={{ paddingHorizontal: 15, paddingVertical: 10 }}><View style={{ flex: 1 }}><T w="s" lines={1}>{p.label}</T><Soft lines={1}>{p.home} {p.score?.join("–") ?? "v"} {p.away}</Soft></View><Soft num>{pct(p.p)}</Soft><Status s={p.status} /></Row>)} /></Block>}</>}
    <Source />
  </Page>;
}
