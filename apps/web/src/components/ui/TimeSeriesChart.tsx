import { useEffect, useRef, useState } from "react";
import {
  ColorType,
  createChart,
  HistogramSeries,
  LineSeries,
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

/** Theme tokens as concrete colours (the canvas can't resolve var()). */
function token(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/**
 * A lightweight-charts time series: a line (TVL) or histogram (volume). Sparse data gets point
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
      const primary = token("--color-primary", "#7c9cff");
      chart = createChart(el, {
        height,
        autoSize: true,
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: ink,
          fontFamily: "IBM Plex Mono, monospace",
          attributionLogo: false,
        },
        grid: { vertLines: { visible: false }, horzLines: { color: line } },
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
      if (kind === "line") {
        const s = chart.addSeries(LineSeries, {
          color: primary,
          lineWidth: 2,
          pointMarkersVisible: sparse,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        s.setData(data);
      } else {
        const s = chart.addSeries(HistogramSeries, {
          color: primary,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        s.setData(data);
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
