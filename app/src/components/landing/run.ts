import { Dither } from "./dither";
import { runJumps } from "./jump";
import { clamp, ease, easeOut, mix, rgb } from "./math";
import detail from "./photos/detail.jpg";
import fan from "./photos/fan.jpg";
import quipu from "./photos/quipu.jpg";
import { droop, KNOT_LEAD, knotPath, pathLength, Rope, span } from "./rope";

const PHOTOS: Record<string, string> = { quipu: quipu.src, detail: detail.src, fan: fan.src };
const PAPEL = "#FAF5F7";
const OCRE = "#DDA23F";
const CIRUELA = "#7A2B56";

interface Scene {
  ropes: Rope[];
  frame(now: number, dt: number, push: number): void;
}

/**
 * A quipu across the hero. The main cord is tied at both sides. The others hang from it, sway and give way
 * to the pointer.
 */
function heroScene(root: HTMLElement, still: boolean): Scene {
  const canvas = root.querySelector<HTMLCanvasElement>("[data-rope='hero']")!;
  const title = root.querySelector("h1")!;
  const bar = root.querySelector<HTMLElement>(".top")!;
  const main = new Rope(canvas, still);
  main.bothEnds = true;
  // each hanging cord: where it is tied along the main one, how far it hangs (share of the height), its knots, its colour
  const PENDANTS: [at: number, length: number, knots: number[], color?: string][] = [
    [0.06, 0.2, [0.7]],
    [0.13, 0.34, [0.45, 0.62]],
    [0.21, 0.16, []],
    [0.3, 0.28, [0.8]],
    [0.39, 0.42, [0.3, 0.42, 0.75]],
    [0.47, 0.22, [0.6]],
    [0.56, 0.5, [0.5, 0.86], "#EFC4D8"],
    [0.64, 0.3, [0.72]],
    [0.71, 0.58, [0.35, 0.47, 0.6], OCRE],
    [0.79, 0.26, []],
    [0.86, 0.46, [0.66], "#EFC4D8"],
    [0.94, 0.36, [0.5, 0.62]],
  ];
  const hang = PENDANTS.map(([, , , color], k) => {
    const r = new Rope(canvas, still, 0.6);
    r.fray = true;
    r.time = k * 1.7;
    if (color) r.color = color;
    return r;
  });
  let born = 0;
  function frame(now: number, dt: number, push: number) {
    if (!born) born = now;
    const t = (now - born) / 1000;
    const { w, h } = main;
    const narrow = w < 760;
    const box = canvas.getBoundingClientRect();
    const head = title.getBoundingClientRect();
    // on a short window the cord goes between the menu and the headline, with less slack
    const lowest = head.top - box.top - main.width;
    const sag = Math.min(h * 0.06, (lowest - bar.offsetHeight * 0.75) * 0.55);
    const y = Math.min(h * 0.17, lowest - sag);
    const P = span(-40, w + 40, y, sag * (still ? 1 : easeOut(t / 1.2)), -sag / 2);
    main.clear();
    main.settle(P, pathLength(P), dt, push);
    hang.forEach((r, k) => {
      if (narrow && k % 2) return;
      const [at, len, knots] = PENDANTS[k]!;
      const i = Math.round(at * (main.n - 1));
      const x = main.X[i]!;
      const y = main.Y[i]!;
      // nothing hangs over the headline
      const over = x > head.left - box.left - 30 && x < head.right - box.left + 30;
      const room = over ? (head.top - box.top - y - 40) * mix(0.45, 1, len / 0.42) : Infinity;
      const L = Math.min(len * h, room) * (still ? 1 : easeOut((t - 0.3 - k * 0.07) / 1.5));
      if (L < 24) return;
      r.hangFrom(x);
      r.knots = knots.map((f) => f * len * h);
      r.settle([[x, y - main.width * 0.5, 0], [x, y + 3000, 0]], L, dt, push);
    });
  }
  return { ropes: [main, ...hang], frame };
}

/**
 * The problem, as three knots in a row: who pays, the contractor, the workers. The cord of the payment reaches the
 * contractor. The cord of the wages leaves it and is cut before it arrives.
 */
