import { renderToStaticMarkup } from "react-dom/server";
import { Line, LineChart } from "recharts";
import { describe, expect, it } from "vitest";
import { SocialMetricDot } from "./SocialMetricDot";

function markers(samples: (number | null)[]) {
  const view = renderToStaticMarkup(
    <LineChart width={320} height={180} data={samples.map(shares => ({ shares }))}>
      <Line
        dataKey="shares"
        stroke="#2dd4bf"
        dot={<SocialMetricDot />}
        connectNulls={false}
        isAnimationActive={false}
      />
    </LineChart>
  );
  return view.match(/<circle\b[^>]+>/g) ?? [];
}

describe("social results separated by days with no measurement", () => {
  it("shows isolated first, last and zero results in the series color", () => {
    const dots = markers([3, null, 0, null, 2]);
    expect(dots).toHaveLength(3);
    for (const dot of dots) expect(dot).toContain('fill="#2dd4bf"');
    expect(markers([null, 0, null])).toHaveLength(1);
    expect(markers([null, null, null])).toHaveLength(0);
  });

  it("leaves neighboring values to the line and does not connect gaps", () => {
    expect(markers([3, 0, null, 2, 1])).toHaveLength(0);
    expect(markers([3, 0, null, 2, null, 4, 0])).toHaveLength(1);
    expect(markers([0])).toHaveLength(1);
  });
});
