import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { brotliDecompressSync } from "node:zlib";
import type { FastifyRequest } from "fastify";

// Where a visitor is, worked out on this server with no outside service (the same
// lookup and data file as XauCloud, see data/ip-country.NOTICE.md). It decides one
// thing people see: the currency, and with it the ways to pay.
interface Table {
  countries: string[];
  v4Starts: Uint32Array;
  v4Country: Uint8Array;
  v6Starts: BigUint64Array;
  v6Country: Uint8Array;
}

let table: Table | null | undefined;
function loadTable(): Table | null {
  if (table !== undefined) return table;
  try {
    const raw = brotliDecompressSync(readFileSync(new URL("../data/ip-country.bin.br", import.meta.url)));
    let o = 0;
    if (raw.toString("ascii", 0, 4) !== "XCIP" || raw[4] !== 1) throw new Error("bad header");
    o = 5;
    const countryCount = raw.readUInt16LE(o); o += 2;
    const countries: string[] = [];
    for (let i = 0; i < countryCount; i++) { countries.push(raw.toString("ascii", o, o + 2)); o += 2; }
    const v4Count = raw.readUInt32LE(o); o += 4;
    const v6Count = raw.readUInt32LE(o); o += 4;
    const v4Starts = new Uint32Array(v4Count);
    let acc = 0;
    for (let i = 0; i < v4Count; i++) {
      let shift = 0, delta = 0, b = 0;
      do { b = raw[o++]!; delta += (b & 0x7f) * 2 ** shift; shift += 7; } while (b & 0x80);
      acc += delta;
      v4Starts[i] = acc;
    }
    const v4Country = Uint8Array.from(raw.subarray(o, o + v4Count)); o += v4Count;
    const v6Starts = new BigUint64Array(v6Count);
    let acc6 = 0n;
    for (let i = 0; i < v6Count; i++) {
      let shift = 0n, delta = 0n, b = 0;
      do { b = raw[o++]!; delta |= BigInt(b & 0x7f) << shift; shift += 7n; } while (b & 0x80);
      acc6 += delta;
      v6Starts[i] = acc6;
    }
    const v6Country = Uint8Array.from(raw.subarray(o, o + v6Count)); o += v6Count;
    if (o !== raw.length) throw new Error("trailing bytes");
    table = { countries, v4Starts, v4Country, v6Starts, v6Country };
  } catch {
    table = null; // a missing table must never stop the site
  }
  return table;
}

function lastAtOrBelow<T extends number | bigint>(starts: ArrayLike<T>, key: T): number {
  let lo = 0, hi = starts.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid]! <= key) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

function ipv4ToNumber(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

/** Upper 64 bits of an IPv6 address, or an embedded IPv4 (IPv4-mapped), or null. */
function parseIpv6(ip: string): { v4: number } | { prefix: bigint } | null {
  let addr = ip.split("%")[0]!.toLowerCase();
  let tail: number[] = [];
  const lastColon = addr.lastIndexOf(":");
  if (addr.slice(lastColon + 1).includes(".")) {
    const v4 = ipv4ToNumber(addr.slice(lastColon + 1));
    if (v4 === null) return null;
    tail = [v4 >>> 16, v4 & 0xffff];
    addr = addr.slice(0, lastColon + 1) + "0:0";
  }
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...rest].map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  if (groups.length !== 8 || groups.some(Number.isNaN)) return null;
  if (tail.length) { groups[6] = tail[0]!; groups[7] = tail[1]!; }
  // ::ffff:a.b.c.d — IPv4-mapped
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) return { v4: groups[6]! * 65536 + groups[7]! };
  let prefix = 0n;
  for (let i = 0; i < 4; i++) prefix = (prefix << 16n) | BigInt(groups[i]!);
  return { prefix };
}

// Private, shared, loopback, link-local, documentation and multicast space never
// identifies a country (the source data even tags 192.168.0.0/16 with one).
const NON_PUBLIC_V4_CIDRS: ReadonlyArray<readonly [string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
];
const NON_PUBLIC_V4: ReadonlyArray<readonly [number, number]> = NON_PUBLIC_V4_CIDRS.map(([base, bits]): readonly [number, number] => {
  const start = ipv4ToNumber(base) ?? 0;
  return [start, start + 2 ** (32 - bits) - 1];
});

function isPublicV4(n: number): boolean {
  return !NON_PUBLIC_V4.some(([lo, hi]) => n >= lo && n <= hi);
}

