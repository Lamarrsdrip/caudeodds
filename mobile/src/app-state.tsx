import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, forget, loadToken, onSignedOut, saveToken } from "./api";
import { alertsOff } from "./push";
import type { Config, User } from "./types";

interface State { user: User | null; ready: boolean; config: Config | null; setUser: (u: User) => void; enter: (u: User, token?: string) => Promise<void>; leave: () => Promise<void>; refresh: () => Promise<void>; toast: string; say: (t: string) => void }
const Ctx = createContext<State>(null as never);
export const useApp = () => useContext(Ctx);
export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null), [ready, setReady] = useState(false), [config, setConfig] = useState<Config | null>(null), [toast, setToast] = useState("");
  const drop = useCallback(async () => { await saveToken(null); forget(); setUser(null); }, []);
  const refresh = useCallback(async () => { const r = await api<{ user: User | null }>("/me"); if (r.user) setUser(r.user); else await drop(); }, [drop]);
  const say = useCallback((t: string) => { setToast(t); setTimeout(() => setToast((o) => (o === t ? "" : o)), 2600); }, []);
  useEffect(() => {
    onSignedOut(() => void drop());
    api<Config>("/config").then(setConfig, () => undefined);
    // Offline at start keeps the person signed in: only a clear "no" from the server signs them out.
    loadToken().then(async (t) => { if (t) await refresh().catch(() => undefined); }).finally(() => setReady(true));
  }, [refresh, drop]);
  const value = useMemo<State>(() => ({ user, ready, config, setUser, refresh, toast, say,
    enter: async (u, t) => { if (t) await saveToken(t); forget(); setUser(u); },
    leave: async () => { await alertsOff(); await api("/auth/logout", {}).catch(() => undefined); await drop(); } }), [user, ready, config, refresh, toast, say, drop]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