function chainScene(root: HTMLElement, still: boolean): Scene {
  const canvas = root.querySelector<HTMLCanvasElement>("[data-rope='chain']")!;
  const paid = new Rope(canvas, still, 0.8);
  const cut = new Rope(canvas, still, 0.8);
  const stub = new Rope(canvas, still, 0.8);
  paid.bothEnds = true;
  paid.tight = 0.5;
  cut.fray = stub.fray = true;
  stub.time = 4;
  for (const r of [paid, cut, stub]) {
    r.color = CIRUELA;
    r.hatch = "rgb(250 245 247 / 0.3)";
  }
  function frame(_now: number, dt: number, push: number) {
    const w = paid.w;
    // the page's own unit, so the cords keep their place when the page grows on a large screen
    const u = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    const y = 58 * u;
    // the three knots sit over the three columns of text
    const [x1, x2, x3] = [w / 6, w / 2, (w * 5) / 6];
    const gap = x3 - x2;
    // on a narrow screen the two cut ends would meet, so they shrink with the gap
    const lead = Math.min(34 * u, gap * 0.2);
    paid.clear();
    cut.settle(droop(x2, y, gap * 0.26, 1, Math.min(40 * u, gap * 0.2)), gap * 0.26 + 118 * u, dt, push);
    stub.knots = [lead];
    stub.settle(droop(x3 + lead, y, lead * 1.6, -1, Math.min(24 * u, gap * 0.12)), lead * 1.6 + 78 * u, dt, push);
    const P = span(x1 - lead, x2 + lead * 0.6, y, 9 * u);
    paid.knots = [lead, lead + (x2 - x1)];
    paid.settle(P, pathLength(P), dt, push * 0.3);
  }
  return { ropes: [paid, cut, stub], frame };
}

/**
 * One cord is tied as the steps pass. It hangs from a main cord, like the ones in the hero.
 * 1. it comes down  2. its end travels round and through: a loose knot  3. three pulls tighten it  4. it holds, and turns ochre
 */
function knotScene(root: HTMLElement, still: boolean): Scene {
  const canvas = root.querySelector<HTMLCanvasElement>("[data-rope='knot']")!;
  const beam = new Rope(canvas, still);
  const rope = new Rope(canvas, still);
  beam.bothEnds = true;
  beam.tight = 0.7;
  rope.fray = true;
  const steps = [...root.querySelectorAll<HTMLElement>("[data-step]")];
  const texts = [...root.querySelectorAll<HTMLElement>(".step > div")];
  const from = rgb(PAPEL);
  const to = rgb(OCRE);
  let pulls = 0;
  function frame(_now: number, dt: number, push: number) {
    const vh = innerHeight;
    const narrow = rope.w < 760;
    // on a narrow screen the text sits at the bottom, so a step is done sooner after it comes in
    const e = steps.map((s) => {
      const y = s.firstElementChild!.getBoundingClientRect().top;
      return narrow ? clamp((vh - y) / (vh * 0.26)) : clamp((vh * 0.92 - y) / (vh * 0.5));
    }) as [number, number, number, number];
    // on a narrow screen the texts pass over the knot on their way out, so they fade before they reach it
    for (const el of texts) el.style.opacity = narrow ? String(clamp((el.getBoundingClientRect().bottom - vh * 0.5) / (vh * 0.12))) : "";
    const loose = narrow ? Math.min(rope.w * 0.085, rope.h * 0.07) : Math.min(rope.w * 0.07, rope.h * 0.085);
    const ax = rope.w * (narrow ? 0.3 : 0.56);
    const ky = rope.h * (narrow ? 0.3 : 0.47);
    const B = span(-40, rope.w + 40, rope.h * 0.075, rope.h * 0.02);
    beam.clear();
    beam.settle(B, pathLength(B), dt, push * 0.3);
    const top = beam.Y[clamp(Math.round(((ax + 40) / (rope.w + 80)) * (beam.n - 1)), 0, beam.n - 1)]! - rope.width * 0.5;
    // the length of cord is fixed: what the knot gives up when it tightens goes to the end that hangs
    const open = knotPath(ax, top, ky, loose, rope.h + 4000);
    const toKnot = pathLength(open, KNOT_LEAD);
    const whole = pathLength(open, open.length - 2) + rope.h * 0.14;
    const pull = (ease(e[2] * 3) + ease(e[2] * 3 - 1) + ease(e[2] * 3 - 2)) / 3;
    const feed = mix(mix(rope.h * 0.09, toKnot, ease(e[0])), whole, ease(e[1]));
    const done = Math.floor(e[2] * 3 + 0.5);
    if (done !== pulls && !still) rope.jolt(done > pulls ? 60 : 20);
    pulls = done;
    rope.tight = e[3];
    rope.color = `rgb(${from.map((v, i) => Math.round(mix(v, to[i]!, ease(e[3])))).join(" ")})`;
    rope.settle(knotPath(ax, top, ky, loose * (1 - 0.62 * pull), rope.h + 4000), feed, dt, push);
  }
  return { ropes: [beam, rope], frame };
}

