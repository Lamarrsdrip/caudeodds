import { useNavigation, useRoute } from "@react-navigation/native";
import { ArrowUp, ChevronLeft } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, SectionList, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, clock, date, lagosDay, pct, SITE, useLoad, weekday } from "../api";
import { useApp } from "../app-state";
import { BetButton, PickCard, PriceLine, SlipCard } from "../cards";
import type { Go } from "../nav";
import { C } from "../theme";
import type { Chat, FormGame, Match as M, RecordData, Sport, Today } from "../types";
import * as Web from "expo-web-browser";
import { Bar, Block, Btn, Card, Crest, Empty, Fail, Head, Lines, Note, Page, Row, Seg, Skeleton, Soft, st, Stats, Status, T, useJob } from "../ui";

const SPORTS = [["all", "All"], ["football", "Football"], ["basketball", "NBA"]] as const;
export function Picks() {
  const [d, setD] = useState(0), [sport, setSport] = useState<"all" | Sport>("all"), nav = useNavigation<Go>(), { data, error, reload, pull, pulling } = useLoad<Today>("/today?day=" + lagosDay(d), 60);
  const show = <X extends { sport: Sport }>(l: X[]) => l.filter((p) => sport === "all" || p.sport === sport), daily = show(data?.daily ?? []), value = show(data?.value ?? []), done = daily.filter((p) => p.status === "won" || p.status === "lost");
  return <Page pull={pull} pulling={pulling} head={<Head title={d === 0 ? "Today's picks" : d === 1 ? "Tomorrow's picks" : "Yesterday's picks"} sub={!data ? " " : done.length ? `${done.filter((p) => p.status === "won").length} of ${done.length} landed` : data.daily.length ? `${data.daily.length} picks, strongest first` : "Picks go live up to 30 hours before kick-off"}><Seg dark label="Day" value={d} onChange={setD} options={[[-1, "Yesterday"], [0, "Today"], [1, "Tomorrow"]]} /></Head>}>
    {!data ? error ? <Fail error={error} retry={reload} /> : <Skeleton /> : <>
      {data.slips.length > 0 && <View style={{ gap: 10 }}>{data.slips.map((s) => <SlipCard key={s.id} s={s} />)}</View>}
      {!data.open && [...daily, ...value].some((p) => p.locked) && <Card style={{ padding: 15, gap: 11, alignItems: "flex-start" }}><T>Your access has ended. You still get one free pick every day.</T><Btn small onPress={() => nav.navigate("Plan")}>My plan</Btn></Card>}
      <Block title="Daily picks" side={<Seg label="Sport" value={sport} onChange={setSport} options={SPORTS} />}>{daily.length ? <Lines items={daily.map((p) => <PickCard key={p.id} p={p} />)} /> : <Empty title="No picks here yet">They go live once the engine is sure enough.</Empty>}</Block>
      {value.length > 0 && <Block title="Value" note="These pay more than they should, but land less often."><Lines items={value.map((p) => <PickCard key={p.id} p={p} />)} /></Block>}</>}
  </Page>;
}

