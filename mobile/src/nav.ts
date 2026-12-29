import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
export type Routes = { Tabs: { screen?: keyof Tabs } | undefined; Match: { id: string }; Bets: undefined; Plan: undefined; Login: undefined; Join: undefined };
export type Tabs = { Picks: undefined; Matches: undefined; Ask: undefined; Record: undefined; Me: undefined };
export type Go = NativeStackNavigationProp<Routes>;
/** Turns the web address inside an alert into a screen. */
export function route(url: string): [keyof Routes, object?] {
  const path = url.replace(/^https?:\/\/[^/]+/, ""), m = /^\/app\/match\/([^/?#]+)/.exec(path);
  if (m) return ["Match", { id: decodeURIComponent(m[1]!) }];
  if (/^\/app\/bets/.test(path)) return ["Bets"];
  if (/^\/app\/plan/.test(path)) return ["Plan"];
  const tab = ({ matches: "Matches", ask: "Ask", record: "Record", me: "Me" } as const)[/^\/app\/(\w+)/.exec(path)?.[1] as "matches"] ?? "Picks";
  return ["Tabs", { screen: tab }];
}