/**
 * Why quipu: a main cord across the screen and one cord for each reason, with as many knots as its number.
 * On a narrow screen the reasons are stacked, so a single cord runs down beside them and carries all the knots.
 */
function reasonsScene(root: HTMLElement, still: boolean): Scene {
  const canvas = root.querySelector<HTMLCanvasElement>("[data-rope='reasons']")!;
  const list = root.querySelector<HTMLElement>(".why-cords")!;
  const main = new Rope(canvas, still);
  main.bothEnds = true;
  main.tight = 0.6;
  const hang = Array.from(list.children, (_, k) => {
    const r = new Rope(canvas, still, 0.6);
    r.fray = true;
    r.time = k * 1.7;
    return r;
  });
  for (const r of [main, ...hang]) {
    // one cord in ochre, as in the hero
    if (r === hang[2]) r.color = OCRE;
    else [r.color, r.hatch] = [CIRUELA, "rgb(250 245 247 / 0.3)"];
  }
  let born = 0;
  function frame(now: number, dt: number, push: number) {
    const box = canvas.getBoundingClientRect();
    const top = list.getBoundingClientRect().top - box.top;
    // the cords come down once the main one is well inside the screen
    if (!born && box.top + top < innerHeight * 0.8) born = now;
    const grown = (k: number) => (still ? 1 : born ? easeOut(((now - born) / 1000 - k * 0.12) / 1.4) : 0);
    const P = span(-40, main.w + 40, top, main.width * 0.9);
    main.clear();
    main.settle(P, pathLength(P), dt, push * 0.3);
    const drop = (r: Rope, x: number, bottom: number, knots: (y: number, full: number) => number[], share: number) => {
      const i = clamp(Math.round(((x + 40) / (main.w + 80)) * (main.n - 1)), 0, main.n - 1);
      const y = main.Y[i]!;
      const full = bottom - y;
      if (full * share < 24) return;
      r.hangFrom(main.X[i]!);
      r.knots = knots(y, full);
      r.settle([[main.X[i]!, y - main.width * 0.5, 0], [main.X[i]!, y + 9000, 0]], full * share, dt, push);
    };
    // the elements are read again on every frame: a change of language makes new ones
    const items = Array.from(list.children, (li) => [li.getBoundingClientRect(), li.firstElementChild!.getBoundingClientRect()] as const);
    const gap = hang[0]!.width * 3;
    if (items[1]![0].left - items[0]![0].left < 1) {
      const all = (y: number) => items.flatMap(([item], k) => Array.from({ length: k + 1 }, (_, j) => item.top - box.top - y + gap * (0.7 + j)));
      drop(hang[0]!, items[0]![0].left - box.left - hang[0]!.width * 2.2, items.at(-1)![0].bottom - box.top, all, grown(0));
    } else
      items.forEach(([item, room], k) => {
        const r = hang[k];
        const cluster = (_y: number, full: number) => Array.from({ length: k + 1 }, (_, j) => full * 0.6 + gap * (j - k / 2));
        if (r) drop(r, item.left - box.left + r.width, room.bottom - box.top - r.width * 1.2, cluster, grown(k));
      });
  }
  return { ropes: [main, ...hang], frame };
}

/**
 * A payment's stages, in the screens of the app: the main cord runs under the header and a cord hangs over each
 * stage's name. A stage still to come hangs short and pale, the one in course is ochre, and each knot is something
 * the network recorded. The list says all of that in its data attributes.
 */
function stagesScene(root: HTMLElement, still: boolean): Scene {
  const canvas = root.querySelector("canvas")!;
  const list = root.querySelector("ol")!;
  const main = new Rope(canvas, still, 0.8);
  main.bothEnds = true;
  main.tight = 0.7;
  const hang = Array.from(list.children, (_, k) => {
    const r = new Rope(canvas, still, 0.55);
    r.fray = true;
    r.time = k * 1.7;
    return r;
  });
  main.color = CIRUELA;
  main.hatch = "rgb(250 245 247 / 0.3)";
  const share = hang.map(() => 0);
  function frame(_now: number, dt: number, push: number) {
    const box = canvas.getBoundingClientRect();
    const P = span(-40, main.w + 40, main.width, main.width * 0.5);
    main.clear();
    main.settle(P, pathLength(P), dt, push * 0.2);
    Array.from(list.children, (li, k) => {
      const r = hang[k];
      if (!r || !(li instanceof HTMLElement)) return;
      const item = li.getBoundingClientRect();
      const state = li.dataset.state;
      const x = item.left + item.width / 2 - box.left;
      const i = clamp(Math.round(((x + 40) / (main.w + 80)) * (main.n - 1)), 0, main.n - 1);
      const y = main.Y[i]!;
      const full = item.top + parseFloat(getComputedStyle(li).paddingTop) - box.top - y - r.width * 1.6;
      // a cord grows or shrinks to its new length when the stage changes
      const goal = state === "next" ? 0.45 : 1;
      share[k] = still ? goal : mix(share[k]!, goal, Math.min(1, dt * 2.5));
      [r.color, r.hatch] = state === "now" ? [OCRE, "rgb(40 23 31 / 0.2)"] : [state === "done" ? CIRUELA : "#C9A7B9", "rgb(250 245 247 / 0.3)"];
      const knots = Number(li.dataset.knots);
      const gap = r.width * 2.6;
      r.knots = Array.from({ length: knots }, (_, j) => full * 0.56 + gap * (j - (knots - 1) / 2));
      r.hangFrom(main.X[i]!);
      r.settle([[main.X[i]!, y - main.width * 0.5, 0], [main.X[i]!, y + 9000, 0]], full * share[k]!, dt, push);
    });
  }
  return { ropes: [main, ...hang], frame };
}