export function Matches() {
  const [d, setD] = useState(0), [sport, setSport] = useState<Sport>("football"), [q, setQ] = useState(""), nav = useNavigation<Go>(), { data, error, reload, pull, pulling } = useLoad<{ matches: M[] }>(`/matches?day=${lagosDay(d)}&sport=${sport}`, 60);
  const sections = useMemo(() => { const g = new Map<string, M[]>(), t = q.trim().toLowerCase(); for (const m of data?.matches ?? []) if (!t || `${m.home} ${m.away} ${m.league_name} ${m.country}`.toLowerCase().includes(t)) { const k = `${m.country} · ${m.league_name}`; g.set(k, [...(g.get(k) ?? []), m]); } return [...g].map(([title, x]) => ({ title, data: x })); }, [data, q]);
  return <View style={{ flex: 1, backgroundColor: "#fff" }}><Head title="Matches" side={<Seg dark plain label="Sport" value={sport} onChange={setSport} options={SPORTS.slice(1) as [Sport, string][]} />}><Seg dark label="Day" value={d} onChange={setD} options={[[0, "Today"], [1, "Tomorrow"], [2, weekday(2)], [3, weekday(3)]]} /></Head>
    <SectionList sections={sections} keyExtractor={(m) => m.id} onRefresh={pull} refreshing={pulling} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" stickySectionHeadersEnabled contentContainerStyle={{ paddingBottom: 28 }}
      ListHeaderComponent={<View style={{ padding: 16, paddingBottom: 6 }}><TextInput accessibilityLabel="Find a team or league" placeholder="Find a team or league" placeholderTextColor={C.mid} value={q} onChangeText={setQ} autoCorrect={false} style={st.input} /></View>}
      ListEmptyComponent={<View style={{ padding: 16 }}>{!data ? error ? <Fail error={error} retry={reload} /> : <Skeleton /> : <Empty title={q ? "No match found" : "No games listed"}>{q ? "Try a shorter name." : "Try another day."}</Empty>}</View>}
      renderSectionHeader={({ section }) => <View style={{ backgroundColor: "#fff", paddingHorizontal: 16, paddingTop: 12, paddingBottom: 6, borderBottomWidth: 1, borderColor: C.line }}><Soft w="s">{section.title}</Soft></View>}
      renderItem={({ item: m }) => <Pressable accessibilityRole="button" onPress={() => (m.locked ? nav.navigate("Plan") : nav.navigate("Match", { id: m.id }))} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11, paddingHorizontal: 16, borderBottomWidth: 1, borderColor: C.line, backgroundColor: pressed ? C.tint : "#fff" })}>
        <Soft w="s" num style={{ width: 42 }} color={m.state === "live" ? C.win : C.soft}>{m.state === "scheduled" ? clock(m.kickoff) : m.state === "live" ? "Live" : m.state === "final" ? "FT" : "Off"}</Soft>
        <View style={{ flex: 1, gap: 5 }}>{([[m.home, m.logo_h, m.hs], [m.away, m.logo_a, m.as]] as const).map(([n, l, s]) => <Row key={n} style={{ gap: 8 }}><Crest src={l} name={n} /><T lines={1} style={{ flex: 1 }}>{n}</T>{m.state !== "scheduled" && s != null && <T w="b" num>{s}</T>}</Row>)}</View>
        {m.pick ? <View style={{ alignItems: "flex-end", maxWidth: "38%" }}><T size={13.5} style={{ textAlign: "right" }}>{m.pick.label}</T><T w="b" num>{pct(m.pick.p)}</T></View> : m.locked ? <Soft>Locked</Soft> : null}</Pressable>} /></View>;
}

