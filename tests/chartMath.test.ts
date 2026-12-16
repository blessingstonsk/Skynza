import { arcPath, barPath, barSlots, niceTicks, sliceAngles, sliceAt, tickIndexes } from '../src/lib/chartMath';

describe('niceTicks', () => {
  it('picks round rupee steps with at most 6 ticks', () => {
    expect(niceTicks(0, 1234)).toEqual([0, 500, 1000, 1500]);
    expect(niceTicks(0, 4100)).toEqual([0, 1000, 2000, 3000, 4000, 5000]);
    expect(niceTicks(0, 45000)).toEqual([0, 10000, 20000, 30000, 40000, 50000]);
  });
  it('goes below zero for negative savings and keeps 0 as a tick', () => {
    expect(niceTicks(-3200, 25000)).toEqual([-10000, 0, 10000, 20000, 30000]);
    const t = niceTicks(-5000, 0);
    expect(t[0]).toBe(-5000);
    expect(Object.is(t[t.length - 1], 0)).toBe(true);
  });
  it('handles empty and tiny ranges', () => {
    expect(niceTicks(0, 0)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(0, 3)).toEqual([0, 1, 2, 3]);
    expect(Object.is(niceTicks(-0, 100)[0], 0)).toBe(true);
    expect(niceTicks(NaN, 5)).toEqual([0, 100]);
  });
});

describe('tickIndexes', () => {
  it('shows every label when they fit', () => {
    expect(tickIndexes(6, 45, 30)).toEqual([0, 1, 2, 3, 4, 5]);
  });
  it('skips labels that would overlap but keeps the first and last', () => {
    expect(tickIndexes(31, 9.7, 21.2)).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30]);
    expect(tickIndexes(14, 10, 25)).toEqual([0, 3, 6, 9, 13]);
    expect(tickIndexes(12, 20, 30)).toEqual([0, 2, 4, 6, 8, 11]);
  });
  it('copes with no labels or no room', () => {
    expect(tickIndexes(0, 10, 10)).toEqual([]);
    expect(tickIndexes(2, 5, 30)).toEqual([0]);
  });
});

describe('barSlots', () => {
  it('leaves the category gap on both sides and keeps bars 2px apart', () => {
    expect(barSlots(100, 3, 0.22, 2, 22)).toEqual({ size: 17, offsets: [22, 41, 60] });
  });
  it('centres a bar that hits its maximum width', () => {
    const { size, offsets } = barSlots(200, 1, 0.18, 2, 28);
    expect(size).toBe(28);
    expect(offsets[0] + size / 2).toBe(100);
  });
  it('never draws a bar narrower than 1px', () => {
    expect(barSlots(3, 1, 0.18, 2, 28).size).toBe(1);
  });
});

describe('barPath', () => {
  it('rounds the top of a bar going up and the bottom of one going down', () => {
    expect(barPath(10, 20, 8, 30, 4)).toBe('M10,50V24A4,4 0 0 1 14,20H14A4,4 0 0 1 18,24V50Z');
    expect(barPath(10, 50, 8, 30, 4, true)).toBe('M10,50V76A4,4 0 0 0 14,80H14A4,4 0 0 0 18,76V50Z');
  });
  it('keeps the corners no taller than the bar', () => {
    expect(barPath(0, 0, 10, 2, 4)).toContain('A2,2');
    expect(barPath(0, 0, 10, 0, 4)).toBe('M0,0h10v0h-10Z');
  });
});

describe('donut slices', () => {
  it('splits 360° by value with a gap between slices', () => {
    expect(sliceAngles([1, 1])).toEqual([{ a0: 0, a1: 178.5 }, { a0: 180, a1: 358.5 }]);
    expect(sliceAngles([3, 0, 1])).toEqual([{ a0: 0, a1: 267.75 }, { a0: 269.25, a1: 269.25 }, { a0: 269.25, a1: 358.5 }]);
  });
  it('gives a single slice the whole ring', () => {
    expect(sliceAngles([5])).toEqual([{ a0: 0, a1: 360 }]);
    expect(sliceAngles([0, 0])).toEqual([{ a0: 0, a1: 0 }, { a0: 0, a1: 0 }]);
  });
  it('finds the slice under the pointer (a gap belongs to the slice before it)', () => {
    const s = sliceAngles([1, 1]);
    expect(sliceAt(s, 10)).toBe(0);
    expect(sliceAt(s, 179)).toBe(0);
    expect(sliceAt(s, 180)).toBe(1);
    expect(sliceAt(s, -90)).toBe(1);
    expect(sliceAt(sliceAngles([3, 0, 1]), 270)).toBe(2);
    expect(sliceAt([], 10)).toBe(-1);
  });
  it('draws ring segments clockwise from 12 o’clock', () => {
    expect(arcPath(50, 50, 31, 50, 0, 90)).toBe('M50,0A50,50 0 0 1 100,50L81,50A31,31 0 0 0 50,19Z');
    expect(arcPath(50, 50, 31, 50, 0, 270)).toContain('0 1 1');
    const full = arcPath(50, 50, 31, 50, 0, 360);
    expect(full.match(/M/g)).toHaveLength(2);
    expect(full.match(/A/g)).toHaveLength(4);
  });
});
