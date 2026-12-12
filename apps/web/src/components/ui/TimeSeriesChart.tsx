import { useEffect, useRef, useState } from "react";
import {
  AreaSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  type IChartApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Point } from "@/lib/analytics/analytics";

function canvasSupported(): boolean {
  if (typeof document === "undefined" || typeof navigator === "undefined") return false;
  if (/jsdom/i.test(navigator.userAgent)) return false;
  try {
    return Boolean(document.createElement("canvas").getContext("2d"));
  } catch {
    return false;
  }
}

/** "#22e0c8" + alpha → "rgba(…)" (the canvas needs concrete colours; tokens stay the source). */
function withAlpha(hex: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m?.[1]) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** Theme tokens as concrete colours (the canvas can't resolve var()). */
function token(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/**
 * A lightweight-charts time series: an area (TVL, gradient fill) or histogram (volume), on a
 * faint grid, with the last point emphasised and a soft magnet crosshair. Sparse data gets point
 * markers so four points look like four points, not a confident line. The caption under it is
 * the caller's (describeSeries), which states how much history there is.
 */
export function TimeSeriesChart(p: {
  points: readonly Point[];
  kind: "line" | "histogram";
  label: string;
  sparse: boolean;
  showSeconds?: boolean;
  height?: number;
  formatValue?: (v: number) => string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Decided once: no 2D canvas (jsdom, very old browsers) → the caption and numbers say it all.
  const [failed] = useState(() => !canvasSupported());
  const { points, kind, sparse, showSeconds, formatValue } = p;
  const height = p.height ?? 220;

  useEffect(() => {
    const el = ref.current;
    if (!el || points.length === 0 || failed) return;
    let chart: IChartApi | undefined;
    try {
      const ink = token("--color-ink-muted", "#9aa3b2");
      const line = token("--color-line", "#2a3140");
      const primary = token("--color-primary", "#22e0c8");
      const secondary = token("--color-secondary", "#7b6cff");
      const faint = withAlpha(token("--color-ink-muted", "#95a0b8"), 0.06);
      chart = createChart(el, {
        height,
        autoSize: true,
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: ink,
          fontFamily: "IBM Plex Mono, monospace",
          attributionLogo: false,
        },
        grid: { vertLines: { color: faint }, horzLines: { color: faint } },
        crosshair: {
          mode: CrosshairMode.Magnet,
          vertLine: { color: line, style: LineStyle.Solid, labelBackgroundColor: secondary },
          horzLine: { color: line, style: LineStyle.Dotted, labelBackgroundColor: secondary },
        },
        rightPriceScale: { borderVisible: false },
        timeScale: {
          borderVisible: false,
          timeVisible: true,
          secondsVisible: Boolean(showSeconds),
        },
        localization: formatValue ? { priceFormatter: formatValue } : undefined,
        handleScroll: false,
        handleScale: false,
      });
      const data = points.map((x) => ({ time: x.time as UTCTimestamp, value: x.value }));
      const last = data[data.length - 1];
      if (kind === "line") {
        const s = chart.addSeries(AreaSeries, {
          lineColor: primary,
          topColor: withAlpha(primary, 0.28),
          bottomColor: withAlpha(primary, 0),
          lineWidth: 2,
          pointMarkersVisible: sparse,
          crosshairMarkerRadius: 4,
          crosshairMarkerBorderColor: primary,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        s.setData(data);
        // The latest point, emphasised: a larger marker on top of the line.
        if (last) {
          createSeriesMarkers(s, [
            { time: last.time, position: "inBar", shape: "circle", color: primary, size: 0.6 },
          ]);
        }
      } else {
        const s = chart.addSeries(HistogramSeries, {
          color: withAlpha(primary, 0.45),
          priceLineVisible: false,
          lastValueVisible: true,
        });
        // Latest bucket at full strength, the rest muted.
        s.setData(data.map((d, i) => (i === data.length - 1 ? { ...d, color: primary } : d)));
      }
      chart.timeScale().fitContent();
    } catch {
      // Drawing failed after all: the caption below the chart still states the data.
    }
    return () => chart?.remove();
  }, [points, kind, sparse, showSeconds, formatValue, height, failed]);

  if (points.length === 0)
    return (
      <div
        className="flex items-center justify-center rounded-xl border border-dashed border-line text-sm text-ink-subtle"
        style={{ height }}
      >
        No data yet
      </div>
    );
  return (
    <div role="img" aria-label={p.label}>
      {failed ? (
        <p className="text-sm text-ink-subtle">Chart unavailable in this browser.</p>
      ) : (
        <div ref={ref} style={{ height }} />
      )}
    </div>
  );
}
