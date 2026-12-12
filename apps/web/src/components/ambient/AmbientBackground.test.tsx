import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EffectsSettings } from "@/components/layout/EffectsSettings";
import { EFFECTS_STORAGE_KEY, useEffectsSettings } from "@/stores/effectsStore";
import { installFakeRaf, stubReducedMotion } from "@/test/fakeRaf";
import { AmbientBackground } from "./AmbientBackground";
import { Starfield } from "./Starfield";

function stubCanvas() {
  const ctx = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    globalAlpha: 1,
    fillStyle: "",
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  return ctx;
}

beforeEach(() => {
  localStorage.clear();
  useEffectsSettings.setState({ reduceEffects: false });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AmbientBackground", () => {
  it("draws the starfield when motion is allowed", () => {
    stubReducedMotion(false);
    stubCanvas();
    const raf = installFakeRaf();
    render(<AmbientBackground />);
    expect(screen.getByTestId("starfield")).toBeInTheDocument();
    expect(screen.queryByTestId("ambient-static")).toBeNull();
    expect(document.documentElement.dataset.motion).toBe("full");
    raf.restore();
  });

  it("prefers-reduced-motion: static gradient, no canvas, no animation frame requested", () => {
    stubReducedMotion(true);
    const raf = installFakeRaf();
    const { container } = render(<AmbientBackground />);
    expect(screen.getByTestId("ambient-static")).toBeInTheDocument();
    expect(container.querySelector("canvas")).toBeNull();
    expect(container.querySelector(".aurora")).toBeNull();
    expect(document.documentElement.dataset.motion).toBe("none");
    expect(raf.pending()).toBe(0);
    raf.restore();
  });
});

describe("Reduce effects toggle", () => {
  it("persists to localStorage, survives a reload (rehydrate) and kills the canvas", async () => {
    stubReducedMotion(false);
    stubCanvas();
    const raf = installFakeRaf();
    render(
      <>
        <AmbientBackground />
        <EffectsSettings />
      </>,
    );
    expect(screen.getByTestId("starfield")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: /reduce effects/i }));

    expect(screen.queryByTestId("starfield")).toBeNull();
    expect(screen.getByTestId("ambient-static")).toBeInTheDocument();
    // Functional transitions are kept: the level is "functional", not "none".
    expect(document.documentElement.dataset.motion).toBe("functional");
    expect(raf.pending()).toBe(0); // the canvas loop was cancelled with the canvas
    expect(JSON.parse(localStorage.getItem(EFFECTS_STORAGE_KEY) ?? "{}")).toMatchObject({
      state: { reduceEffects: true },
    });

    // "Reload": wipe memory state (setState also writes storage, so put the saved copy back),
    // then rehydrate from storage.
    const saved = localStorage.getItem(EFFECTS_STORAGE_KEY) ?? "";
    useEffectsSettings.setState({ reduceEffects: false });
    localStorage.setItem(EFFECTS_STORAGE_KEY, saved);
    await act(() => useEffectsSettings.persist.rehydrate());
    expect(useEffectsSettings.getState().reduceEffects).toBe(true);
    raf.restore();
  });
});

describe("no requestAnimationFrame survives unmount", () => {
  it("Starfield: loop runs while mounted, nothing pending after unmount", () => {
    stubReducedMotion(false);
    const ctx = stubCanvas();
    const raf = installFakeRaf();
    const { unmount } = render(<Starfield />);
    raf.step();
    raf.step();
    expect(ctx.fillRect).toHaveBeenCalled();
    expect(raf.pending()).toBe(1);
    unmount();
    expect(raf.pending()).toBe(0);
    raf.step(); // nothing left to run
    expect(raf.pending()).toBe(0);
    raf.restore();
  });

  it("Starfield pauses (no frame queued) while the tab is hidden", () => {
    stubReducedMotion(false);
    stubCanvas();
    const raf = installFakeRaf();
    const { unmount } = render(<Starfield />);
    const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    expect(raf.pending()).toBe(0);
    vis.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    expect(raf.pending()).toBe(1);
    unmount();
    expect(raf.pending()).toBe(0);
    raf.restore();
  });
});

describe("Starfield under a modal", () => {
  it("stops its loop while html[data-modals] is set and resumes after", async () => {
    stubReducedMotion(false);
    stubCanvas();
    const raf = installFakeRaf();
    const { unmount } = render(<Starfield />);
    expect(raf.pending()).toBe(1);
    document.documentElement.dataset.modals = "1";
    await act(() => Promise.resolve()); // MutationObserver delivers in a microtask
    expect(raf.pending()).toBe(0);
    delete document.documentElement.dataset.modals;
    await act(() => Promise.resolve());
    expect(raf.pending()).toBe(1);
    unmount();
    expect(raf.pending()).toBe(0);
    raf.restore();
  });
});
