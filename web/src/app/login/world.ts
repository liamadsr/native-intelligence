/*
 * Where the drop is, and what it bounces off. No page in here: plain numbers in,
 * a position and a list of landings out, so it can be tested without a browser.
 *
 *   const w = new World({ W, H, r, card: { x, y, w, h } });
 *   w.enter();  w.step(dt);  w.x, w.y, w.squash (its stretch), w.hits.splice(0)
 *
 * The design's own code ("Sign up, with the drop", in the master design file), with types added.
 */
export const G = 2600;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
/** How much of its speed it keeps. */
const KEEP = { floor: 0.72, card: 0.5, wall: 0.82 };
/** Room beside the card it needs to come down to the floor and get back up. */
export const SIDE_ROOM = 250;

export interface Room { W: number; H: number; r: number; card: { x: number; y: number; w: number; h: number } }
export type Mode = 'away' | 'fall' | 'free' | 'held' | 'crouch' | 'leap' | 'hop' | 'sit';
export type Ground = 'card' | 'floor' | 'wall';

export class World {
  mode: Mode = 'away'; x = -999; y = -999; vx = 0; vy = 0; t = 0;
  hits: { kind: Ground; x: number; y: number; speed: number }[] = [];
  /** How flat it is against what it hit (and which way that was), how far the card dips, the head shake. */
  pinch = 0; pv = 0; nx = 0; ny = -1; dip = 0; dv = 0; shake = 0;
  trips = 0; side = 1; count = 0; home = false; thrown = false; sides = false;
  to = { x: 0, y: 0, t: 0 };
  W!: number; H!: number; r!: number; card!: Room['card'];
  constructor(o: Room) { this.resize(o); }
  resize({ W, H, r, card }: Room) {
    const spot = this.card ? (this.x - this.card.x) / this.card.w : 0; Object.assign(this, { W, H, r, card });
    this.sides = Math.min(card.x, W - card.x - card.w) >= SIDE_ROOM;
    if (this.mode === 'sit') { this.x = clamp(card.x + spot * card.w, card.x + r, card.x + card.w - r); this.y = card.y - r; }
  }
  get moving() { return this.mode !== 'sit' && this.mode !== 'away' || Math.abs(this.pinch) + Math.abs(this.pv) / 20 > 0.003 || Math.abs(this.dip) + Math.abs(this.dv) / 20 > 0.03 || this.shake > 0; }
  /** Its stretch as it is drawn: longer along the way it flies, flatter where it lands. */
  get squash() {
    const v = Math.hypot(this.vx, this.vy), fly = this.mode === 'sit' ? 0 : clamp(v / 14000, 0, 0.13), p = clamp(this.pinch, -0.22, 0.34);
    return { fly, angle: Math.atan2(this.vy, this.vx), flat: p, normal: Math.atan2(this.ny, this.nx) };
  }
  /** Falls in from above, lands on the card, and goes for a bounce. */
  enter() { this.x = this.card.x + this.card.w * 0.42; this.y = -this.r * 2.4; this.vx = 0; this.vy = 250; this.mode = 'fall'; this.t = 0; this.side = 1; this.count = 0; this.home = false; this.trips = 0; }
  /** One more trip from where it sits. */
  trip(): boolean { if (this.mode !== 'sit') return false; this.trips++; this.side = -this.side; this.count = 0; this.home = false; this.kick(); return true; }
  kick() {
    this.mode = 'free'; this.t = 0;
    if (this.sides) { const edge = this.side > 0 ? this.card.x + this.card.w - this.x : this.x - this.card.x; this.vy = -760; this.vx = this.side * Math.max(430, (edge + this.r * 1.6) / 0.5); }
    else { this.vy = -720; this.vx = this.side * this.W * 0.62; }
  }
  /** Come back and sit still, as soon as it can. */
  settle() { this.home = true; }
  /** A small hop on the spot. */
  hop(v = 620) { if (this.mode === 'sit' || this.mode === 'hop') { this.mode = 'hop'; this.vx = 0; this.vy = -v; } }
  no() { this.shake = 0.42; }
  hold(x: number, y: number) { this.mode = 'held'; this.vx = this.vy = 0; this.x = x; this.y = y; }
  throw(vx: number, vy: number) { this.mode = 'free'; this.t = 0; this.count = 0; this.home = false; this.thrown = true; this.vx = clamp(vx, -2400, 2400); this.vy = clamp(vy, -2400, 2400); this.side = this.x + this.vx * 0.2 > this.card.x + this.card.w / 2 ? 1 : -1; }
  /** Straight to its place, for people who want no motion. */
  place() { this.mode = 'sit'; this.x = this.card.x + this.card.w * 0.76; this.y = this.card.y - this.r; this.vx = this.vy = this.pinch = this.pv = this.dip = this.dv = 0; }

