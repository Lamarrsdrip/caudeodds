import "./style.css";
import "./feel.js";
import { float } from "./pop.js";
const $ = (s, el = document) => [...el.querySelectorAll(s)];
// Kick-off times in the reader's own clock.
for (const t of $("time[data-t=hour]")) t.textContent = new Date(t.dateTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
fetch("/api/me").then((r) => r.json()).then(({ user }) => {
  if (!user) return;
  for (const a of $("[data-cta]")) { a.href = "/app"; a.textContent = "Open app"; }
  for (const a of $("[data-guest]")) a.remove();
}).catch(() => {});
for (const table of $("table[data-sort]")) $("th", table).forEach((th, i) => {
  const b = document.createElement("button");
  b.textContent = th.textContent; b.type = "button"; th.replaceChildren(b);
  b.onclick = () => {
    const up = th.getAttribute("aria-sort") === "descending", v = (r) => { const x = r.cells[i].textContent.trim(); return i ? Number(x.replace(/[%,]/g, "")) || -1 : x; };
    for (const o of $("th", table)) o.removeAttribute("aria-sort");
    th.setAttribute("aria-sort", up ? "ascending" : "descending");
    const rows = [...table.tBodies[0].rows].sort((a, c) => (v(a) > v(c) ? 1 : v(a) < v(c) ? -1 : 0) * (up ? 1 : -1));
    table.tBodies[0].append(...rows);
  };
});
const num = (i) => Number(String(i.value).replace(",", ".")), pct = (p) => (p * 100).toFixed(p < 0.1 ? 1 : 0) + "%";
const show = (out, lines) => out.replaceChildren(...lines.map(([big, small]) => { const d = document.createElement("div"), b = document.createElement("b"), s = document.createElement("span"); b.textContent = big; s.textContent = small; d.append(b, s); return d; }));
for (const f of $("[data-tool]")) {
  const out = f.querySelector("output"), run = () => {
    if (f.dataset.tool === "odds") {
      const all = $("input", f), used = all.map((x, i) => [x, ["Home or over", "Draw", "Away or under"][i]]).filter(([x]) => x.value.trim()), o = used.map(([x]) => num(x));
      if (o.length < 2 || o.some((x) => !(x > 1))) return show(out, [["–", "Type at least two odds above 1.00"]]);
      const sum = o.reduce((a, x) => a + 1 / x, 0), cut = sum - 1;
      return show(out, [[(cut * 100).toFixed(1) + "%", cut < 0 ? "Below zero. Check the odds, this is very rare" : "Bookmaker's cut"], ...o.map((x, i) => [pct(1 / x / sum), `${used[i][1]}, fair odds ${(x * sum).toFixed(2)}`])]);
    }
    const o = $("[data-legs] input", f).filter((x) => x.value.trim()).map(num), stake = num(f.querySelector("[data-stake]")) || 0;
    if (!o.length || o.some((x) => !(x > 1))) return show(out, [["–", "Every leg needs odds above 1.00"]]);
    const total = o.reduce((a, x) => a * x, 1), p = o.reduce((a, x) => a * Math.min(0.99, 1 / x / 1.05), 1);
    return show(out, [[total.toFixed(2), "Total odds"], [pct(p), "Real chance all legs land"], [Math.round(stake * total).toLocaleString(), "Pays if it lands"], ["−" + pct(1 - p * total), "Average loss on this slip"]]);
  };
  f.addEventListener("input", run); f.addEventListener("submit", (e) => e.preventDefault());
  f.querySelector("[data-add]")?.addEventListener("click", (e) => {
    const legs = f.querySelector("[data-legs]"), n = legs.children.length + 1;
    if (n > 20) return;
    const l = legs.lastElementChild.cloneNode(true); l.firstChild.textContent = `Leg ${n} odds`; l.querySelector("input").value = "1.50"; legs.append(l);
    if (n === 20) e.target.disabled = true;
    run(); l.querySelector("input").select();
  });
  run();
}
for (const b of $("[data-unsub]")) b.onclick = async () => {
  const note = document.querySelector("[data-unsub-note]"), r = await fetch("/api/unsubscribe?" + b.dataset.unsub, { method: "POST" }).catch(() => null);
  note.hidden = false; note.textContent = r?.ok ? "Done. You will not get them again." : "That link did not work. You can also turn emails off under Me in the app.";
  if (r?.ok) b.remove();
};
for (const b of $(".bubs")) (document.fonts?.ready ?? Promise.resolve()).then(() => float(b));
// The hundred bubbles blow up once, when you reach them.
for (const h of $(".hundred")) { h.classList.add("wait"); new IntersectionObserver(([e], o) => { if (e.isIntersecting) { h.classList.replace("wait", "go"); o.disconnect(); } }, { threshold: .25 }).observe(h); }
// Prices are printed in dollars and switched to the visitor's own currency here, so pages can still be cached for everyone.
if ($("[data-price]").length) fetch("/api/config", { headers: { "x-tz": Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" } }).then((r) => r.json()).then((c) => { if (c.plans?.[0]?.price) for (const x of $("[data-price]")) x.textContent = c.plans[0].price; }, () => undefined);
