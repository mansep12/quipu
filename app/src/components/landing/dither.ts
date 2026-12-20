import { clamp, ease, easeOut, rgb, screen } from "./math";

/**
 * A photograph screened into dots of one colour. The source is a grey "ink map": white where there is cord.
 * Level 0 shows almost nothing, 1 the whole picture.
 */
export class Dither {
  private g: CanvasRenderingContext2D;
  private px: number;
  private max: number;
  private W = 0;
  private H = 0;
  private ink = new Uint8Array(0);
  private out: ImageData | null = null;
  private level = -1;
  private born = 0;

  constructor(
    private c: HTMLCanvasElement,
    private img: HTMLImageElement,
    private still: boolean,
  ) {
    this.g = c.getContext("2d", { willReadFrequently: true })!;
    this.px = Number(c.dataset.px) || 2;
    this.max = Number(c.dataset.max) || 1;
    this.fit();
  }

  fit() {
    const r = this.c.getBoundingClientRect();
    const W = Math.max(1, Math.ceil(r.width / this.px));
    const H = Math.max(1, Math.ceil(r.height / this.px));
    if (W === this.W && H === this.H) return;
    this.W = this.c.width = W;
    this.H = this.c.height = H;
    // the photograph, covering the canvas
    const s = Math.max(W / this.img.naturalWidth, H / this.img.naturalHeight);
    const w = this.img.naturalWidth * s;
    const h = this.img.naturalHeight * s;
    this.g.drawImage(this.img, (W - w) / 2, (H - h) / 2, w, h);
    const d = this.g.getImageData(0, 0, W, H).data;
    this.ink = new Uint8Array(W * H);
    // data-fade="a b": the picture comes in over the first share a of its height and thins out from share b down
    const [fadeIn = 0, fadeOut = 1] = (this.c.dataset.fade ?? "").split(" ").filter(Boolean).map(Number);
    for (let y = 0, i = 0; y < H; y++) {
      const v = (y + 0.5) / H;
      const keep = Math.min(fadeIn ? clamp(v / fadeIn) : 1, fadeOut < 1 ? clamp((1 - v) / (1 - fadeOut)) : 1);
      for (let x = 0; x < W; x++, i++) this.ink[i] = d[i * 4]! * keep * keep;
    }
    this.out = this.g.createImageData(W, H);
    const [R, G, B] = rgb(this.c.dataset.ink!);
    for (let i = 0; i < W * H; i++) {
      this.out.data[i * 4] = R;
      this.out.data[i * 4 + 1] = G;
      this.out.data[i * 4 + 2] = B;
    }
    this.level = -1;
  }

  private draw(level: number) {
    level = clamp(level) * this.max;
    if (!this.out || Math.abs(level - this.level) < 0.012) return;
    this.level = level;
    const { W, H, ink } = this;
    const a = this.out.data;
    const span = 2 - 1.1 * level;
    const lift = (1 - level) * 0.3 + 0.03;
    for (let y = 0, i = 0; y < H; y++)
      for (let x = 0; x < W; x++, i++) a[i * 4 + 3] = ink[i]! / 255 > screen(x, y) * span + lift ? 255 : 0;
    this.g.putImageData(this.out, 0, 0);
  }

  /** The picture develops when it first comes into view, and thins out as it leaves. */
  frame(now: number) {
    const box = this.c.parentElement;
    if (!box) return;
    const r = box.getBoundingClientRect();
    const vh = innerHeight;
    if (r.bottom < -50 || r.top > vh + 50) return;
    if (!this.born) this.born = now;
    const away = Math.abs((r.top + r.bottom) / 2 - vh / 2) / (vh / 2 + r.height / 2);
    this.draw(this.still ? 1 : easeOut((now - this.born) / 1700) * (1 - 0.6 * ease(away)));
  }
}
