import { Archivo_400Regular, Archivo_600SemiBold, Archivo_700Bold, useFonts } from "@expo-google-fonts/archivo";
import { Gabarito_600SemiBold, Gabarito_700Bold } from "@expo-google-fonts/gabarito";
import { type BottomTabBarProps, createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { createNavigationContainerRef, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { BlurView } from "expo-blur";
import * as Splash from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { CalendarDays, ChartNoAxesColumn, MessageSquare, Target, UserRound } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { AppProvider, useApp } from "./src/app-state";
import { type Routes, route, type Tabs as TabRoutes } from "./src/nav";
import { alertsOn, onAlertTap } from "./src/push";
import { Auth, Bets, Me, Plan } from "./src/screens/account";
import { Ask, Match, Matches, Picks, Record } from "./src/screens/main";
import { C } from "./src/theme";
import { T } from "./src/ui";

void Splash.preventAutoHideAsync().catch(() => undefined);
const Stack = createNativeStackNavigator<Routes>(), Tab = createBottomTabNavigator<TabRoutes>(), nav = createNavigationContainerRef<Routes>();
const ICON = { Picks: Target, Matches: CalendarDays, Ask: MessageSquare, Record: ChartNoAxesColumn, Me: UserRound };

/** The floating glass bar. It hides while someone types. */
function Bar({ state, navigation }: BottomTabBarProps) {
  const { bottom } = useSafeAreaInsets(), [typing, setTyping] = useState(false);
  useEffect(() => { const a = Keyboard.addListener("keyboardDidShow", () => setTyping(true)), b = Keyboard.addListener("keyboardDidHide", () => setTyping(false)); return () => { a.remove(); b.remove(); }; }, []);
  if (typing) return null;
  return <View style={{ position: "absolute", left: 12, right: 12, bottom: Math.max(bottom, 10), borderRadius: 27, shadowColor: "#0a3b2e", shadowOpacity: 0.22, shadowRadius: 18, shadowOffset: { width: 0, height: 9 }, elevation: 10, backgroundColor: Platform.OS === "ios" ? undefined : "#fbfefc" }}><View style={{ flexDirection: "row", padding: 5, borderRadius: 27, overflow: "hidden", borderWidth: 1, borderColor: C.edge, backgroundColor: Platform.OS === "ios" ? "transparent" : "#fbfefc" }}>{Platform.OS === "ios" && <><BlurView intensity={50} tint="light" style={StyleSheet.absoluteFill} /><View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(255,255,255,.55)" }]} /></>}{state.routes.map((r, i) => { const on = state.index === i, name = r.name as keyof TabRoutes, I = ICON[name]; return <Pressable key={r.key} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={name} onPress={() => { const e = navigation.emit({ type: "tabPress", target: r.key, canPreventDefault: true }); if (!on && !e.defaultPrevented) navigation.navigate(r.name); }} style={{ flex: 1, alignItems: "center", gap: 2, paddingTop: 8, paddingBottom: 6, borderRadius: 22, backgroundColor: on ? C.navy : "transparent" }}><I size={21} color={on ? "#fff" : C.soft} strokeWidth={on ? 2.4 : 2} /><T w="s" size={11} color={on ? "#fff" : C.soft}>{name}</T></Pressable>; })}</View></View>;
}
function Tabs() {
  return <Tab.Navigator tabBar={(p) => <Bar {...p} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: C.page } }}>
    <Tab.Screen name="Picks" component={Picks} /><Tab.Screen name="Matches" component={Matches} /><Tab.Screen name="Ask" component={Ask} /><Tab.Screen name="Record" component={Record} /><Tab.Screen name="Me" component={Me} /></Tab.Navigator>;
}
function Toast() {
  const { toast } = useApp(), { bottom } = useSafeAreaInsets();
  return toast ? <View pointerEvents="none" accessibilityLiveRegion="polite" style={{ position: "absolute", left: 16, right: 16, bottom: bottom + 96, alignItems: "center" }}><View style={{ backgroundColor: C.navy, borderRadius: 99, paddingHorizontal: 18, paddingVertical: 10 }}><T size={14.5} color="#fff">{toast}</T></View></View> : null;
}
function Shell() {
  const { user, ready } = useApp(), [fonts, failed] = useFonts({ Archivo_400Regular, Archivo_600SemiBold, Archivo_700Bold, Gabarito_600SemiBold, Gabarito_700Bold }), show = ready && (fonts || !!failed);
  useEffect(() => { if (show) void Splash.hideAsync().catch(() => undefined); }, [show]);
  useEffect(() => { if (user?.id) void alertsOn(false); }, [user?.id]);
  useEffect(() => (user && show ? onAlertTap((url) => { const [name, params] = route(url); if (nav.isReady()) (nav.navigate as (n: string, p?: object) => void)(name, params); }) : undefined), [!!user, show]);
  if (!show) return <View style={{ flex: 1, backgroundColor: C.navy }} />;
  return <><StatusBar style="dark" /><NavigationContainer ref={nav}><Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.page } }}>
    {user ? <><Stack.Screen name="Tabs" component={Tabs} /><Stack.Screen name="Match" component={Match} /><Stack.Screen name="Bets" component={Bets} /><Stack.Screen name="Plan" component={Plan} /></> : <Stack.Screen name="Join">{() => <Auth start="join" />}</Stack.Screen>}
  </Stack.Navigator></NavigationContainer><Toast /></>;
}
export default function App() { return <SafeAreaProvider><AppProvider><Shell /></AppProvider></SafeAreaProvider>; }
