import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api } from "./api";

if (Platform.OS !== "web") Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });
let current: string | null = null;
/** With ask = false it only renews an address the person already allowed. */
export async function alertsOn(ask: boolean): Promise<"on" | "off" | "blocked" | "failed"> {
  if (Platform.OS === "web" || !Device.isDevice) return "off";
  try {
    let p = await Notifications.getPermissionsAsync();
    if (!p.granted && ask && p.canAskAgain) p = await Notifications.requestPermissionsAsync();
    if (!p.granted) return p.canAskAgain ? "off" : "blocked";
    if (Platform.OS === "android") await Notifications.setNotificationChannelAsync("default", { name: "Picks and results", importance: Notifications.AndroidImportance.DEFAULT });
    current = (await Notifications.getExpoPushTokenAsync()).data;
    await api("/device", { token: current, platform: Platform.OS });
    return "on";
  } catch { return "failed"; }
}
export async function alertsOff(): Promise<void> { if (current) await api("/device/off", { token: current }).catch(() => undefined); current = null; }
/** Runs `go` with the page address when somebody taps an alert. */
export function onAlertTap(go: (url: string) => void): () => void {
  if (Platform.OS === "web") return () => undefined;
  const open = (r: Notifications.NotificationResponse | null) => { const u = r?.notification.request.content.data?.["url"]; if (typeof u === "string") go(u); };
  open(Notifications.getLastNotificationResponse());
  const s = Notifications.addNotificationResponseReceivedListener(open);
  return () => s.remove();
}
