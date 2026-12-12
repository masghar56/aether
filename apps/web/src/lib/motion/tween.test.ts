import { describe, expect, it } from "vitest";
import { canvasDpr, makeStars, starCount, stepStars } from "./starfield";
import { COUNT_UP_MS, easeOutCubic, impactBarFraction, tweenAt } from "./tween";

/** Seeded PRNG for the property checks (replayable: the seed is in the message). */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("tweenAt (count-up)", () => {
  it("starts at from, ends at to", () => {
    expect(tweenAt(10, 20, 0, 260)).toBe(10);
    expect(tweenAt(10, 20, 260, 260)).toBe(20);
    expect(tweenAt(10, 20, 10_000, 260)).toBe(20);
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
  });

  it("never leaves [min(from,to), max(from,to)] (2,000 random cases, up and down)", () => {
    const seed = 42;
    const rnd = prng(seed);
    for (let i = 0; i < 2000; i++) {
      const from = (rnd() - 0.5) * 10 ** Math.floor(rnd() * 12);
      const to = (rnd() - 0.5) * 10 ** Math.floor(rnd() * 12);
      const t = (rnd() * 1.6 - 0.3) * COUNT_UP_MS;
      const v = tweenAt(from, to, t, COUNT_UP_MS);
      const ok = v >= Math.min(from, to) && v <= Math.max(from, to);
      expect(ok, `seed ${seed} case ${i}: ${from}→${to} @${t} = ${v}`).toBe(true);
    }
  });

  it("is monotonic toward the target", () => {
    let prev = tweenAt(100, 0, 0, 260);
    for (let t = 10; t <= 260; t += 10) {
      const v = tweenAt(100, 0, t, 260);
      expect(v).toBeLessThanOrEqual(prev);
      prev = v;
    }
  });
});

describe("impactBarFraction", () => {
  it("maps the tier boundaries to fixed marks and clamps", () => {
    expect(impactBarFraction(0)).toBe(0);
    expect(impactBarFraction(-3)).toBe(0);
    expect(impactBarFraction(1)).toBeCloseTo(0.25);
    expect(impactBarFraction(5)).toBeCloseTo(0.55);
    expect(impactBarFraction(15)).toBeCloseTo(0.85);
    expect(impactBarFraction(99)).toBe(1);
    expect(impactBarFraction(3)).toBeGreaterThan(0.25);
  });
});

describe("starfield model", () => {
  it("caps the device pixel ratio at 2", () => {
    expect(canvasDpr(3)).toBe(2);
    expect(canvasDpr(1.5)).toBe(1.5);
    expect(canvasDpr(undefined)).toBe(1);
  });

  it("uses far fewer points on small screens", () => {
    expect(starCount(390, 844)).toBeLessThan(starCount(1440, 900));
    expect(starCount(390, 844)).toBeLessThanOrEqual(90);
    expect(starCount(3840, 2160)).toBeLessThanOrEqual(260);
  });

  it("stays inside the unit square and survives a long pause without jumping", () => {
    const stars = makeStars(50);
    const before = stars.map((s) => ({ ...s }));
    stepStars(stars, 60); // 60 s gap (tab was hidden) is clamped to 0.1 s
    stars.forEach((s, i) => {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThan(1);
      expect(Math.abs(s.y - (before[i]?.y ?? 0))).toBeLessThan(0.01);
    });
  });
});
