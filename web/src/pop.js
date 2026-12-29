const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Bursts `el` into small drops. Used only as an answer to a tap. */
export function burst(el, color = "#86e3b1") {
  if (calm() || !el) return;
  const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, reach = Math.max(r.width, 60) * .5;
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * 6.283 + Math.random() * .4, s = 7 + Math.random() * 13, d = document.createElement("i");
    d.className = "dropl"; d.style.cssText = `width:${s}px;height:${s}px;left:${x - s / 2}px;top:${y - s / 2}px;background:radial-gradient(circle at 32% 28%,#fff 0 12%,${color} 60%)`;
    document.body.append(d);
    const go = reach * (.9 + Math.random() * .9);
    d.animate([{ transform: `translate(${Math.cos(a) * reach * .7}px,${Math.sin(a) * reach * .7}px)`, opacity: 1 }, { transform: `translate(${Math.cos(a) * go}px,${Math.sin(a) * go + 26}px) scale(.1)`, opacity: 0 }], { duration: 480 + Math.random() * 260, easing: "cubic-bezier(.1,.7,.3,1)" }).onfinish = () => d.remove();
  }
}
/** Floats the bubbles in `box`: they drift, bump into each other and move away from a finger. */
export function float(box) {
  const list = [...box.querySelectorAll(".bubble")].map((el) => ({ el, r: el.offsetWidth / 2, vx: 0, vy: 0, t: Math.random() * 6 }));
  if (!list.length) return;
  let w = box.clientWidth, h = box.clientHeight, on = true, touch = null;
  // Biggest in the middle, the rest around it, so it looks right from the first frame.
  list.sort((a, b) => b.r - a.r).forEach((b, i) => { const a = i * 2.4, d = i ? 40 + i * 24 : 0; b.x = w / 2 + Math.cos(a) * d; b.y = h / 2 + Math.sin(a) * d * .9; });
  box.classList.add("live");
  const step = (time) => {
    for (const b of list) {
      if (b.off) continue;
      b.vx += (w / 2 - b.x) * .00025 + Math.sin(time / 1900 + b.t) * .012; b.vy += (h / 2 - b.y) * .00045 + Math.cos(time / 1500 + b.t * 2) * .014;
      if (touch) { const dx = b.x - touch.x, dy = b.y - touch.y, d = Math.hypot(dx, dy) || 1; if (d < b.r + 46) { b.vx += (dx / d) * .22; b.vy += (dy / d) * .22; } }
      b.vx *= .97; b.vy *= .97; b.x += b.vx; b.y += b.vy;
    }
    for (let k = 0; k < 3; k++) for (let i = 0; i < list.length; i++) {
      const a = list[i]; if (a.off) continue;
      for (let j = i + 1; j < list.length; j++) { const b = list[j]; if (b.off) continue; const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, over = a.r + b.r + 5 - d; if (over > 0) { const m = a.r * a.r / (a.r * a.r + b.r * b.r), ux = dx / d, uy = dy / d; a.x -= ux * over * (1 - m); a.y -= uy * over * (1 - m); b.x += ux * over * m; b.y += uy * over * m; const p = (a.vx - b.vx) * ux + (a.vy - b.vy) * uy; if (p > 0) { a.vx -= p * ux * (1 - m); a.vy -= p * uy * (1 - m); b.vx += p * ux * m; b.vy += p * uy * m; } } }
      if (a.x < a.r) { a.x = a.r; a.vx = Math.abs(a.vx) * .5; } if (a.x > w - a.r) { a.x = w - a.r; a.vx = -Math.abs(a.vx) * .5; } if (a.y < a.r) { a.y = a.r; a.vy = Math.abs(a.vy) * .5; } if (a.y > h - a.r) { a.y = h - a.r; a.vy = -Math.abs(a.vy) * .5; }
    }
    for (const b of list) b.el.style.transform = `translate3d(${(b.x - b.r).toFixed(1)}px,${(b.y - b.r).toFixed(1)}px,0)`;
  };
  for (let i = 0; i < 160; i++) step(i * 16);
  if (!calm()) { const loop = (t) => { if (on && !document.hidden) step(t); requestAnimationFrame(loop); }; requestAnimationFrame(loop); new IntersectionObserver(([e]) => { on = e.isIntersecting; }).observe(box); }
  new ResizeObserver(() => { w = box.clientWidth; h = box.clientHeight; for (const b of list) b.r = b.el.offsetWidth / 2; }).observe(box);
  box.addEventListener("pointermove", (e) => { const r = box.getBoundingClientRect(); touch = { x: e.clientX - r.left, y: e.clientY - r.top }; }, { passive: true });
  for (const e of ["pointerleave", "pointerup", "pointercancel"]) box.addEventListener(e, () => { touch = null; }, { passive: true });
  const shut = (peek, b) => { peek.remove(); b.off = false; b.el.classList.remove("gone"); b.x = w / 2; b.y = h - b.r; b.el.focus({ preventScroll: true }); };
  let open = null;
  for (const b of list) b.el.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault(); if (open) open();
    const d = b.el.dataset, peek = document.createElement("div"), make = (tag, text, cls) => { const x = document.createElement(tag); x.textContent = text; if (cls) x.className = cls; return x; };
    burst(b.el, d.c); b.off = true; b.el.classList.add("gone");
    peek.className = "peek"; peek.setAttribute("role", "dialog"); peek.setAttribute("aria-label", d.t);
    const row = make("div", "", "row between"), words = make("div", "", "grow"), acts = make("div", "", "row");
    words.append(make("p", `${d.l}, ${new Date(d.k).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`, "small"), make("h3", d.w), make("p", d.t, "small")); row.append(words);
    if (d.p) { const cb = make("span", "", "cb"); cb.style.cssText = `--p:${d.p};--d:74px`; cb.append(make("b", Math.round(d.p * 100) + "%")); row.append(cb); }
    const go = make("a", "Open game", "btn mini"), no = make("button", "Close", "btn line mini"); go.href = b.el.href; acts.append(go, no); peek.append(row, acts); box.append(peek);
    open = () => { open = null; shut(peek, b); }; no.onclick = open; peek.onkeydown = (k) => { if (k.key === "Escape") open?.(); }; go.focus({ preventScroll: true });
  });
}