function Form({ list }: { list: FormGame[] }) { return <Row style={{ gap: 3 }}>{list.map((g, i) => <View key={i} style={{ width: 19, height: 19, borderRadius: 4, alignItems: "center", justifyContent: "center", backgroundColor: g[0] === "W" ? C.win : g[0] === "L" ? C.loss : C.mid }}><T w="b" size={11} color="#fff">{g[0]}</T></View>)}</Row>; }
function ScoreMap({ grid, home, away }: { grid: number[][]; home: string; away: string }) {
  const flat = grid.flat(), max = Math.max(...flat), top = flat.indexOf(max), mix = (s: number) => { const k = s * 0.88 + 0.03, c = (a: number) => Math.round(255 + (a - 255) * k); return `rgb(${c(12)},${c(26)},${c(51)})`; };
  return <View accessible accessibilityLabel={`Likeliest score: ${home} ${Math.floor(top / 6)}, ${away} ${top % 6}`} style={{ gap: 2 }}>{grid.map((r, i) => <Row key={i} style={{ gap: 2 }}>{r.map((v, j) => { const s = v / max; return <View key={j} style={{ flex: 1, height: 38, alignItems: "center", justifyContent: "center", backgroundColor: mix(s), borderWidth: i * 6 + j === top ? 2.5 : 0, borderColor: C.gold }}>{s >= 0.3 && <T w="s" size={12.5} color={s > 0.45 ? "#fff" : C.ink}>{i}–{j}</T>}</View>; })}</Row>)}<Soft style={{ marginTop: 7 }}>Darker means likelier. {home} goals go down, {away} goals go across.</Soft></View>;
}
export function Match() {
  const { id } = useRoute().params as { id: string }, nav = useNavigation<Go>(), { top } = useSafeAreaInsets(), { data, error, reload, pull, pulling } = useLoad<{ match: M }>("/match/" + encodeURIComponent(id), 90), m = data?.match;
  const back = <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={12} onPress={() => nav.goBack()} style={{ alignSelf: "flex-start" }}><ChevronLeft color="#fff" size={26} /></Pressable>;
  if (!m) return <Page head={<View style={{ backgroundColor: C.navy, paddingTop: top + 10, padding: 14 }}>{back}</View>}>{error ? error.code === 402 ? <Empty title="This one is for members">Your access has ended.</Empty> : <Fail error={error} retry={reload} /> : <Skeleton />}</Page>;
  const foot = m.sport === "football", o = Object.fromEntries(m.options.map((x) => [x.market, x])), sides = (foot ? [["1", m.home, C.navy], ["X", "Draw", C.mid], ["2", m.away, "#48618d"]] : [["H", m.home, C.navy], ["A", m.away, "#48618d"]]).filter(([k]) => o[k!]) as [string, string, string][];
  const rest = m.options.filter((x) => !sides.some(([k]) => k === x.market)).filter((x) => foot || x.p >= 0.5);
  return <Page pull={pull} pulling={pulling} head={<View style={{ backgroundColor: C.navy, paddingTop: top + 10, paddingHorizontal: 14, paddingBottom: 18, gap: 10 }}>{back}<Soft color={C.onNavy} style={{ textAlign: "center", marginTop: -34 }}>{m.league_name} · {date(m.kickoff)}, {clock(m.kickoff)}</Soft>
    <Row style={{ alignItems: "flex-start", marginTop: 14 }}>{([[m.home, m.logo_h, 0], [m.away, m.logo_a, 1]] as const).map(([n, l, i]) => <View key={n} style={{ flex: 1, alignItems: "center", gap: 8, order: i } as object}><Crest src={l} name={n} size={52} /><T w="b" size={18} color="#fff" style={{ textAlign: "center" }}>{n}</T><Form list={m.form[i]} /></View>)}</Row>
    {m.state !== "scheduled" && m.hs != null && <T w="b" size={26} num color="#fff" style={{ textAlign: "center" }}>{m.hs}–{m.as}</T>}</View>}>
    <View><View style={{ flexDirection: "row", gap: 2, borderRadius: 6, overflow: "hidden" }}>{sides.map(([k, , c]) => <View key={k} style={{ flex: Math.max(0.12, o[k]!.p), height: 40, backgroundColor: c, alignItems: "center", justifyContent: "center" }}><T w="s" color="#fff" num>{pct(o[k]!.p)}</T></View>)}</View><Row between style={{ marginTop: 6 }}>{sides.map(([k, n]) => <Soft key={k} lines={1} style={{ flexShrink: 1 }}>{n}</Soft>)}</Row></View>
    {m.pick && <Block title="The pick"><Card style={{ padding: 15, gap: 12 }}><Row between><T w="s" size={16.5} style={{ flex: 1 }}>{m.pick.label}</T><T w="b" size={26} num>{pct(m.pick.p)}</T></Row><View style={{ flexDirection: "row" }}><Bar p={m.pick.p} need={m.pick.price_known ? 1 / m.pick.price : null} /></View><PriceLine o={m.pick} />{m.reasons.map((r) => <Row key={r} style={{ alignItems: "flex-start", gap: 8 }}><T size={14} color={C.mid}>–</T><T size={14} style={{ flex: 1 }}>{r}</T></Row>)}{m.state === "scheduled" && <Row><BetButton text={`${m.home} v ${m.away}: ${m.pick.label}`} /></Row>}</Card></Block>}
    {m.grid && <Block title="Score map"><ScoreMap grid={m.grid} home={m.home} away={m.away} /></Block>}
    <Block title="Every chance" note="Fair is the odds with no bookmaker cut."><Lines items={rest.map((x) => <Row key={x.market} style={{ paddingHorizontal: 15, paddingVertical: 11 }}><T size={14.5} style={{ flex: 1.3 }}>{x.label}</T><Bar p={x.p} need={x.price_known ? 1 / x.price : null} /><T w="b" size={14.5} num style={{ width: 40, textAlign: "right" }}>{pct(x.p)}</T><Soft num style={{ width: 42, textAlign: "right" }}>{x.fair.toFixed(2)}</Soft></Row>)} /></Block>
    {m.form.some((f) => f.length) && <Block title="Last games">{[m.home, m.away].map((n, i) => <Lines key={n} items={[<View key="t" style={{ paddingHorizontal: 15, paddingVertical: 10 }}><T w="s">{n}</T></View>, ...[...m.form[i as 0 | 1]].reverse().map((g) => <Row key={g[5]} style={{ paddingHorizontal: 15, paddingVertical: 8 }}><Form list={[g]} /><T w="s" num>{g[1]}–{g[2]}</T><Soft lines={1} style={{ flex: 1 }}>{g[4] === "H" ? "v" : "at"} {g[3]}</Soft></Row>)]} />)}</Block>}
  </Page>;
}

