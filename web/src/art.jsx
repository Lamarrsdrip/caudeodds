import { useState } from "react";

const initials = (name) => { const w = name.replace(/\b(FC|CF|AC|AS|SC|SV|1\.)\b/g, "").trim().split(/\s+/); return (w.length > 1 ? w[0][0] + w[1][0] : name.slice(0, 2)).toUpperCase(); };
/** The club's logo from the feed, or a plain disc with its initials. */
export function Crest({ src, name = "", size = 24 }) {
  const [bad, setBad] = useState(false);
  if (src && !bad) return <img className="crest" src={src} alt="" width={size} height={size} loading="lazy" onError={() => setBad(true)} />;
  return <svg className="crest" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="19.5" fill="#fff" stroke="#d3e5dc" /><text x="20" y="25.5" textAnchor="middle" fontSize="15" fontWeight="700" fill="#0a3b2e">{initials(name)}</text></svg>;
}
/** Fills up to our chance. The tangerine line is the chance the odds need. */
export const Chance = ({ p, price, size = 64 }) => <span className="cb" style={{ "--p": p, "--d": size + "px", "--need": price ? Math.min(.97, 1 / price) : 0 }}><b>{Math.round(p * 100)}%</b>{price ? <i /> : null}</span>;
export const Duo = ({ p }) => <span className="duo"><Crest src={p.logo_h} name={p.home} size={28} /><Crest src={p.logo_a} name={p.away} size={28} /></span>;
export function ScoreMap({ grid, home, away }) {
  const flat = grid.flat(), max = Math.max(...flat), top = flat.indexOf(max);
  return <figure className="smap" role="img" aria-label={`Score map. Likeliest score: ${home} ${Math.floor(top / 6)}, ${away} ${top % 6}`}><div className="cells">{grid.map((r, i) => r.map((v, j) => { const s = v / max; return <i key={i + "-" + j} className={(i === j ? "d" : "") + (s > .45 ? " dk" : "") + (i * 6 + j === top ? " best" : "")} style={{ "--s": s.toFixed(2) }}>{s >= .3 ? `${i}–${j}` : ""}</i>; }))}</div><figcaption>Darker means likelier. {home} goals go down, {away} goals go across.</figcaption></figure>;
}
export const Stage = ({ title, sub, side, children }) => <header className="astage"><div className="inner"><div className="row between end"><div><h1>{title}</h1>{sub && <p style={{ marginTop: 4 }}>{sub}</p>}</div>{side}</div>{children}</div></header>;
