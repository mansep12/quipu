import { clamp, mix } from "./math";

/** A point of a path: x, y, and z, which says whether that stretch passes over (> 0) or under. */
export type Point = [x: number, y: number, z: number];
type Vec = [number, number];

const TREFOIL = { from: Math.PI + 0.55, to: 3 * Math.PI - 0.55 };

function hermite(out: Point[], p0: Vec, t0: Vec, p1: Vec, t1: Vec, z: number, n = 18) {
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const a = 2 * t * t * t - 3 * t * t + 1;
    const b = t * t * t - 2 * t * t + t;
    const c = -2 * t * t * t + 3 * t * t;
    const d = t * t * t - t * t;
    out.push([a * p0[0] + b * t0[0] + c * p1[0] + d * t1[0], a * p0[1] + b * t0[1] + c * p1[1] + d * t1[1], z]);
  }
}

/** Points of the path before the knot itself starts: the top, the entry and the curve into the knot. */
export const KNOT_LEAD = 19;

/**
 * An overhand knot of size S on a cord that hangs along x = ax: a trefoil with one lobe opened, whose two ends run
 * up and down. With S = 0 it is a straight line.
 */
export function knotPath(ax: number, top: number, ky: number, S: number, bottom: number): Point[] {
  const kx = ax + 3.2 * S;
  const m = 2.3 * S;
  const P: Point[] = [[ax, top, 1]];
  const at = (t: number): Point => [kx + S * (Math.cos(t) - 2 * Math.cos(2 * t)), ky - S * (Math.sin(t) + 2 * Math.sin(2 * t)), -Math.sin(3 * t)];
  const dir = (t: number): Vec => {
    const x = -Math.sin(t) + 4 * Math.sin(2 * t);
    const y = -(Math.cos(t) + 4 * Math.cos(2 * t));
    const n = Math.hypot(x, y);
    return [(x / n) * m, (y / n) * m];
  };
  const a = at(TREFOIL.from);
  const b = at(TREFOIL.to);
  P.push([ax, ky - 3.3 * S, 1]);
  hermite(P, [ax, ky - 3.3 * S], [0, m], [a[0], a[1]], dir(TREFOIL.from), 1);
  for (let i = 1; i <= 160; i++) P.push(at(mix(TREFOIL.from, TREFOIL.to, i / 160)));
  hermite(P, [b[0], b[1]], dir(TREFOIL.to), [ax, ky + 3.3 * S], [0, m], -1);
  P.push([ax, bottom, -1]);
  return P;
}

/** A cord strung between two places at height y, with some slack. */
export function span(from: number, to: number, y: number, sag: number, tilt = 0): Point[] {
  const P: Point[] = [];
  for (let i = 0; i <= 40; i++) {
    const u = i / 40;
    P.push([mix(from, to, u), y + tilt * u + sag * 4 * u * (1 - u), 0]);
  }
  return P;
}

/** A cord that leaves (x, y) sideways for `run` px, to the right or to the left, and then falls. */
export function droop(x: number, y: number, run: number, dir: 1 | -1, R = 22): Point[] {
  const P: Point[] = [[x, y, 0]];
  const cx = x + dir * run;
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * (Math.PI / 2);
    P.push([cx + dir * R * Math.sin(a), y + R - R * Math.cos(a), 0]);
  }
  P.push([cx + dir * R, y + 3000, 0]);
  return P;
}

const segment = (P: Point[], i: number) => Math.hypot(P[i]![0] - P[i - 1]![0], P[i]![1] - P[i - 1]![1]);

export function pathLength(P: Point[], upto = P.length - 1) {
  let L = 0;
  for (let i = 1; i <= upto; i++) L += segment(P, i);
  return L;
}

/**
 * A path gives where the cord rests. Each point of the cord is held to its place on the path by a spring, and to its
 * neighbours by tension, so it lags, sways and gives way to the pointer.
 */
