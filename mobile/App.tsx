import { Archivo_400Regular, Archivo_600SemiBold, Archivo_700Bold, useFonts } from "@expo-google-fonts/archivo";
import { LibreCaslonDisplay_400Regular } from "@expo-google-fonts/libre-caslon-display";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { createNavigationContainerRef, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import * as Splash from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { CalendarDays, ChartNoAxesColumn, MessageSquare, Target, UserRound } from "lucide-react-native";
import { useEffect } from "react";
import { View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { AppProvider, useApp } from "./src/app-state";
import { type Routes, route, type Tabs as TabRoutes } from "./src/nav";
import { alertsOn, onAlertTap } from "./src/push";
import { Auth, Bets, Me, Plan } from "./src/screens/account";
import { Ask, Match, Matches, Picks, Record } from "./src/screens/main";
import { C, F } from "./src/theme";
import { T } from "./src/ui";

void Splash.preventAutoHideAsync().catch(() => undefined);
const Stack = createNativeStackNavigator<Routes>(), Tab = createBottomTabNavigator<TabRoutes>(), nav = createNavigationContainerRef<Routes>();
const ICON = { Picks: Target, Matches: CalendarDays, Ask: MessageSquare, Record: ChartNoAxesColumn, Me: UserRound };

function Tabs() {
  return <Tab.Navigator screenOptions={({ route: r }) => ({ headerShown: false, tabBarActiveTintColor: C.navy, tabBarInactiveTintColor: "#6c7789", tabBarLabelStyle: { fontFamily: F.s, fontSize: 11 }, tabBarStyle: { backgroundColor: "#fff", borderTopColor: C.line, elevation: 0 }, tabBarHideOnKeyboard: true, tabBarIcon: ({ color, focused }) => { const I = ICON[r.name]; return <I size={22} color={color} strokeWidth={focused ? 2.4 : 1.9} />; } })}>
    <Tab.Screen name="Picks" component={Picks} /><Tab.Screen name="Matches" component={Matches} /><Tab.Screen name="Ask" component={Ask} /><Tab.Screen name="Record" component={Record} /><Tab.Screen name="Me" component={Me} /></Tab.Navigator>;
}
function Toast() {
  const { toast } = useApp(), { bottom } = useSafeAreaInsets();
  return toast ? <View pointerEvents="none" accessibilityLiveRegion="polite" style={{ position: "absolute", left: 16, right: 16, bottom: bottom + 70, alignItems: "center" }}><View style={{ backgroundColor: C.ink, borderRadius: 9, paddingHorizontal: 16, paddingVertical: 10 }}><T size={14.5} color="#fff">{toast}</T></View></View> : null;
}
function Shell() {
  const { user, ready } = useApp(), [fonts, failed] = useFonts({ Archivo_400Regular, Archivo_600SemiBold, Archivo_700Bold, LibreCaslonDisplay_400Regular }), show = ready && (fonts || !!failed);
  useEffect(() => { if (show) void Splash.hideAsync().catch(() => undefined); }, [show]);
  useEffect(() => { if (user?.id) void alertsOn(false); }, [user?.id]);
  useEffect(() => (user && show ? onAlertTap((url) => { const [name, params] = route(url); if (nav.isReady()) (nav.navigate as (n: string, p?: object) => void)(name, params); }) : undefined), [!!user, show]);
  if (!show) return <View style={{ flex: 1, backgroundColor: C.navy }} />;
  return <><StatusBar style="light" /><NavigationContainer ref={nav}><Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "#fff" } }}>
    {user ? <><Stack.Screen name="Tabs" component={Tabs} /><Stack.Screen name="Match" component={Match} /><Stack.Screen name="Bets" component={Bets} /><Stack.Screen name="Plan" component={Plan} /></> : <Stack.Screen name="Join">{() => <Auth start="join" />}</Stack.Screen>}
  </Stack.Navigator></NavigationContainer><Toast /></>;
}
export default function App() { return <SafeAreaProvider><AppProvider><Shell /></AppProvider></SafeAreaProvider>; }
