/**
 * Tiny price line. Renders whatever exists: nothing → a dash, one point → a dot, two or more →
 * a line. No smoothing or interpolation, so a sparse history looks sparse.
 */
export function Sparkline({
  points,
  width = 96,
  height = 28,
  label,
}: {
  points: readonly number[];
  width?: number;
  height?: number;
  label: string;
}) {
  if (points.length === 0) {
    return <span className="text-xs text-ink-subtle">No trades yet</span>;
  }
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const pad = 3;
  const x = (i: number) =>
    points.length === 1 ? width / 2 : pad + (i / (points.length - 1)) * (width - pad * 2);
  const y = (v: number) =>
    max === min ? height / 2 : height - pad - ((v - min) / span) * (height - pad * 2);
  const first = points[0] ?? 0;
  const last = points[points.length - 1] ?? 0;
  const stroke = last >= first ? "var(--color-positive)" : "var(--color-negative)";
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
    >
      {points.length === 1 ? (
        <circle cx={x(0)} cy={y(first)} r={2.5} fill={stroke} />
      ) : (
        <polyline
          fill="none"
          stroke={stroke}
          strokeWidth={1.5}
          strokeLinejoin="round"
          points={points.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")}
        />
      )}
    </svg>
  );
}