export class Rope {
  private g: CanvasRenderingContext2D;
  private ds = 6;
  private ox: number[] = [];
  private oy: number[] = [];
  private vx: number[] = [];
  private vy: number[] = [];
  private Z: number[] = [];
  private RX: number[] = [];
  private RY: number[] = [];
  /** Where each point is. */
  X: number[] = [];
  Y: number[] = [];
  n = 0;
  w = 0;
  h = 0;
  width = 0;
  time = 0;
  bothEnds = false;
  fray = false;
  /** Lengths along the cord, in px, where it thickens into a knot. */
  knots: number[] = [];
  color = "#FAF5F7";
  /** Colour of the strokes that show its twist. */
  hatch = "rgb(40 23 31 / 0.2)";
  tight = 0;
  pointer: Vec | null = null;
  /** x of the place it hangs from, to notice when that moves. */
  anchor: number | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private still: boolean,
    private scale = 1,
  ) {
    this.g = canvas.getContext("2d")!;
    this.fit();
  }

  fit() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.width = clamp(innerWidth * 0.0105 + 3, 9, 17) * this.scale;
  }

  /** Lays the cord on the first `feed` px of path P, moved by its own sway. */
  private place(P: Point[], feed: number) {
    const n = Math.max(2, Math.floor(feed / this.ds) + 2);
    while (this.ox.length < n) {
      this.ox.push(0);
      this.oy.push(0);
      this.vx.push(0);
      this.vy.push(0);
    }
    let j = 1;
    let done = 0;
    let seg = segment(P, 1);
    for (let i = 0; i < n; i++) {
      const s = Math.min(i * this.ds, feed);
      while (j < P.length - 1 && done + seg < s) {
        done += seg;
        j++;
        seg = segment(P, j);
      }
      const t = seg ? clamp((s - done) / seg) : 0;
      const a = P[j - 1]!;
      const b = P[j]!;
      this.RX[i] = mix(a[0], b[0], t);
      this.RY[i] = mix(a[1], b[1], t);
      this.X[i] = this.RX[i]! + this.ox[i]!;
      this.Y[i] = this.RY[i]! + this.oy[i]!;
      this.Z[i] = b[2];
    }
    this.n = n;
  }

  private step(dt: number, push: number) {
    this.time += dt;
    const { n, ox, oy, vx, vy, X, Y, RX, RY } = this;
    const end = this.bothEnds ? n - 1 : n;
    const hold = mix(30, 150, this.tight);
    const wind = mix(1, 0.15, this.tight);
    if (this.bothEnds) ox[n - 1] = oy[n - 1] = 0;
    for (let i = 1; i < end; i++) {
      const f = this.bothEnds ? Math.sin((Math.PI * i) / (n - 1)) : i / (n - 1);
      const k = hold * (1 - 0.72 * f);
      const next = i === n - 1 ? i : i + 1;
      let ax = -k * ox[i]! - 1.7 * vx[i]! + 1500 * (ox[i - 1]! + ox[next]! - 2 * ox[i]!);
      let ay = -k * oy[i]! - 1.7 * vy[i]! + 1500 * (oy[i - 1]! + oy[next]! - 2 * oy[i]!);
      ax += wind * f * (26 * Math.sin(this.time * 0.7 + i * 0.035) + 14 * Math.sin(this.time * 1.9 + i * 0.011)) + push * f * Math.sin(i * 0.19 + this.time);
      if (this.pointer) {
        // The pointer pushes the cord sideways only, to the side its resting place is on,
        // so it bends away in one piece instead of bunching up.
        const d = Math.hypot(X[i]! - this.pointer[0], Y[i]! - this.pointer[1]);
        const R = 130;
        if (d < R) {
          let nx = RY[next]! - RY[i - 1]!;
          let ny = RX[i - 1]! - RX[next]!;
          const l = Math.hypot(nx, ny) || 1;
          nx /= l;
          ny /= l;
          const side = (RX[i]! - this.pointer[0]) * nx + (RY[i]! - this.pointer[1]) * ny < 0 ? -1 : 1;
          const p = (1 - d / R) ** 2 * 3600 * side;
          ax += nx * p;
          ay += ny * p;
        }
      }
      vx[i]! += ax * dt;
      vy[i]! += ay * dt;
    }
    for (let i = 1; i < end; i++) {
      ox[i]! += vx[i]! * dt;
      oy[i]! += vy[i]! * dt;
    }
    // a cord does not fold: even out sharp bends
    for (let i = 1; i < n - 1; i++) {
      ox[i]! += 0.2 * (ox[i - 1]! + ox[i + 1]! - 2 * ox[i]!);
      oy[i]! += 0.2 * (oy[i - 1]! + oy[i + 1]! - 2 * oy[i]!);
    }
  }

  /** One frame: three short steps of the sway, then the drawing. Several cords can share a canvas. */
  settle(P: Point[], feed: number, dt: number, push: number) {
    this.place(P, feed);
    if (!this.still)
      for (let k = 0; k < 3; k++) {
        this.step(dt / 3, push);
        this.place(P, feed);
      }
    this.draw();
  }

  clear() {
    this.g.clearRect(0, 0, this.w, this.h);
  }

  /** When the place it hangs from moves, the far end stays behind. */
  hangFrom(x: number) {
    if (this.anchor !== null) {
      const dx = clamp(x - this.anchor, -30, 30);
      for (let i = 1; i < this.n; i++) this.ox[i]! -= (dx * i) / (this.n - 1);
    }
    this.anchor = x;
  }

  jolt(amount: number) {
    for (let i = 1; i < this.n; i++) {
      this.vx[i]! += amount * Math.sin(i * 0.23);
      this.vy[i]! += amount * 0.4 * Math.cos(i * 0.31);
    }
  }

  private line(from: number, to: number) {
    const { g, X, Y } = this;
    g.beginPath();
    g.moveTo(X[from]!, Y[from]!);
    for (let i = from + 1; i <= to; i++) g.lineTo(X[i]!, Y[i]!);
    g.stroke();
  }

  /** The twist of the cord: short slanted strokes across it. */
  private strands(from: number, to: number, w = this.width * 0.4) {
    const { g, X, Y } = this;
    g.strokeStyle = this.hatch;
    g.lineWidth = Math.max(1, this.width * 0.08);
    g.lineCap = "butt";
    g.beginPath();
    for (let i = Math.max(1, from + (from & 1)); i < to; i += 2) {
      let tx = X[i + 1]! - X[i - 1]!;
      let ty = Y[i + 1]! - Y[i - 1]!;
      const l = Math.hypot(tx, ty) || 1;
      tx /= l;
      ty /= l;
      g.moveTo(X[i]! - ty * w - tx * w * 0.8, Y[i]! + tx * w - ty * w * 0.8);
      g.lineTo(X[i]! + ty * w + tx * w * 0.8, Y[i]! - tx * w + ty * w * 0.8);
    }
    g.stroke();
  }

  private body(from: number, to: number, cap: CanvasLineCap) {
    this.g.strokeStyle = this.color;
    this.g.lineWidth = this.width;
    this.g.lineCap = cap;
    this.line(from, to);
    this.strands(from, to);
  }

  private draw() {
    const { g, n, X, Y, Z } = this;
    if (n < 2) return;
    g.lineJoin = "round";
    if (this.fray && n > 3) {
      const a = Math.atan2(Y[n - 1]! - Y[n - 3]!, X[n - 1]! - X[n - 3]!);
      const L = this.width * 1.5;
      g.strokeStyle = this.color;
      g.lineWidth = this.width * 0.26;
      g.lineCap = "round";
      g.beginPath();
      for (const d of [-0.42, 0, 0.42]) {
        g.moveTo(X[n - 1]!, Y[n - 1]!);
        g.lineTo(X[n - 1]! + Math.cos(a + d) * L, Y[n - 1]! + Math.sin(a + d) * L);
      }
      g.stroke();
    }
    this.body(0, n - 1, "round");
    // stretches that pass over: cut a gap in what lies under, then draw them again
    for (let s = 0, i = 1; i <= n; i++) {
      if (i < n && Z[i]! > 0 === Z[s]! > 0) continue;
      const e = Math.min(i, n - 1);
      if (Z[s]! > 0 && e > s) {
        g.globalCompositeOperation = "destination-out";
        g.strokeStyle = "#000";
        g.lineWidth = this.width * 1.84;
        g.lineCap = "butt";
        this.line(s, e);
        g.globalCompositeOperation = "source-over";
        this.body(s, e, e === n - 1 ? "round" : "butt");
      }
      s = e;
    }
    for (const at of this.knots) {
      const i = Math.round(at / this.ds);
      if (i < 2 || i + 3 >= n) continue;
      g.strokeStyle = this.color;
      g.lineWidth = this.width * 1.9;
      g.lineCap = "round";
      this.line(i - 1, i + 1);
      this.strands(i - 2, i + 2, this.width * 0.85);
    }
  }
}
