import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Image, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, type TextInputProps, type TextStyle, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChevronLeft } from "lucide-react-native";
import type { ApiError } from "./api";
import { C, F } from "./theme";
import type { PickStatus } from "./types";

type Kids = { children?: ReactNode };
/** All text goes through here, so size and weight stay the same everywhere. */
export function T({ children, size = 15, w = "r", color = C.ink, style, lines, num }: Kids & { size?: number; w?: "r" | "s" | "b"; color?: string; style?: TextStyle | TextStyle[]; lines?: number; num?: boolean }) {
  return <Text numberOfLines={lines} maxFontSizeMultiplier={1.35} style={[{ fontFamily: F[w], fontSize: size, lineHeight: Math.round(size * (size > 22 ? 1.15 : 1.42)), color }, num && { fontVariant: ["tabular-nums"] }, style]}>{children}</Text>;
}
export const Soft = (p: Parameters<typeof T>[0]) => <T size={13.5} color={C.soft} {...p} />;
export const Row = ({ children, style, between }: Kids & { style?: ViewStyle; between?: boolean }) => <View style={[{ flexDirection: "row", alignItems: "center", gap: 10 }, between && { justifyContent: "space-between" }, style]}>{children}</View>;
export const Card = ({ children, style }: Kids & { style?: ViewStyle }) => <View style={[st.card, style]}>{children}</View>;
/** Rows with a thin line between them. */
export const Lines = ({ items }: { items: ReactNode[] }) => <Card>{items.map((x, i) => <View key={i} style={i ? { borderTopWidth: 1, borderColor: C.line } : undefined}>{x}</View>)}</Card>;

export function Btn({ children, onPress, kind = "main", busy, off, small, icon }: Kids & { onPress: () => void; kind?: "main" | "line" | "gold"; busy?: boolean; off?: boolean; small?: boolean; icon?: ReactNode }) {
  const color = kind === "main" ? "#fff" : kind === "gold" ? "#161003" : C.ink;
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!(busy || off), busy: !!busy }} disabled={busy || off} onPress={onPress} hitSlop={small ? 4 : 0}
    style={({ pressed }) => [st.btn, small && { minHeight: 40, paddingHorizontal: 14 }, kind === "line" && { backgroundColor: "#fff", borderColor: "#c9cfd9" }, kind === "gold" && { backgroundColor: C.gold, borderColor: C.gold }, { opacity: off ? 0.4 : pressed ? 0.7 : 1 }]}>
    {busy ? <ActivityIndicator color={color} /> : <>{icon}<T w="s" size={small ? 14 : 15.5} color={color}>{children}</T></>}</Pressable>;
}
export const LinkText = ({ children, onPress, size = 15 }: Kids & { onPress: () => void; size?: number }) => <Pressable accessibilityRole="link" onPress={onPress} hitSlop={10}><T w="s" size={size} style={{ textDecorationLine: "underline", textDecorationColor: C.gold }}>{children}</T></Pressable>;

/** Words you switch between, with a gold line under the one you are on. */
export function Seg<V extends string | number>({ value, options, onChange, dark, plain, label }: { value: V; options: readonly (readonly [V, string])[]; onChange: (v: V) => void; dark?: boolean; plain?: boolean; label: string }) {
  return <View accessibilityRole="tablist" accessibilityLabel={label} style={{ flexDirection: "row", gap: 20 }}>{options.map(([v, name]) => { const on = v === value; return <Pressable key={String(v)} accessibilityRole="tab" accessibilityState={{ selected: on }} hitSlop={8} onPress={() => onChange(v)} style={{ paddingTop: 6, paddingBottom: dark && !plain ? 10 : 5, borderBottomWidth: plain ? 0 : dark ? 3 : 2, borderColor: on ? C.gold : "transparent" }}><T w="s" size={15} color={dark ? (on ? "#fff" : C.onNavy) : on ? C.ink : C.soft}>{name}</T></Pressable>; })}</View>;
}

