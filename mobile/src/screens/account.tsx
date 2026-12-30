import { useNavigation } from "@react-navigation/native";
import * as Web from "expo-web-browser";
import { Check } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Alert, Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Share, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, CAN_BUY, date, deviceId, money, pct, SITE, useLoad } from "../api";
import { useApp } from "../app-state";
import { BOOK, ChooseBookmaker } from "../cards";
import { Backdrop, Bubbles, type Game } from "../bubbles";
import type { Go } from "../nav";
import { alertsOn } from "../push";
import { C } from "../theme";
import type { Bets as B, User } from "../types";
import { Block, Btn, Card, Empty, Fail, Field, Head, Lines, LinkText, Note, Page, Row, Sheet, Skeleton, Soft, Stats, Status, T, useJob } from "../ui";

type Step = "join" | "login" | "forgot" | "reset";
export function Auth({ start }: { start: "join" | "login" }) {
  const { enter, config } = useApp(), { top, bottom } = useSafeAreaInsets(), job = useJob(), [step, setStep] = useState<Step>(start), [f, setF] = useState({ name: "", email: "", password: "", code: "" }), [adult, setAdult] = useState(false), join = step === "join", { data } = useLoad<{ matches: Game[] }>(start === "join" ? "/public/today" : null), games = data?.matches ?? [];
  const on = (k: keyof typeof f) => ({ value: f[k], onChangeText: (v: string) => setF((o) => ({ ...o, [k]: v })) }), to = (s: Step) => { job.setError(""); setStep(s); };
  const go = () => job.run(async () => {
    const email = f.email.trim();
    if (step === "forgot") { await api("/auth/forgot", { email }); return to("reset"); }
    const r = await api<{ user: User; token?: string }>("/auth/" + { join: "register", login: "login", reset: "reset" }[step], step === "join" ? { email, password: f.password, name: f.name, adult, device: await deviceId() } : step === "reset" ? { email, code: f.code, password: f.password } : { email, password: f.password });
    if (!r.token) throw new Error("Please update the app and try again.");
    await enter(r.user, r.token); return undefined;
  });
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}><Backdrop /><ScrollView keyboardShouldPersistTaps="handled" bounces={false} contentContainerStyle={{ flexGrow: 1, paddingBottom: bottom + 24 }}>
    <View style={{ paddingTop: top + 22, paddingHorizontal: 20, gap: 14 }}><Row style={{ gap: 10 }}><Image source={require("../../assets/mark.png")} style={{ width: 42, height: 42 }} accessible={false} /><T w="b" size={23}>ClaudeOdds</T></Row>{join && !!games.length && <Bubbles games={games} height={250} />}<T w="b" size={join ? 38 : 34} style={{ letterSpacing: -0.8, marginTop: join ? 0 : 26 }}>{{ join: "See the real chance first.", login: "Welcome back", forgot: "Reset your password", reset: "Enter your code" }[step]}</T>{join && <T size={16} color={C.soft}>{config?.trial_days ?? 3} days of full access, free. No card needed.</T>}{step === "reset" && <T color={C.soft}>We sent a 6-digit code to {f.email.trim()}.</T>}</View>
    <View style={{ padding: 20, gap: 15 }}>{join && <Field label="Name" autoComplete="name" textContentType="name" maxLength={60} {...on("name")} />}{step !== "reset" && <Field label="Email" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="username" {...on("email")} />}{step === "reset" && <Field label="Code" keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" {...on("code")} />}
      {step !== "forgot" && <Field label={step === "reset" ? "New password" : "Password"} secureTextEntry autoCapitalize="none" autoComplete={step === "login" ? "current-password" : "new-password"} textContentType={step === "login" ? "password" : "newPassword"} onSubmitEditing={go} {...on("password")} />}
      {join && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: adult }} onPress={() => setAdult(!adult)} style={{ flexDirection: "row", gap: 10, alignItems: "center" }}><View style={{ width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: adult ? C.navy : C.mid, backgroundColor: adult ? C.navy : "#fff", alignItems: "center", justifyContent: "center" }}>{adult && <Check size={15} color="#fff" strokeWidth={3} />}</View><T size={14.5} style={{ flex: 1 }}>I am 18 or older and I agree to the terms.</T></Pressable>}
      {!!job.error && <Note bad>{job.error}</Note>}<Btn kind={join ? "gold" : "main"} busy={job.busy} off={(join && (!adult || !f.name.trim())) || !f.email.trim() || (step !== "forgot" && !f.password)} onPress={go}>{{ join: "Create account", login: "Sign in", forgot: "Send code", reset: "Save password" }[step]}</Btn>
      <Row between><LinkText size={14.5} onPress={() => to(join ? "login" : "join")}>{join ? "I have an account" : "Start free"}</LinkText>{step === "login" ? <LinkText size={14.5} onPress={() => to("forgot")}>Forgot password</LinkText> : join ? <LinkText size={14.5} onPress={() => void Web.openBrowserAsync(SITE + "/terms")}>Terms</LinkText> : null}</Row></View></ScrollView></KeyboardAvoidingView>;
}

