// Small things that make a web page feel like an app: no pinch zoom, and the
// next page starts loading the moment a finger touches the link.
for (const e of ["gesturestart", "gesturechange"]) document.addEventListener(e, (x) => x.preventDefault(), { passive: false });
document.addEventListener("touchmove", (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
const seen = new Set();
export function warm(e) {
  const a = e.target.closest?.("a[href]");
  if (!a || a.origin !== location.origin || a.pathname === location.pathname || seen.has(a.pathname) || /^\/(api|app|admin|test\.csv)/.test(a.pathname)) return;
  seen.add(a.pathname);
  const l = document.createElement("link"); l.rel = "prefetch"; l.href = a.href; document.head.append(l);
}
for (const e of ["touchstart", "mouseover"]) document.addEventListener(e, warm, { passive: true });