export function Bar({ p, need, h = 7 }: { p: number; need?: number | null; h?: number }) {
  return <View accessibilityLabel={`Chance ${Math.round(p * 100)}%${need ? `, the odds need ${Math.round(need * 100)}%` : ""}`} style={{ height: h, borderRadius: 2, backgroundColor: C.pale, flex: 1 }}>
    <View style={{ height: h, width: `${p * 100}%`, backgroundColor: C.navy, borderTopLeftRadius: 2, borderBottomLeftRadius: 2 }} />
    {need ? <View style={{ position: "absolute", left: `${Math.min(99, need * 100)}%`, top: -5, bottom: -5, width: 6, marginLeft: -3, backgroundColor: "#fff", transform: [{ skewX: "-20deg" }], paddingHorizontal: 1.5 }}><View style={{ flex: 1, backgroundColor: C.gold }} /></View> : null}</View>;
}
const initials = (n: string) => { const w = n.replace(/\b(FC|CF|AC|AS|SC|SV|1\.)\b/g, "").trim().split(/\s+/); return (w.length > 1 ? w[0]![0]! + w[1]![0]! : n.slice(0, 2)).toUpperCase(); };
export function Crest({ src, name, size = 22, ring }: { src?: string; name: string; size?: number; ring?: boolean }) {
  const [bad, setBad] = useState(false);
  if (src && !bad) return <Image source={{ uri: src }} style={{ width: size, height: size, resizeMode: "contain" }} onError={() => setBad(true)} accessible={false} />;
  return <View style={{ width: size, height: size, borderRadius: size, backgroundColor: "#e6e9ee", alignItems: "center", justifyContent: "center", borderWidth: ring ? 1.5 : 0, borderColor: "#fff" }}><Text allowFontScaling={false} style={{ fontFamily: F.b, fontSize: size * 0.36, color: "#465266" }}>{initials(name)}</Text></View>;
}
export function Tag({ children, tone }: Kids & { tone?: "won" | "lost" }) { return <View style={{ backgroundColor: tone === "won" ? C.winBg : tone === "lost" ? C.lossBg : C.tint, borderRadius: 5, paddingHorizontal: 7, paddingVertical: 1 }}><T w="s" size={12.5} color={tone === "won" ? C.win : tone === "lost" ? C.loss : "#465266"}>{children}</T></View>; }
export const Status = ({ s }: { s: PickStatus }) => (s === "won" ? <Tag tone="won">Won</Tag> : s === "lost" ? <Tag tone="lost">Lost</Tag> : s === "void" ? <Tag>Void</Tag> : null);

export function Field({ label, ...p }: { label: string } & TextInputProps) {
  return <View style={{ gap: 5 }}><T w="s" size={14}>{label}</T><TextInput accessibilityLabel={label} placeholderTextColor={C.mid} maxFontSizeMultiplier={1.35} {...p} style={st.input} /></View>;
}
export const Note = ({ children, bad }: Kids & { bad?: boolean }) => <View accessibilityRole={bad ? "alert" : undefined} style={{ padding: 12, borderRadius: 9, backgroundColor: bad ? C.lossBg : C.tint }}><T size={14} color={bad ? "#862620" : C.ink}>{children}</T></View>;
export const Empty = ({ title, children }: Kids & { title: string }) => <Card style={{ padding: 24, alignItems: "center", gap: 3 }}><T w="s">{title}</T><Soft size={14.5} style={{ textAlign: "center" }}>{children}</Soft></Card>;
export const Fail = ({ error, retry }: { error: ApiError; retry: () => void }) => <Card style={{ padding: 20, gap: 12, alignItems: "flex-start" }}><T>{error.message}</T><Btn small kind="line" onPress={retry}>Try again</Btn></Card>;
export function Skeleton() {
  const v = useRef(new Animated.Value(1)).current;
  useEffect(() => { const a = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 0.45, duration: 800, useNativeDriver: true }), Animated.timing(v, { toValue: 1, duration: 800, useNativeDriver: true })])); a.start(); return () => a.stop(); }, [v]);
  return <Animated.View accessibilityLabel="Loading" style={{ gap: 10, opacity: v }}>{[0, 1, 2, 3].map((i) => <View key={i} style={{ height: 88, borderRadius: 10, backgroundColor: C.tint }} />)}</Animated.View>;
}

