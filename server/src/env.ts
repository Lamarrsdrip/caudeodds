import "dotenv/config";
const dev = ["development", "dev", "local", "test"].includes((process.env["ENVIRONMENT"] ?? "production").toLowerCase());
function need(name: string, fallback: string): string {
  const v = process.env[name];
  if (v) return v;
  if (!dev) throw new Error(`${name} is not set. Add it to the environment before starting in production.`);
  return fallback;
}
export const env = {
  DEV: dev,
  MONGO_URL: need("MONGO_URL", "mongodb://127.0.0.1:27017"),
  /** The certificate that signed the database's own certificate, for a database on your own VPS. PEM text, or the same text in base64 on one line. */
  MONGO_CA: process.env["MONGO_CA"] ?? "",
  DB_NAME: process.env["DB_NAME"] ?? "claudeodds",
  JWT_SECRET: need("JWT_SECRET", "local-only-secret"),
  /** Encrypts API keys saved from the admin panel. */
  VAULT_KEY: need("VAULT_KEY", "local-only-vault"),
  ADMIN_EMAIL: (process.env["ADMIN_EMAIL"] ?? "").trim().toLowerCase(),
  ADMIN_PASSWORD: process.env["ADMIN_PASSWORD"] ?? "",
  SITE_URL: (process.env["PUBLIC_SITE_URL"] ?? "http://localhost:8000").replace(/\/$/, ""),
  COOKIE_SECURE: (process.env["COOKIE_SECURE"] ?? (dev ? "false" : "true")) !== "false",
  PORT: Number(process.env["PORT"] ?? "8000"),
};
