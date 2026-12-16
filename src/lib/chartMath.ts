// Small geometry helpers for the hand-drawn SVG charts (src/components/charts.tsx).

/**
 * Round axis values covering `min`…`max`: the smallest step of 1, 2 or 5 × 10ⁿ rupees (never below ₹1)
 * that needs at most `maxTicks` ticks. Includes 0 whenever the range crosses it. An empty range gets 0…100.
 */
export function niceTicks(min: number, max: number, maxTicks = 6): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 100];
  if (min > max) [min, max] = [max, min];
  if (max === min) max = min + 100;
  const most = Math.max(3, maxTicks);
  let mag = Math.max(1, 10 ** Math.floor(Math.log10((max - min) / (most - 1))));
  for (;;) {
    for (const m of [1, 2, 5]) {
      const step = m * mag;
      const lo = Math.floor(min / step);
      const hi = Math.ceil(max / step);
      if (hi - lo + 1 <= most) return Array.from({ length: hi - lo + 1 }, (_, i) => (lo + i) * step || 0); // `|| 0`: no -0
    }
    mag *= 10;
  }
}

/**
 * Where the k bars of one group sit inside a band of `band` pixels, laid out the way Recharts did:
 * `catGap` (a fraction of the band) is left empty on each side, bars are `barGap` px apart and
 * at most `maxBar` px wide. Returns each bar's left offset within the band, and the bar width.
 */
export function barSlots(band: number, k: number, catGap: number, barGap: number, maxBar: number): { offsets: number[]; size: number } {
  const side = band * catGap;
  const gap = band - 2 * side - (k - 1) * barGap > 0 ? barGap : 0;
  let slot = (band - 2 * side - (k - 1) * gap) / Math.max(1, k);
  if (slot > 1) slot = Math.floor(slot);
  const size = Math.max(1, Math.min(slot, maxBar));
  return { size, offsets: Array.from({ length: k }, (_, j) => side + (slot + gap) * j + (slot - size) / 2) };
}

/**
 * Which of `n` evenly spaced axis labels to draw so none overlap: every k-th one from the start,
 * and the last one too (dropping its neighbour when they would touch).
 */
export function tickIndexes(n: number, band: number, labelWidth: number): number[] {
  if (n <= 0) return [];
  const k = Math.max(1, Math.ceil(labelWidth / Math.max(1e-6, band)));
  const out: number[] = [];
  for (let i = 0; i < n; i += k) out.push(i);
  const last = n - 1;
  const prev = out[out.length - 1];
  if (prev !== last) {
    if (last - prev >= k) out.push(last);
    else if (out.length > 1) { out.pop(); out.push(last); }
  }
  return out;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** A bar with rounded corners at its far end: the top for a bar going up, the bottom for one going down. */
export function barPath(x: number, y: number, w: number, h: number, radius: number, down = false): string {
  const r = r2(Math.max(0, Math.min(radius, w / 2, h)));
  const [X, Y, W, H] = [r2(x), r2(y), r2(w), r2(h)];
  if (!r) return `M${X},${Y}h${W}v${H}h${-W}Z`;
  if (!down) return `M${X},${r2(Y + H)}V${r2(Y + r)}A${r},${r} 0 0 1 ${r2(X + r)},${Y}H${r2(X + W - r)}A${r},${r} 0 0 1 ${r2(X + W)},${r2(Y + r)}V${r2(Y + H)}Z`;
  return `M${X},${Y}V${r2(Y + H - r)}A${r},${r} 0 0 0 ${r2(X + r)},${r2(Y + H)}H${r2(X + W - r)}A${r},${r} 0 0 0 ${r2(X + W)},${r2(Y + H - r)}V${Y}Z`;
}

export interface Slice { a0: number; a1: number }

/**
 * Donut slice angles in degrees, clockwise from 12 o'clock, in the order given, with `pad` degrees
 * between slices. Slices of zero (or less) get no angle.
 */
export function sliceAngles(values: number[], pad = 1.5): Slice[] {
  const pos = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const sum = pos.reduce((a, v) => a + v, 0);
  const n = pos.filter((v) => v > 0).length;
  const p = n > 1 ? pad : 0;
  const avail = 360 - n * p;
  let a = 0;
  return pos.map((v) => {
    if (!v || sum <= 0) return { a0: a, a1: a };
    const s = { a0: a, a1: a + (v / sum) * avail };
    a = s.a1 + p;
    return s;
  });
}

/** The slice under an angle (degrees clockwise from 12 o'clock); a gap counts as the slice before it. -1 if none. */
export function sliceAt(slices: Slice[], deg: number): number {
  const d = ((deg % 360) + 360) % 360;
  let hit = -1;
  slices.forEach((s, i) => { if (s.a1 > s.a0 && d >= s.a0) hit = i; });
  return hit;
}

/** An SVG path for a ring segment between radii r0 (inner) and r1 (outer); a full turn draws the whole ring. */
export function arcPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const pt = (r: number, deg: number) => {
    const t = (deg * Math.PI) / 180;
    return `${r2(cx + r * Math.sin(t))},${r2(cy - r * Math.cos(t))}`;
  };
  if (a1 - a0 >= 359.999) {
    // Two half circles each way: the outer clockwise, the inner back the other way, which leaves the hole.
    return `M${pt(r1, 0)}A${r1},${r1} 0 1 1 ${pt(r1, 180)}A${r1},${r1} 0 1 1 ${pt(r1, 0)}Z`
      + `M${pt(r0, 0)}A${r0},${r0} 0 1 0 ${pt(r0, 180)}A${r0},${r0} 0 1 0 ${pt(r0, 0)}Z`;
  }
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${pt(r1, a0)}A${r1},${r1} 0 ${large} 1 ${pt(r1, a1)}L${pt(r0, a1)}A${r0},${r0} 0 ${large} 0 ${pt(r0, a0)}Z`;
}
