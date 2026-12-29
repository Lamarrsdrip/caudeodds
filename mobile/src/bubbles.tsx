import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { pct } from "./api";
import { C } from "./theme";
import { T } from "./ui";

/** The soft pitch, sky and peach background behind every screen. */
export function Backdrop() {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: C.page }]}><Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 200"><Defs>{([["a", 5, 0, 62, "#bdeecf"], ["b", 100, 12, 58, "#bfe4f8"], ["c", 88, 150, 70, "#ffdcc0"], ["d", 0, 200, 60, "#d0f0e0"]] as const).map(([id, x, y, r, c]) => <RadialGradient key={id} id={id} cx={x} cy={y} r={r} gradientUnits="userSpaceOnUse"><Stop offset="0" stopColor={c} stopOpacity="1" /><Stop offset="1" stopColor={c} stopOpacity="0" /></RadialGradient>)}</Defs>{["a", "b", "c", "d"].map((i) => <Rect key={i} width="100" height="200" fill={`url(#${i})`} />)}</Svg></View>;
}

/** Fills up to our chance. The tangerine line is the chance the odds need. */
export function Chance({ p, price, size = 64 }: { p: number; price?: number | null; size?: number }) {
  const v = useRef(new Animated.Value(0)).current, need = price ? Math.min(0.97, 1 / price) : 0;
  useEffect(() => { Animated.timing(v, { toValue: 1, duration: 750, easing: Easing.out(Easing.back(1.1)), useNativeDriver: true }).start(); }, [v]);
  return <View accessible accessibilityLabel={`Chance ${pct(p)}${need ? `, the odds need ${pct(need)}` : ""}`} style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", backgroundColor: "rgba(255,255,255,.75)", alignItems: "center", justifyContent: "center" }}>
    <Animated.View style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: size * p, backgroundColor: C.liquid, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [size * p, 0] }) }] }} />
    {need ? <View style={{ position: "absolute", left: 0, right: 0, bottom: size * need, height: 2.5, backgroundColor: C.gold }} /> : null}
    <View style={{ position: "absolute", left: size * 0.16, top: size * 0.13, width: size * 0.24, height: size * 0.14, borderRadius: size, backgroundColor: "rgba(255,255,255,.8)", transform: [{ rotate: "-32deg" }] }} /><View style={[StyleSheet.absoluteFill, { borderRadius: size / 2, borderWidth: 1.5, borderColor: "rgba(10,59,46,.14)" }]} />
    <T w="b" size={size * 0.31} num head>{pct(p)}</T></View>;
}

