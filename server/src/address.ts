import { createHash } from "node:crypto";
import { keccak_256 } from "@noble/hashes/sha3.js";

// Wallet addresses carry a check inside them. One wrong letter fails it, and money sent to a
// wrong address never comes back, so Settings refuses anything that does not pass.
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz", sha = (b: Buffer) => createHash("sha256").update(b).digest();
function tron(a: string): boolean {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a)) return false;
  let n = 0n; for (const c of a) n = n * 58n + BigInt(B58.indexOf(c));
  const hex = n.toString(16).padStart(50, "0"), b = Buffer.from(hex, "hex");
  return hex.length === 50 && b[0] === 0x41 && sha(sha(b.subarray(0, 21))).subarray(0, 4).equals(b.subarray(21));
}
function ethereum(a: string): boolean {
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return false;
  const x = a.slice(2), low = x.toLowerCase();
  if (x === low || x === x.toUpperCase()) return true; // written without the check, nothing to compare
  const h = Buffer.from(keccak_256(Buffer.from(low))).toString("hex");
  return [...low].every((c, i) => x[i] === (parseInt(h[i]!, 16) > 7 ? c.toUpperCase() : c));
}
export const goodAddress = (network: string, a: string) => (network === "TRC20" ? tron(a) : ethereum(a));