function isPublicV6Prefix(prefix: bigint): boolean {
  const top16 = Number(prefix >> 48n);
  if (top16 === 0) return false; // ::/16 — unspecified, loopback, IPv4-compatible
  if ((top16 & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((top16 & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if ((top16 & 0xff00) === 0xff00) return false; // ff00::/8 multicast
  if (top16 === 0x2001 && Number((prefix >> 32n) & 0xffffn) === 0x0db8) return false; // 2001:db8::/32 documentation
  return true;
}

/** ISO country code for a public IP address, or "" when unknown/private. */
export function lookupIpCountry(ip: string | null | undefined): string {
  const value = String(ip ?? "").trim();
  const kind = isIP(value);
  if (!kind) return "";
  const t = loadTable();
  if (!t) return "";
  let idx = 0;
  const v6 = kind === 6 ? parseIpv6(value) : null;
  const v4 = kind === 4 ? ipv4ToNumber(value) : v6 && "v4" in v6 ? v6.v4 : null;
  if (v4 !== null) {
    if (!isPublicV4(v4)) return "";
    const i = lastAtOrBelow(t.v4Starts, v4);
    idx = i >= 0 ? t.v4Country[i]! : 0;
  } else if (v6 && "prefix" in v6) {
    if (!isPublicV6Prefix(v6.prefix)) return "";
    const i = lastAtOrBelow(t.v6Starts, v6.prefix);
    idx = i >= 0 ? t.v6Country[i]! : 0;
  }
  const code = idx > 0 ? t.countries[idx - 1] ?? "" : "";
  return code;
}


const one = (v: unknown) => String((Array.isArray(v) ? v[0] : v) ?? "").trim();
/** Two-letter country of this request, or "" when nobody can tell. */
export function countryOf(req: Pick<FastifyRequest, "headers" | "ip">): string {
  for (const h of ["cf-ipcountry", "x-vercel-ip-country", "x-country-code"]) { const c = one(req.headers[h]).toUpperCase(); if (/^[A-Z]{2}$/.test(c) && c !== "XX" && c !== "T1") return c; }
  for (const a of [one(req.headers["cf-connecting-ip"]), one(req.headers["true-client-ip"]), one(req.headers["x-real-ip"]), ...one(req.headers["x-forwarded-for"]).split(",").map((s) => s.trim()), req.ip]) { const c = lookupIpCountry(a); if (c) return c; }
  if (zoneOf(req) === "Africa/Lagos") return "NG";
  return /-([A-Z]{2})\b/.exec(one(req.headers["accept-language"]).toUpperCase())?.[1] ?? "";
}
/** The time zone the app or page sends with each call, or UTC. */
export function zoneOf(req: Pick<FastifyRequest, "headers">): string {
  const z = one(req.headers["x-tz"]);
  if (!/^[A-Za-z]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(z)) return "UTC";
  try { new Intl.DateTimeFormat("en", { timeZone: z }); return z; } catch { return "UTC"; }
}

export type PayCurrency = "NGN" | "USD";
/** NGN buyers can use bank transfer or crypto, USD buyers crypto. See payments.ts. */
export const payCurrency = (country: string): PayCurrency => (country === "NG" ? "NGN" : "USD");
export const price = (n: number, c: string) => (c === "NGN" ? "₦" + Math.round(n).toLocaleString("en-US") : "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0 }));

const EURO = "AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK BG AD MC SM XK ME";
const LOCAL: Record<string, string> = { ...Object.fromEntries(EURO.split(" ").map((c) => [c, "EUR"])), NG: "NGN", GH: "GHS", KE: "KES", UG: "UGX", TZ: "TZS", ZM: "ZMW", ZA: "ZAR", RW: "RWF", ET: "ETB", EG: "EGP", MA: "MAD", TN: "TND", DZ: "DZD",
  CM: "XAF", GA: "XAF", CG: "XAF", TD: "XAF", CI: "XOF", SN: "XOF", BJ: "XOF", TG: "XOF", ML: "XOF", BF: "XOF", NE: "XOF", MW: "MWK", MZ: "MZN", BW: "BWP", NA: "NAD", SL: "SLE", GM: "GMD", LR: "LRD", AO: "AOA", CD: "CDF", GB: "GBP", CH: "CHF", NO: "NOK", SE: "SEK", DK: "DKK", PL: "PLN", CZ: "CZK", HU: "HUF", RO: "RON", TR: "TRY", UA: "UAH", RS: "RSD",
  CA: "CAD", MX: "MXN", BR: "BRL", AR: "ARS", CL: "CLP", CO: "COP", PE: "PEN", UY: "UYU", JM: "JMD", TT: "TTD", AU: "AUD", NZ: "NZD", JP: "JPY", KR: "KRW", CN: "CNY", HK: "HKD", TW: "TWD", SG: "SGD", MY: "MYR", TH: "THB", VN: "VND", ID: "IDR", PH: "PHP", IN: "INR", PK: "PKR", BD: "BDT", LK: "LKR", NP: "NPR", AE: "AED", SA: "SAR", QA: "QAR", KW: "KWD", BH: "BHD", OM: "OMR", IL: "ILS", JO: "JOD", KZ: "KZT", GE: "GEL" };
/** The sign a person sees next to their own stakes. */
export function sign(country: string): string {
  const s = new Intl.NumberFormat("en", { style: "currency", currency: LOCAL[country] ?? "USD", currencyDisplay: "narrowSymbol" }).formatToParts(1).find((p) => p.type === "currency")?.value ?? "$";
  return /^[A-Z]{2,}$/i.test(s) ? s + " " : s;
}
/** Which bookmaker is listed first. Both are always there. */
const SPORTY = new Set(["NG", "GH", "KE", "TZ", "ZM", "ZA", "CM", "MZ"]);
/** The SportyBet site a person uses, for opening a match already searched. Empty where that site has no such page. */
export const sportyHome = (country: string): string => (["CM", "MZ", "UG"].includes(country) ? "" : `https://www.sportybet.com/${SPORTY.has(country) ? country.toLowerCase() : "ng"}`);
export const bookmakers = <T>(country: string, l: { sportybet: T; stake: T }) => (SPORTY.has(country) ? { sportybet: l.sportybet, stake: l.stake } : { stake: l.stake, sportybet: l.sportybet });