const left = (u: User) => Math.max(0, Math.ceil((Date.parse(u.access_until ?? "") - Date.now()) / 864e5)) || 0;
export function Me() {
  const { user, setUser, leave, say, refresh, config } = useApp(), nav = useNavigation<Go>(), job = useJob(), [ask, setAsk] = useState(false), [alerts, setAlerts] = useState<string>(""), [gone, setGone] = useState(false), [pw, setPw] = useState("");
  useEffect(() => { void alertsOn(false).then(setAlerts); void refresh().catch(() => undefined); }, [refresh]);
  if (!user) return null;
  const flip = (k: keyof User["notify"], v: boolean) => { const old = user; setUser({ ...user, notify: { ...user.notify, [k]: v } }); api<{ user: User }>("/me", { notify: { ...user.notify, [k]: v } }, "PATCH").then((r) => setUser(r.user), (e: Error) => { setUser(old); say(e.message); }); };
  const turnOn = async () => { const r = await alertsOn(true); setAlerts(r); if (r === "blocked") void Linking.openSettings(); else if (r !== "on") say("Alerts could not be turned on"); };
  const item = (title: string, note: string, side: React.ReactNode) => <Row between style={{ padding: 14 }}><View style={{ flex: 1 }}><T w="s">{title}</T>{note ? <Soft>{note}</Soft> : null}</View>{side}</Row>;
  return <Page head={<Head title={user.name} sub={user.email} />}>
    <Lines items={[item(user.admin ? "Admin" : user.plan === "trial" && user.active ? "Free trial" : user.active ? "Your plan" : "No plan", user.admin ? "Every pick is open" : user.active ? `${left(user)} days left` : "One free pick every day", <Btn small kind="line" onPress={() => nav.navigate("Plan")}>Open</Btn>), item("My bets", "Your own profit and monthly limit", <Btn small kind="line" onPress={() => nav.navigate("Bets")}>Open</Btn>), item("Bookmaker", user.bookmaker ? `${BOOK[user.bookmaker]} opens when you tap Bet` : "SportyBet or Stake", <Btn small kind="line" onPress={() => setAsk(true)}>{user.bookmaker ? "Change" : "Choose"}</Btn>)]} />
    <Block title="Alerts and emails"><Lines items={[...(alerts === "on" ? [] : [item("Alerts on this phone", "", <Btn small onPress={() => void turnOn()}>Turn on</Btn>)]), ...([["picks", "Alert: daily picks are ready"], ["results", "Alert: my bets and slips"], ["mail_picks", "Email: daily picks"], ["mail_week", "Email: weekly results"]] as const).map(([k, t]) => <Row key={k} between style={{ paddingHorizontal: 14, paddingVertical: 10 }}><T style={{ flex: 1 }}>{t}</T><Switch accessibilityLabel={t} value={user.notify[k]} onValueChange={(v) => flip(k, v)} trackColor={{ true: C.navy, false: "#cddbd4" }} thumbColor="#fff" /></Row>)]} /></Block>
    <Block title="Invite a friend" note={config ? `They get ${config.trial_days + config.referral_days} free days instead of ${config.trial_days}.` : undefined}><Row><Btn small kind="line" onPress={() => void Share.share({ message: `${SITE}/join?ref=${user.ref_code}` })}>Share my link</Btn></Row></Block>
    <Row style={{ flexWrap: "wrap", gap: 22, marginTop: 8 }}><LinkText onPress={() => void leave()}>Sign out</LinkText><LinkText onPress={() => void Web.openBrowserAsync(SITE + "/safe")}>Play safe</LinkText><LinkText onPress={() => void Web.openBrowserAsync(SITE + "/terms")}>Terms</LinkText><LinkText onPress={() => setGone(true)}>Delete account</LinkText></Row>
    {ask && <ChooseBookmaker onClose={() => setAsk(false)} />}
    {gone && <Sheet title="Delete your account?" onClose={() => setGone(false)}><Soft size={15}>Your bets, chats and any days left are removed for good.</Soft><Field label="Your password" secureTextEntry autoCapitalize="none" value={pw} onChangeText={setPw} />{!!job.error && <Note bad>{job.error}</Note>}<Btn busy={job.busy} off={!pw} onPress={() => job.run(async () => { await api("/me", { password: pw }, "DELETE"); setGone(false); await leave(); })}>Delete it</Btn></Sheet>}
  </Page>;
}

