import { useState } from "react";

const KITS = [["#c8102e", "#f7e9ea"], ["#0b4ea2", "#dbe7fb"], ["#6cabdd", "#1c2c5b"], ["#f2b514", "#231f20"], ["#0a7d43", "#f2d64b"], ["#7a263a", "#8fd0ee"], ["#d7343a", "#171313"], ["#5a2d81", "#e0d5ec"], ["#f0803c", "#0f4c8a"], ["#1a2f66", "#f4f4f4"], ["#147f86", "#f3e9d7"], ["#8c2f39", "#f0c33c"]];
const SHIELD = "M20 1 38 6v17c0 10-8 16-18 20C10 39 2 33 2 23V6z";
/** Club logo when the feed has one, else a shield cut by our slash. Same drawing as server/src/site/kit.ts. */
export function Crest({ src, name = "", size = 24 }) {
  const [bad, setBad] = useState(false);
  if (src && !bad) return <img className="crest" src={src} alt="" width={size} height={size} style={{ width: size, height: size }} loading="lazy" onError={() => setBad(true)} />;
  let h = 7;
  for (const c of name) h = (h * 31 + c.codePointAt(0)) >>> 0;
  const [a, b] = KITS[h % KITS.length], id = "k" + h.toString(36), words = name.replace(/\b(FC|CF|AC|AS|SC|SV|1\.)\b/g, "").trim().split(/\s+/), init = (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase();
  return <svg className="crest" width={size} height={size} viewBox="0 0 40 44" aria-hidden="true"><clipPath id={id}><path d={SHIELD} /></clipPath><g clipPath={`url(#${id})`}><path d="M0 0h40v44H0z" fill={a} /><path d="M27 0h13v44H9z" fill={b} /></g><path d={SHIELD} fill="none" stroke="#0c1a33" strokeOpacity=".22" strokeWidth="1.6" /><text x="20" y="27" textAnchor="middle" fontSize="14.5" fontWeight="700" fill="#fff" stroke="#0c1a33" strokeWidth="3" paintOrder="stroke" strokeLinejoin="round">{init}</text></svg>;
}
export const Duo = ({ p }) => <span className="duo"><Crest src={p.logo_h} name={p.home} size={31} /><Crest src={p.logo_a} name={p.away} size={31} /></span>;
export function ScoreMap({ grid, home, away }) {
  const flat = grid.flat(), max = Math.max(...flat), top = flat.indexOf(max);
  return <figure className="smap" role="img" aria-label={`Score map. Likeliest score: ${home} ${Math.floor(top / 6)}, ${away} ${top % 6}`}><div className="cells">{grid.map((r, i) => r.map((v, j) => <i key={i + "-" + j} className={(i > j ? "h" : i === j ? "d" : "a") + (i * 6 + j === top ? " top" : "")} style={{ "--s": Math.sqrt(v / max).toFixed(2), "--n": i + j }}>{v >= max * .55 ? `${i}–${j}` : ""}</i>))}</div><figcaption><span><b className="h" />{home}</span><span><b className="d" />Draw</span><span><b className="a" />{away}</span></figcaption></figure>;
}
export const Pitch = () => <svg className="pitch" viewBox="0 0 1200 520" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><g fill="none" stroke="currentColor" strokeWidth="2"><path d="M-160 520 250 96h700l410 424M600 96v424M59 293h1082" /><ellipse cx="600" cy="262" rx="150" ry="58" /><path d="M395 96 366 142h468l-29-46M480 96l-11 20h262l-11-20M523 142q77 32 154 0" /><path d="M130 520 268 402h664l138 118" /></g></svg>;
export const Stage = ({ title, sub, children }) => <header className="astage"><Pitch /><div className="inner"><div><h1>{title}</h1>{sub && <p style={{ marginTop: 7 }}>{sub}</p>}</div>{children}</div></header>;
export const DEMO = [[67, 60, 27, 8, 2, 0], [121, 109, 49, 15, 3, 1], [109, 98, 44, 13, 3, 1], [65, 59, 26, 8, 2, 0], [29, 26, 12, 4, 1, 0], [11, 10, 4, 1, 0, 0]];