/** Draws the scenes and the photographs frame by frame, until the signal stops them. */
function play(root: HTMLElement, scenes: Scene[], dithers: Dither[], signal: AbortSignal) {
  const on = { signal, passive: true };
  let pointer: [number, number] | null = null;
  addEventListener("pointermove", (ev) => (pointer = ev.pointerType === "mouse" ? [ev.clientX, ev.clientY] : null), on);
  document.documentElement.addEventListener("pointerleave", () => (pointer = null), on);
  const sizes = new ResizeObserver(() => {
    for (const d of dithers) d.fit();
    for (const s of scenes) for (const r of s.ropes) r.fit();
  });
  for (const c of root.querySelectorAll("canvas")) sizes.observe(c);

  let frameId = 0;
  let last = 0;
  let lastY = scrollY;
  let push = 0;
  function loop(now: number) {
    const dt = Math.min(0.033, (now - last) / 1000 || 0.016);
    last = now;
    // scrolling shakes the cords a little
    push = mix(push, clamp((scrollY - lastY) * 14, -900, 900), 0.2);
    lastY = scrollY;
    for (const d of dithers) d.frame(now);
    for (const s of scenes) {
      const r = s.ropes[0]!.canvas.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) continue;
      for (const rope of s.ropes) rope.pointer = pointer && [pointer[0] - r.left, pointer[1] - r.top];
      s.frame(now, dt, push);
    }
    frameId = requestAnimationFrame(loop);
  }
  frameId = requestAnimationFrame(loop);
  signal.addEventListener("abort", () => {
    sizes.disconnect();
    cancelAnimationFrame(frameId);
  });
}

/** What the home page and "Why quipu" share: the page frame, the jumps and the cords. Returns how to stop it. */
function run(root: HTMLElement, still: boolean, scenes: Scene[], dithers: Dither[] = []): AbortController {
  const stop = new AbortController();
  document.documentElement.dataset.landing = "";
  stop.signal.addEventListener("abort", () => delete document.documentElement.dataset.landing);
  runJumps(root, still, stop.signal);
  play(root, scenes, dithers, stop.signal);
  return stop;
}

/** Starts everything that moves on the home page. Returns how to stop it. */
export function runLanding(root: HTMLElement): () => void {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const dithers: Dither[] = [];
  const stop = run(root, still, [heroScene(root, still), chainScene(root, still), knotScene(root, still)], dithers);

  // each photograph starts to show once it has loaded
  const loading = new Map<string, Promise<HTMLImageElement>>();
  for (const c of root.querySelectorAll<HTMLCanvasElement>("canvas[data-photo]")) {
    const src = PHOTOS[c.dataset.photo!]!;
    let img = loading.get(src);
    if (!img) {
      const el = new Image();
      el.src = src;
      img = el.decode().then(() => el);
      loading.set(src, img);
    }
    img.then(
      (el) => stop.signal.aborted || dithers.push(new Dither(c, el, still)),
      () => undefined,
    );
  }
  return () => stop.abort();
}

/** Starts what moves on "Why quipu". Returns how to stop it. */
export function runWhy(root: HTMLElement): () => void {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const stop = run(root, still, [reasonsScene(root, still)]);
  return () => stop.abort();
}

/** Starts the cords of a payment's stages. Returns how to stop them. */
export function runStages(root: HTMLElement): () => void {
  const stop = new AbortController();
  play(root, [stagesScene(root, matchMedia("(prefers-reduced-motion: reduce)").matches)], [], stop.signal);
  return () => stop.abort();
}