export function Plan() {
  const { user, config } = useApp(), nav = useNavigation<Go>();
  if (!user) return null;
  return <Page head={<Head title={user.active ? "Your plan" : "Your access has ended"} sub={user.admin ? "Every pick is open" : user.active ? `${left(user)} days left, until ${date(user.access_until!)}` : "One free pick every day stays open"} back={nav.goBack} />}>
    {CAN_BUY ? <><Lines items={(config?.plans ?? []).map((p) => <Row key={p.id} between style={{ padding: 15 }}><View><T w="s" size={16}>{p.name}</T><Soft>{p.days} days</Soft></View><T w="b" size={20} num>{p.price}</T></Row>)} /><Btn onPress={() => void Web.openBrowserAsync(SITE + "/app/plan")}>Pay on our website</Btn><Soft>Sign in there with the same email. Your days show up here as soon as your payment is checked. Nothing renews by itself.</Soft></> : <Card style={{ padding: 15 }}><T>Plans can't be bought inside this app. If your account has days on it, everything opens here by itself.</T></Card>}
  </Page>;
}

export function Bets() {
  const { say, user } = useApp(), sign = user?.sign ?? "$", nav = useNavigation<Go>(), { data, error, reload, pull, pulling } = useLoad<B>("/bets"), job = useJob(), [lim, setLim] = useState<string | null>(null), s = data?.stats;
  const remove = (id: string, label: string) => Alert.alert("Remove this bet?", label, [{ text: "Keep", style: "cancel" }, { text: "Remove", style: "destructive", onPress: () => void api("/bets/" + id, undefined, "DELETE").then(reload, (e: Error) => say(e.message)) }]);
  return <Page pull={pull} pulling={pulling} head={<Head title="My bets" back={nav.goBack} />}>{!data || !s ? error ? <Fail error={error} retry={reload} /> : <Skeleton /> : <>
    <Stats items={[[`${s.profit < 0 ? "−" : "+"}${money(Math.abs(s.profit), sign)}`, "Profit so far", s.profit < 0 ? C.loss : C.win], [s.settled ? pct(s.won / s.settled) : "–", `${s.won} of ${s.settled} won`], [money(s.month, sign), s.limit ? `Staked this month, limit ${money(s.limit, sign)}` : "Staked this month"]]} />
    {s.limit != null && s.month > s.limit && <Note bad>You have passed your monthly limit. It is a good time to stop until next month.</Note>}
    <Row style={{ alignItems: "flex-end" }}><View style={{ flex: 1 }}><Field label={`Monthly limit (${sign.trim()})`} keyboardType="number-pad" placeholder="No limit set" value={lim ?? (s.limit ? String(s.limit) : "")} onChangeText={(v) => setLim(v.replace(/\D/g, ""))} /></View><Btn kind="line" off={lim == null} busy={job.busy} onPress={() => job.run(async () => { await api("/me", { stake_limit: Number(lim) || null }, "PATCH"); say("Limit saved"); setLim(null); await reload(); })}>Save</Btn></Row>{!!job.error && <Note bad>{job.error}</Note>}
    {data.bets.length ? <Lines items={data.bets.map((b) => <Pressable key={b.id} disabled={b.status !== "open"} onLongPress={() => remove(b.id, b.label)}><Row style={{ paddingHorizontal: 15, paddingVertical: 10 }}><View style={{ flex: 1 }}><T w="s" lines={1}>{b.label}</T><Soft lines={1}>{b.title}, {money(b.stake, sign)} at {b.odds.toFixed(2)}</Soft></View><Status s={b.status} />{b.status === "open" && <LinkText size={13.5} onPress={() => remove(b.id, b.label)}>Remove</LinkText>}</Row></Pressable>)} /> : <Empty title="Nothing here yet">Open a pick and tap Track. Results fill in by themselves.</Empty>}</>}
  </Page>;
}