/** The navy top of a main screen. */
export function Head({ title, sub, side, back, children }: Kids & { title: string; sub?: string; side?: ReactNode; back?: () => void }) {
  const { top } = useSafeAreaInsets();
  return <View style={{ backgroundColor: C.navy, paddingTop: top + 14, paddingHorizontal: 16, paddingBottom: children ? 0 : 16, gap: 10 }}>{back && <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={12} onPress={back} style={{ alignSelf: "flex-start", marginLeft: -6 }}><ChevronLeft color="#fff" size={26} /></Pressable>}<Row between style={{ alignItems: "flex-end" }}><View style={{ flex: 1 }}><T w="b" size={27} color="#fff" style={{ letterSpacing: -0.5 }}>{title}</T>{sub ? <T color={C.onNavy}>{sub}</T> : null}</View>{side}</Row>{children}</View>;
}
export function Page({ children, head, pull, pulling, foot = 28 }: Kids & { head?: ReactNode; pull?: () => void; pulling?: boolean; foot?: number }) {
  return <View style={{ flex: 1, backgroundColor: "#fff" }}>{head}<ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingTop: 18, paddingBottom: foot, gap: 16, width: "100%", maxWidth: 720, alignSelf: "center" }} refreshControl={pull ? <RefreshControl refreshing={!!pulling} onRefresh={pull} tintColor={C.navy} colors={[C.navy]} /> : undefined}>{children}</ScrollView></View>;
}
export const Block = ({ title, note, side, children }: Kids & { title: string; note?: string; side?: ReactNode }) => <View style={{ gap: 11, marginTop: 6 }}><Row between><View style={{ flex: 1 }}><T w="s" size={17}>{title}</T>{note ? <Soft>{note}</Soft> : null}</View>{side}</Row>{children}</View>;
export function Stats({ items }: { items: [string, string, string?][] }) {
  return <Card style={{ flexDirection: "row", flexWrap: "wrap", overflow: "hidden" }}>{items.map(([v, k, color], i) => <View key={k} style={{ width: items.length % 2 && i === items.length - 1 ? "100%" : "50%", padding: 14, borderColor: C.line, borderTopWidth: i > 1 ? 1 : 0, borderLeftWidth: i % 2 ? 1 : 0 }}><T w="b" size={24} num color={color}>{v}</T><Soft>{k}</Soft></View>)}</Card>;
}
export function Sheet({ title, onClose, children }: Kids & { title: string; onClose: () => void }) {
  const { bottom } = useSafeAreaInsets();
  return <Modal transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent><KeyboardAvoidingView style={{ flex: 1, justifyContent: "flex-end" }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <Pressable accessibilityLabel="Close" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(12,26,51,.45)" }]} /><View accessibilityViewIsModal style={{ backgroundColor: "#fff", borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 18, paddingTop: 20, paddingBottom: 22 + bottom, gap: 14 }}><T w="s" size={18}>{title}</T>{children}</View></KeyboardAvoidingView></Modal>;
}
/** Runs one action at a time and keeps its error for the screen to show. */
export function useJob() {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const run = async (f: () => Promise<unknown>) => { if (busy) return; setBusy(true); setError(""); try { await f(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return { busy, error, setError, run };
}
export const st = StyleSheet.create({
  card: { backgroundColor: "#fff", borderWidth: 1, borderColor: C.line, borderRadius: 10 },
  btn: { flexDirection: "row", gap: 7, minHeight: 48, paddingHorizontal: 18, borderRadius: 9, borderWidth: 1, borderColor: C.navy, backgroundColor: C.navy, alignItems: "center", justifyContent: "center" },
  input: { minHeight: 48, borderWidth: 1, borderColor: "#c4cbd6", borderRadius: 9, paddingHorizontal: 12, fontSize: 16, fontFamily: F.r, color: C.ink, backgroundColor: "#fff" },
});
