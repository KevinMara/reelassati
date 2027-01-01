// A one-day line segment has no length. Show its measured value (including
// zero) without bridging a missing day or marking every point on a long run.
export function SocialMetricDot({
  points,
  index,
  cx,
  cy,
  stroke,
}: {
  points?: readonly { value: number | null }[];
  index?: number;
  cx?: number;
  cy?: number;
  stroke?: string;
}) {
  if (
    !points ||
    index === undefined ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(points[index]?.value) ||
    Number.isFinite(points[index - 1]?.value) ||
    Number.isFinite(points[index + 1]?.value)
  )
    return null;
  return (
    <circle
      cx={cx}
      cy={cy}
      r={3.5}
      fill={stroke}
      stroke="hsl(var(--background))"
      strokeWidth={1}
    />
  );
}