const IDEAS = ["What are the best picks today?", "Give me a slip around 2 odds", "Which prices look too high?", "How good is your record?"];
export function Ask() {
  const { user } = useApp(), nav = useNavigation<Go>(), { data, error, reload } = useLoad<Chat>("/chat"), [msgs, setMsgs] = useState<Chat["messages"]>([]), [left, setLeft] = useState<number | null>(null), [text, setText] = useState(""), job = useJob(), list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => { if (data) { setMsgs(data.messages); setLeft(data.left); } }, [data]);
  const send = (t: string) => { if (!t.trim() || job.busy) return; setText(""); Keyboard.dismiss(); setMsgs((m) => [...m, { role: "user", content: t }]); void job.run(async () => { try { const r = await api<{ reply: string; left: number }>("/chat", { text: t }); setMsgs((m) => [...m, { role: "assistant", content: r.reply }]); setLeft(r.left); } catch (e) { setMsgs((m) => m.slice(0, -1)); setText(t); throw e; } }); };
  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: "#fff" }} behavior={Platform.OS === "ios" ? "padding" : undefined}><Head title="Ask" side={msgs.length ? <Pressable accessibilityRole="button" hitSlop={10} onPress={() => job.run(async () => { await api("/chat", undefined, "DELETE"); setMsgs([]); })}><T w="s" color={C.onNavy}>New chat</T></Pressable> : undefined} />
    <ScrollView ref={list} style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 14 }} keyboardShouldPersistTaps="handled" onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}>
      {!data ? error ? <Fail error={error} retry={reload} /> : <Skeleton /> : !msgs.length && <View style={{ gap: 6 }}><T w="b" size={22}>Ask about any game</T><Soft size={15}>Answers come from the engine's own numbers for the next few days.</Soft><View style={{ marginTop: 10 }}>{IDEAS.map((a) => <Pressable key={a} accessibilityRole="button" disabled={!user?.active} onPress={() => send(a)} style={({ pressed }) => ({ paddingVertical: 14, borderTopWidth: 1, borderColor: C.line, opacity: pressed ? 0.6 : 1 })}><T size={15.5}>{a}</T></Pressable>)}</View></View>}
      {msgs.map((m, i) => m.role === "user" ? <View key={i} style={{ alignSelf: "flex-end", maxWidth: "88%", backgroundColor: C.navy, borderRadius: 12, paddingHorizontal: 13, paddingVertical: 9 }}><T color="#fff">{m.content}</T></View> : <T key={i} style={{ maxWidth: "100%" }}>{m.content.replace(/\*\*(.+?)\*\*/g, "$1")}</T>)}
      {job.busy && <Soft>Checking the numbers…</Soft>}{!!job.error && <Note bad>{job.error}</Note>}</ScrollView>
    {user?.active ? <View style={{ borderTopWidth: 1, borderColor: C.line, padding: 10, paddingHorizontal: 16, gap: 6 }}><Row style={{ gap: 8 }}><TextInput accessibilityLabel="Your question" placeholder="Ask about a team or a slip" placeholderTextColor={C.mid} maxLength={1500} multiline value={text} onChangeText={setText} style={[st.input, { flex: 1, maxHeight: 120, paddingVertical: 12 }]} /><Pressable accessibilityRole="button" accessibilityLabel="Send" disabled={job.busy || !text.trim()} onPress={() => send(text)} style={{ width: 48, height: 48, borderRadius: 9, backgroundColor: C.navy, alignItems: "center", justifyContent: "center", opacity: job.busy || !text.trim() ? 0.4 : 1 }}><ArrowUp color="#fff" size={20} /></Pressable></Row>{left != null && left < 10 && <Soft>{left} questions left today</Soft>}</View>
      : <View style={{ padding: 16, gap: 10 }}><Soft size={15}>Your access has ended.</Soft><Btn onPress={() => nav.navigate("Plan")}>My plan</Btn></View>}</KeyboardAvoidingView>;
}

