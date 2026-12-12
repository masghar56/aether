import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CountUp } from "@/components/ui/CountUp";
import { PendingReward } from "@/features/farms/PendingReward";
import { installFakeRaf, stubReducedMotion } from "@/test/fakeRaf";
import { vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

const fmt = (v: number) => v.toFixed(4);
const shown = (el: HTMLElement) => Number(el.textContent);

describe("CountUp", () => {
  it("never renders a value outside [previous shown, target], including a mid-flight retarget", () => {
    stubReducedMotion(false);
    const raf = installFakeRaf();
    const { container, rerender } = render(<CountUp value={100} text="100" format={fmt} />);
    const el = container.firstElementChild as HTMLElement;
    expect(el.textContent).toBe("100"); // first render: exact text, no animation

    const seen: number[] = [];
    rerender(<CountUp value={200} text="200" format={fmt} />);
    for (let i = 0; i < 6; i++) {
      act(() => raf.step(16));
      seen.push(shown(el));
    }
    seen.forEach((v) => expect(v >= 100 && v <= 200, `${v}`).toBe(true));
    const mid = shown(el);
    expect(mid).toBeGreaterThan(100);
    expect(mid).toBeLessThan(200);

    // Retarget downward mid-flight: the range is now [50, mid], never back up to 200.
    rerender(<CountUp value={50} text="50" format={fmt} />);
    for (let i = 0; i < 30; i++) {
      act(() => raf.step(16));
      const v = shown(el);
      expect(v >= 50 && v <= mid, `${v} not in [50, ${mid}]`).toBe(true);
    }
    expect(el.textContent).toBe("50"); // at rest: the caller's exact text
    expect(raf.pending()).toBe(0);
    raf.restore();
  });

  it("snaps (no frames) under prefers-reduced-motion", () => {
    stubReducedMotion(true);
    const raf = installFakeRaf();
    const { container, rerender } = render(<CountUp value={1} text="1" format={fmt} />);
    rerender(<CountUp value={2} text="2" format={fmt} />);
    expect(container.textContent).toBe("2");
    expect(raf.pending()).toBe(0);
    raf.restore();
  });

  it("cancels its frame on unmount", () => {
    stubReducedMotion(false);
    const raf = installFakeRaf();
    const { rerender, unmount } = render(<CountUp value={1} text="1" format={fmt} />);
    rerender(<CountUp value={9} text="9" format={fmt} />);
    act(() => raf.step());
    expect(raf.pending()).toBe(1);
    unmount();
    expect(raf.pending()).toBe(0);
    raf.restore();
  });
});

describe("PendingReward ticker", () => {
  it("ticks on RAF, never goes backwards, and leaves no frame after unmount", () => {
    stubReducedMotion(false);
    const raf = installFakeRaf();
    const t0 = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => t0);
    const props = {
      pending: 10n ** 18n,
      readAtMs: t0,
      amount: 1n,
      rewardDebt: 0n,
      ratePerBlock: 10n ** 17n,
      blockTimeMs: 2000,
      decimals: 18,
      symbol: "AETH",
    };
    const { container, unmount } = render(<PendingReward {...props} />);
    const value = () => Number(container.textContent?.replace(/[^\d.]/g, ""));
    let prev = value();
    for (let i = 1; i <= 20; i++) {
      vi.mocked(Date.now).mockReturnValue(t0 + i * 150);
      act(() => raf.step(150));
      const v = value();
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    expect(prev).toBeGreaterThan(1); // it did tick
    expect(raf.pending()).toBe(1);
    unmount();
    expect(raf.pending()).toBe(0);
    vi.restoreAllMocks();
    raf.restore();
  });
});
