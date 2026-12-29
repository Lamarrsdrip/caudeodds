import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { env } from "./env.js";
import { getKv, setKv } from "./db.js";

export const settingsSchema = z.object({
  trial_days: z.number().int().min(0).max(30).default(3),
  referral_days: z.number().int().min(0).max(30).default(2),
  plans: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]{2,24}$/), name: z.string().min(1).max(40), days: z.number().int().min(1).max(3660), ngn: z.number().int().min(0), usd: z.number().min(0) })).min(1).max(6)
    .default([{ id: "monthly", name: "Monthly", days: 30, ngn: 5000, usd: 4 }]),
  bank: z.object({ enabled: z.boolean(), bank_name: z.string().max(80), account_number: z.string().max(40), account_name: z.string().max(120) }).default({ enabled: false, bank_name: "", account_number: "", account_name: "" }),
  wallets: z.array(z.object({ asset: z.enum(["USDT", "USDC"]), network: z.enum(["ERC20", "TRC20"]), address: z.string().max(80) }).refine(
    (w) => (w.network === "ERC20" ? /^0x[0-9a-fA-F]{40}$/ : /^T[1-9A-HJ-NP-Za-km-z]{33}$/).test(w.address), "That wallet address does not match its network")).max(4).default([]),
  bachs_enabled: z.boolean().default(false),
  ai_model: z.string().max(60).default("claude-sonnet-5-6"),
  chat_limit_trial: z.number().int().min(0).max(1000).default(15),
  chat_limit_paid: z.number().int().min(0).max(1000).default(60),
  smtp_email: z.string().max(200).default(""),
  smtp_host: z.string().max(200).default("smtp.gmail.com"),
  public_chances: z.boolean().default(true),
  support: z.string().max(200).default(""),
});
export type Settings = z.infer<typeof settingsSchema>;
export async function getSettings(): Promise<Settings> { return settingsSchema.parse(await getKv("settings", {})); }
export async function saveSettings(patch: unknown): Promise<Settings> {
  const next = settingsSchema.parse({ ...(await getKv<object>("settings", {})), ...(patch as object) });
  await setKv("settings", next);
  return next;
}

export const SECRETS = ["openai", "anthropic", "bachs_api", "bachs_webhook", "smtp_password"] as const;
export type SecretName = (typeof SECRETS)[number];
const vaultKey = createHash("sha256").update("claudeodds-vault:" + env.VAULT_KEY).digest();
export async function setSecret(name: SecretName, value: string): Promise<void> {
  if (!value) return setKv("secret:" + name, null);
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", vaultKey, iv);
  const body = Buffer.concat([c.update(value, "utf8"), c.final()]);
  await setKv("secret:" + name, Buffer.concat([iv, c.getAuthTag(), body]).toString("base64"));
}
export async function getSecret(name: SecretName): Promise<string> {
  const raw = await getKv<string | null>("secret:" + name, null);
  if (!raw) return "";
  try {
    const b = Buffer.from(raw, "base64"), d = createDecipheriv("aes-256-gcm", vaultKey, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch { return ""; } // vault key was changed: treat as not set
}
export async function secretState(): Promise<Record<SecretName, boolean>> {
  return Object.fromEntries(await Promise.all(SECRETS.map(async (s) => [s, !!(await getSecret(s))]))) as Record<SecretName, boolean>;
}