  land(kind: Ground, speed: number, nx: number, ny: number) {
    this.nx = nx; this.ny = ny; this.pv = Math.min(7, speed / 210); if (kind === 'card' && ny < 0) this.dv += Math.min(190, speed * 0.13);
    if (speed > 60) this.hits.push({ kind, x: this.x - nx * this.r, y: this.y - ny * this.r, speed });
  }
  /** The jump that lands it at (x, y), `up` px over the higher of the two ends. */
  aimAt(x: number, y: number, up: number) {
    const top = Math.max(this.r * 0.75, Math.min(this.y, y) - up), a = Math.max(4, this.y - top), b = Math.max(4, y - top), t = Math.sqrt(2 * a / G) + Math.sqrt(2 * b / G);
    this.vy = -Math.sqrt(2 * G * a); this.vx = (x - this.x) / t; this.to = { x, y, t };
  }
  /** Where on the floor it jumps back up from, and where it lands, on the side it is on. */
  get start() { const c = this.card, s = this.side; return clamp(s > 0 ? c.x + c.w + this.r + 134 : c.x - this.r - 134, this.r, this.W - this.r); }
  get seat() { const c = this.card; return this.side > 0 ? c.x + c.w - Math.max(this.r, 92) : c.x + Math.max(this.r, 92); }

  step(dt: number) {
    // small steps, so it never goes through anything
    for (let left = Math.min(dt, 0.05); left > 0; left -= 1 / 240) this.sub(Math.min(left, 1 / 240));
  }
  sub(h: number) {
    this.pv += (-this.pinch * 520 - this.pv * 21) * h; this.pinch += this.pv * h;
    this.dv += (-this.dip * 420 - this.dv * 24) * h; this.dip += this.dv * h;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - h);
    const m = this.mode; if (m === 'sit' || m === 'away' || m === 'held') return;
    this.t += h;
    if (m === 'crouch') { if (this.t > 0.13) { this.mode = 'leap'; this.t = 0; this.aimAt(this.seat, this.card.y - this.r, 74); } return; }
    this.vy += G * h; this.x += this.vx * h; this.y += this.vy * h;
    const { r, W, H, card: c } = this, top = c.y - r;
    if (m === 'leap') { if (this.t >= this.to.t) { this.x = this.to.x; this.y = top; const v = this.vy; this.land('card', v, 0, -1); this.mode = 'hop'; this.vx = 0; this.vy = -v * 0.24; } return; }
    if (m === 'hop') { if (this.y >= top && this.vy > 0) { const v = this.vy; this.y = top; this.vx = 0; this.land('card', v, 0, -1); if (v < 260) { this.mode = 'sit'; this.vx = this.vy = 0; } else this.vy = -v * 0.34; } return; }
    // walls
    if (this.x < r && this.vx < 0) { this.x = r; this.land('wall', -this.vx, 1, 0); this.vx *= -KEEP.wall; }
    if (this.x > W - r && this.vx > 0) { this.x = W - r; this.land('wall', this.vx, -1, 0); this.vx *= -KEEP.wall; }
    if (this.y < r && this.vy < 0 && m === 'free' && this.thrown) { this.y = r; this.vy *= -0.7; }
    // the card
    const px = clamp(this.x, c.x, c.x + c.w), py = clamp(this.y, c.y, c.y + c.h), dx = this.x - px, dy = this.y - py, d = Math.hypot(dx, dy);
    if (d < r && (dx || dy)) {
      const nx = dx / d, ny = dy / d, into = -(this.vx * nx + this.vy * ny); this.x = px + nx * r; this.y = py + ny * r;
      if (into > 0) {
        this.land('card', into, nx, ny); this.vx += nx * into * (1 + KEEP.card); this.vy += ny * into * (1 + KEEP.card);
        if (ny < -0.9) return this.onCard(into);
      }
    } else if (!dx && !dy) { this.y = top; this.vy = -300; }
    // the floor
    if (this.y > H - r) { const v = this.vy; this.y = H - r; if (v > 0) { this.land('floor', v, 0, -1); this.onFloor(v); } }
  }
  onCard(v: number) {
    if (this.mode === 'fall') return this.home ? this.rest(v) : this.kick();
    if (this.sides && !this.home && !this.thrown) return;
    // on a phone the card is all the ground there is: a few hops, and it sits
    this.count++; if (this.home || this.count >= (this.thrown ? 3 : 5) || (v < 420 && this.count > 1)) return this.rest(v);
    this.vy = -Math.max(420, 760 - this.count * 90); if (Math.abs(this.vx) < 90) this.vx = 160 * this.side;
  }
  rest(v: number) {
    const c = this.card, off = clamp(this.x, c.x + this.r, c.x + c.w - this.r) - this.x; this.thrown = false; this.mode = 'hop'; this.vy = -Math.min(330, v * 0.3);
    // half over the card's edge, its last hop takes it in
    if (off) this.vy = Math.min(this.vy, -250);
    this.vx = off * G / (-this.vy + Math.sqrt(Math.max(0, this.vy ** 2 - 2 * G * Math.max(0, this.y - c.y + this.r))));
  }
  onFloor(v: number) {
    this.count++; const near = Math.abs(this.x - this.start) < 26;
    if (this.x > this.card.x + this.card.w / 2) this.side = 1; else this.side = -1;
    if (this.home || this.count >= 3) {
      this.thrown = false;
      if (near || Math.abs(this.x - this.start) < 26) { this.mode = 'crouch'; this.t = 0; this.vx = this.vy = 0; this.pv = 5.5; this.nx = 0; this.ny = -1; return; }
      return this.aimAt(this.start, this.H - this.r, 70 + Math.min(150, Math.abs(this.x - this.start) * 0.3));
    }
    this.vy = -Math.max(v * KEEP.floor, 900); if (Math.abs(this.vx) < 200) this.vx = 260 * (this.x > this.start ? -1 : 1);
  }
}
