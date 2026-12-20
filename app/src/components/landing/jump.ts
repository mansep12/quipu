import { clamp, ease, mix } from "./math";

/**
 * Down or up one view at a time: arrow keys, page keys, space, or the round button.
 * A view is a part of the page, a step of the cord, or a place marked with data-stop.
 */
export function runJumps(root: HTMLElement, still: boolean, signal: AbortSignal): void {
  const on = { signal, passive: true };
  const parts = [...root.querySelectorAll<HTMLElement>("main > section")];
  const next = root.querySelector<HTMLButtonElement>(".next")!;
  let glide = 0;
  let goal: number | null = null;

  function stops() {
    const vh = innerHeight;
    const narrow = innerWidth < 760;
    const list = parts.map((el) => el.getBoundingClientRect().top + scrollY);
    // each step of the cord: its text in the middle of the screen, or at the bottom on a narrow one
    for (const s of root.querySelectorAll("[data-step]")) {
      const r = s.getBoundingClientRect();
      list.push(r.top + scrollY + (narrow ? r.height - vh : (r.height - vh) / 2));
    }
    // a part with a second view of its own
    for (const s of root.querySelectorAll("[data-stop]")) list.push(s.getBoundingClientRect().top + scrollY - vh * 0.12);
    list.push(document.documentElement.scrollHeight - vh);
    list.sort((a, b) => a - b);
    return list.filter((y, i) => i === list.length - 1 || list[i + 1]! - y > vh * 0.3);
  }
  function go(dir: 1 | -1) {
    const vh = innerHeight;
    const from = goal ?? scrollY;
    const list = stops();
    let to = dir > 0 ? list.find((y) => y > from + 4) : list.findLast((y) => y < from - 4);
    if (to === undefined) return;
    // a part longer than the screen is read in more than one go
    if (Math.abs(to - from) > vh * 1.5) to = from + dir * vh * 0.85;
    const target = to;
    cancelAnimationFrame(glide);
    if (still) return scrollTo(0, target);
    goal = target;
    const y0 = scrollY;
    const t0 = performance.now();
    const ms = clamp(Math.abs(target - y0) * 0.9, 500, 1100);
    const tick = (now: number) => {
      const t = clamp((now - t0) / ms);
      scrollTo(0, mix(y0, target, ease(t)));
      if (t < 1) glide = requestAnimationFrame(tick);
      else goal = null;
    };
    glide = requestAnimationFrame(tick);
  }
  const letGo = () => {
    cancelAnimationFrame(glide);
    goal = null;
  };
  addEventListener("wheel", letGo, on);
  addEventListener("touchstart", letGo, on);
  signal.addEventListener("abort", letGo);
  addEventListener(
    "keydown",
    (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const space = ev.key === " " && !(ev.target as Element).closest("a, button, input, textarea, select");
      const dir = ev.key === "ArrowDown" || ev.key === "PageDown" || (space && !ev.shiftKey) ? 1 : ev.key === "ArrowUp" || ev.key === "PageUp" || (space && ev.shiftKey) ? -1 : 0;
      if (!dir) return;
      ev.preventDefault();
      go(dir);
    },
    { signal },
  );
  next.addEventListener("click", () => go(1), on);

  // the button takes the colour that shows on the part behind it, and leaves at the end
  function tone() {
    const y = next.getBoundingClientRect().top + 20;
    const under = parts.find((el) => {
      const r = el.getBoundingClientRect();
      return r.top <= y && r.bottom > y;
    });
    next.dataset.on = under?.matches(".ciruela, .oscuro") ? "dark" : "light";
    next.hidden = scrollY > document.documentElement.scrollHeight - innerHeight - 8;
  }
  addEventListener("scroll", tone, on);
  addEventListener("resize", tone, on);
  tone();
}