export interface Game { home: string; away: string; league: string; chances: { home: number; draw?: number; away: number } | null }
const TINT = ["#9be8bf", "#a4d9f5", "#ffcba0", "#bfe8a8"];
interface Ball { x: number; y: number; r: number; name: string; says: string; p: number; c: string }
/** Same packing as the website: biggest in the middle, the rest pushed around it. */
function pack(games: Game[], w: number, h: number): Ball[] {
  const list = games.flatMap((g) => { if (!g.chances) return []; const o = [[g.chances.home, g.home], [g.chances.away, g.away]] as const, [p, name] = o[0][0] >= o[1][0] ? o[0] : o[1]; return [{ p, name, says: `${g.home} v ${g.away}` }]; }).sort((a, b) => b.p - a.p).slice(0, 8)
    .map((b, i) => ({ ...b, c: TINT[i % 4]!, r: 29 + Math.max(0.08, Math.min(1, (b.p - 0.35) / 0.55)) * 42, x: w / 2 + Math.cos(i * 2.4) * (i ? 40 + i * 24 : 0), y: h / 2 + Math.sin(i * 2.4) * (i ? 36 + i * 20 : 0) }));
  // Never more bubble than there is room for.
  const fit = Math.min(1, Math.sqrt((w * h * 0.6) / list.reduce((t, b) => t + Math.PI * (b.r + 4) ** 2, 1)));
  for (const b of list) b.r *= fit;
  for (let n = 0; n < 500; n++) for (let i = 0; i < list.length; i++) {
    const a = list[i]!, pull = n < 260 ? 1 : 0; a.x += (w / 2 - a.x) * 0.012 * pull; a.y += (h / 2 - a.y) * 0.02 * pull;
    for (let j = i + 1; j < list.length; j++) { const b = list[j]!, dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, over = a.r + b.r + 7 - d; if (over > 0) { a.x -= (dx / d) * over * 0.5; a.y -= (dy / d) * over * 0.5; b.x += (dx / d) * over * 0.5; b.y += (dy / d) * over * 0.5; } }
    a.x = Math.max(a.r, Math.min(w - a.r, a.x)); a.y = Math.max(a.r, Math.min(h - a.r, a.y));
  }
  return list;
}
function Bubble({ b, i }: { b: Ball; i: number }) {
  const drift = useRef(new Animated.Value(0)).current, pop = useRef(new Animated.Value(0)).current, [open, setOpen] = useState(false);
  useEffect(() => { const a = Animated.loop(Animated.sequence([Animated.timing(drift, { toValue: 1, duration: 2600 + i * 330, easing: Easing.inOut(Easing.sin), useNativeDriver: true }), Animated.timing(drift, { toValue: 0, duration: 2600 + i * 330, easing: Easing.inOut(Easing.sin), useNativeDriver: true })])); a.start(); return () => a.stop(); }, [drift, i]);
  const tap = () => { if (Platform.OS !== "web") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined); Animated.timing(pop, { toValue: 1, duration: 170, useNativeDriver: true }).start(() => { setOpen(!open); pop.setValue(-1); Animated.spring(pop, { toValue: 0, useNativeDriver: true, bounciness: 14 }).start(); }); };
  const s = b.r * 2;
  return <Animated.View style={{ position: "absolute", left: b.x - b.r, top: b.y - b.r, opacity: pop.interpolate({ inputRange: [-1, 0, 1], outputRange: [0, 1, 0] }), transform: [{ translateY: drift.interpolate({ inputRange: [0, 1], outputRange: [-3, 4] }) }, { translateX: drift.interpolate({ inputRange: [0, 1], outputRange: [i % 2 ? 2 : -2, i % 2 ? -2 : 2] }) }, { scale: pop.interpolate({ inputRange: [-1, 0, 1], outputRange: [0.4, 1, 1.35] }) }] }}>
    <Pressable accessibilityRole="button" accessibilityLabel={`${b.name} ${pct(b.p)}, ${b.says}`} onPress={tap} style={{ width: s, height: s, alignItems: "center", justifyContent: "center" }}><Svg width={s} height={s} viewBox="0 0 100 100" style={StyleSheet.absoluteFill}><Defs><RadialGradient id={"g" + i} cx="32" cy="26" r="78" gradientUnits="userSpaceOnUse"><Stop offset="0.05" stopColor="#fff" stopOpacity="1" /><Stop offset="0.3" stopColor="#fff" stopOpacity="0.62" /><Stop offset="0.65" stopColor={b.c} stopOpacity="0.35" /><Stop offset="1" stopColor={b.c} stopOpacity="1" /></RadialGradient></Defs><Circle cx="50" cy="50" r="49" fill={`url(#g${i})`} stroke="#fff" strokeOpacity="0.9" strokeWidth="1.6" /></Svg>
      {open ? <T w="s" size={Math.max(10.5, b.r * 0.2)} style={{ textAlign: "center", paddingHorizontal: b.r * 0.2 }}>{b.says}</T> : <><T w="b" head size={b.r * 0.5} num>{pct(b.p)}</T><T w="s" size={Math.max(10.5, b.r * 0.22)} lines={1} style={{ maxWidth: b.r * 1.6 }}>{b.name}</T></>}</Pressable></Animated.View>;
}
export function Bubbles({ games, height = 300 }: { games: Game[]; height?: number }) {
  const [w, setW] = useState(0), balls = useMemo(() => (w ? pack(games, w, height) : []), [games, w, height]);
  return <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height }}>{balls.map((b, i) => <Bubble key={b.says} b={b} i={i} />)}</View>;
}
