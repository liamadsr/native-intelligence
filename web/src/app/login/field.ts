/*
 * The ground: a grid of small dots, the logo's own dot, that moves out of the drop's
 * way. Every landing sends one ring of color through it. It is drawn only while a ring
 * is on its way or the drop is moving.
 *
 * The design's own code ("Sign up, with the drop", in the master design file), with types added. The page draws
 * the same dots in CSS until this takes over (DOTS in login-form.tsx), so the grid is laid out from the middle.
 */
export const GAP = 26;
/** The colors of the rings, one a landing: the drop's own, blue first. */
export const RINGS = ['#2563eb', '#41c4ff', '#9259fb', '#f0707f', '#efb84e', '#22c072'];
const SPEED = 720, BAND = 118, LIFE = 1.5;
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

interface Ring { x: number; y: number; t: number; c: number[]; k: number }

export class Field {
  rings: Ring[] = []; n = 0;
  ring(x: number, y: number, speed: number) { this.rings.push({ x, y, t: 0, c: rgb(RINGS[this.n++ % RINGS.length]), k: Math.min(1, 0.45 + speed / 1300) }); if (this.rings.length > 6) this.rings.shift(); }
  step(dt: number) { for (const r of this.rings) r.t += dt; this.rings = this.rings.filter((r) => r.t < LIFE); }
  get moving() { return this.rings.length > 0; }
  draw(c: CanvasRenderingContext2D, W: number, H: number, { x, y, r, dark, scale = 1 }: { x: number; y: number; r: number; dark: boolean; scale?: number }) {
    c.setTransform(scale, 0, 0, scale, 0, 0); c.clearRect(0, 0, W, H);
    const base = dark ? [74, 74, 74] : [205, 205, 205], blue = dark ? [48, 115, 255] : [37, 99, 235], reach = r * 2.7, plain = new Path2D(), lit: [number, number, number, number, number[]][] = [];
    const ox = (W / 2) % GAP, oy = (H / 2) % GAP;
    for (let gy = oy; gy < H; gy += GAP) for (let gx = ox; gx < W; gx += GAP) {
      let dx = 0, dy = 0, size = 1.25, w = 0, col = base;
      const ax = gx - x, ay = gy - y, a = Math.hypot(ax, ay);
      if (a < reach && a > 0) { const k = (1 - a / reach) ** 2; dx += ax / a * k * 16; dy += ay / a * k * 16; size += k * 2.6; w = Math.min(1, k * 1.5); col = blue; }
      for (const g of this.rings) {
        const bx = gx - g.x, by = gy - g.y, b = Math.hypot(bx, by), off = Math.abs(b - g.t * SPEED); if (off > BAND || !b) continue;
        const k = (1 - off / BAND) ** 2 * g.k * (1 - (g.t / LIFE) ** 1.6); dx += bx / b * k * 15; dy += by / b * k * 15; size += k * 5.4; if (k > w * 0.6) { w = Math.min(1, k * 2.4); col = g.c; }
      }
      if (w < 0.02) { plain.moveTo(gx + size, gy); plain.arc(gx, gy, size, 0, 6.2832); }
      else lit.push([gx + dx, gy + dy, size, w, col]);
    }
    c.fillStyle = `rgb(${base})`; c.fill(plain);
    for (const [px, py, s, w, col] of lit) { c.fillStyle = `rgb(${base.map((b, i) => Math.round(b + (col[i] - b) * w))})`; c.beginPath(); c.arc(px, py, s, 0, 6.2832); c.fill(); }
  }
}