export function Record() {
  const { data, error, reload, pull, pulling } = useLoad<RecordData>("/record"), a = data?.all, b = data?.backtest;
  return <Page pull={pull} pulling={pulling} head={<Head title="The record" sub="Wins and losses both stay" />}>{!data || !a ? error ? <Fail error={error} retry={reload} /> : <Skeleton /> : <>
    {a.daily.n ? <Stats items={[[pct(a.daily.hit), `${a.daily.won} of ${a.daily.n} daily picks landed`], [pct(a.daily.claimed), "What we said it would be"], [(a.daily.units > 0 ? "+" : "") + a.daily.units, `Profit in stakes, on ${a.daily.priced} picks with a known price`]]} /> : <Empty title="No settled picks yet">The first results show here when the first games finish.</Empty>}
    {data.recent.length > 4 && <Card style={{ padding: 15, gap: 9 }}><T w="s" size={14}>Last {Math.min(60, data.recent.length)} picks, newest first</T><View accessible accessibilityLabel="Won and lost picks in order" style={{ flexDirection: "row", flexWrap: "wrap", gap: 3 }}>{data.recent.slice(0, 60).map((p) => <View key={p.id} style={{ width: 9, height: 20, borderRadius: 1, backgroundColor: p.status === "won" ? C.win : p.status === "lost" ? C.loss : C.mid }} />)}</View></Card>}
    {b && <Block title={`Test on ${b.daily_picks.toLocaleString("en-US")} past picks`} note={`${pct(b.daily_hit)} landed. The same stake on all of them still lost about ${Math.round(-b.daily_roi * 100)}%, because likely picks pay low odds.`}><Row><Btn small kind="line" onPress={() => void Web.openBrowserAsync(SITE + "/test")}>See every one</Btn></Row></Block>}
    {data.recent.length > 0 && <Block title="Latest results"><Lines items={data.recent.slice(0, 30).map((p) => <Row key={p.id} style={{ paddingHorizontal: 15, paddingVertical: 10 }}><View style={{ flex: 1 }}><T w="s" lines={1}>{p.label}</T><Soft lines={1}>{p.home} {p.score?.join("–") ?? "v"} {p.away}</Soft></View><Soft num>{pct(p.p)}</Soft><Status s={p.status} /></Row>)} /></Block>}</>}
  </Page>;
}
