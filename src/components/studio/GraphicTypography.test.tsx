import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { editorFont, editorFontMetrics } from "@contracts/editor-fonts";
import { graphicCardLayout, graphicShapes } from "@contracts/graphic-layout";
import { graphicSelectionBounds } from "@contracts/graphic-selection";
import { GRAPHIC_FONTS, normalizeGraphic } from "@contracts/motion-graphics";
import type { EditProject, EditOperation } from "@contracts/workspace";
import { renderFontIds } from "@/lib/editor-fonts";
import { applyEditOperation } from "@/lib/edit-timeline";
import { buildRenderPlan } from "@/lib/render-plan";
import { graphicAssEvents } from "@/lib/graphic-ass";
import { MotionGraphicLayer } from "./MotionGraphicLayer";
import { GraphicComposer } from "./GraphicComposer";

vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (s: string) => s }));

const project = {
  duration: 1,
  aspectRatio: "1:1",
  clips: [],
  transcript: [],
  proposedChanges: [],
} as unknown as EditProject;
const fontId = "montserrat-black";
function title(face: string | undefined, extra = {}) {
  const operation = {
    id: "title",
    type: "graphic",
    start: 0,
    end: 1,
    targetClipIds: [],
    parameters: {
      graphic: normalizeGraphic({
        kind: "callout",
        text: "MAMMA MIA A MILANO",
        secondaryText: "La mia città",
        size: 8,
        x: 50,
        y: 50,
        animation: "none",
        padding: 2,
        fontId: face,
        ...extra,
      }),
    },
  } as unknown as EditOperation;
  return applyEditOperation(project, operation).clips[0];
}

describe("editable graphic typography", () => {
  it("allows only exact, licensed IDs with coverage for both lines and all counter frames", () => {
    expect(GRAPHIC_FONTS.length).toBeGreaterThan(1);
    for (const face of GRAPHIC_FONTS) {
      expect(face.license).toMatch(/-(OFL|LICENSE)\.txt$/);
      expect(existsSync("public" + face.license)).toBe(true);
      expect(editorFontMetrics(face.id)).toBeTruthy();
    }
    const original = title(fontId).graphic!;
    expect(normalizeGraphic(JSON.parse(JSON.stringify(original)))?.fontId).toBe(
      fontId
    );
    for (const invalid of [
      { fontId: "scream" },
      { fontId: "{\\fnArial}" },
      { fontId: "Montserrat Black" },
      { text: "📷" },
      { secondaryText: "🫶" },
      { kind: "counter", suffix: "📈" },
      { kind: "countdown", prefix: "🕰" },
      { kind: "spatial-title" },
      { kind: "rectangle" },
    ])
      expect(
        normalizeGraphic({ ...original, ...invalid })?.fontId
      ).toBeUndefined();
    expect(
      normalizeGraphic({ ...original, kind: "counter", from: -25, suffix: "%" })
        ?.fontId
    ).toBe(fontId);
    const native = normalizeGraphic({
      ...original,
      kind: "text",
      native: { id: "motion-fbec20bd16cb", values: {} },
    });
    expect(native?.native?.id).toBe("motion-fbec20bd16cb");
    expect(native?.fontId).toBeUndefined();
  });

  it("shares line breaks, registered face, em size, baseline and the selectable box across SVG and ASS", () => {
    const clip = title(fontId);
    const g = clip.graphic!,
      metrics = editorFontMetrics(fontId)!;
    const layout = graphicCardLayout(
      g.text,
      g.size,
      g.padding,
      g.secondaryText,
      fontId
    );
    expect(layout.lines.length).toBeGreaterThan(1);
    expect(layout.lineHeight).toBeCloseTo(g.size * metrics.height);
    expect(layout.lines).not.toEqual(
      graphicCardLayout(
        g.text,
        g.size,
        g.padding,
        g.secondaryText,
        "bebasneue-regular"
      ).lines
    );
    const preview = renderToStaticMarkup(
      <MotionGraphicLayer clip={clip} time={0.5} />
    );
    expect(preview.match(/font-family="Reel-montserrat-black"/g)).toHaveLength(
      2
    );
    expect(preview.match(/dominant-baseline="alphabetic"/g)).toHaveLength(2);
    for (const line of [...layout.lines, ...layout.secondaryLines])
      expect(preview).toContain(">" + line + "</tspan>");
    const baseline = ((metrics.ascent - metrics.descent) * g.size) / 2;
    const y = [...preview.matchAll(/<tspan x="0" y="([^"]+)"/g)].map(m =>
      Number(m[1])
    );
    expect(y[0]).toBeCloseTo(
      (baseline - ((layout.lines.length - 1) * layout.lineHeight) / 2) * 10
    );
    expect(y[layout.lines.length]).toBeCloseTo(
      (layout.secondaryY + baseline * 0.6) * 10
    );
    const bounds = graphicSelectionBounds(clip, 0.5, 1000, 1000)!;
    expect(bounds.width).toBeCloseTo(layout.width * 10);
    expect(bounds.height).toBeCloseTo(layout.height * 10);
    const ass = graphicAssEvents([clip], 1000, 1000, 1);
    expect(ass.match(/\\q2\\fnMontserrat Black\\b0\\i0/g)).toHaveLength(2);
    expect(ass).toContain("\\fs" + (g.size * 10 * metrics.height).toFixed(3));
    expect(ass).toContain(layout.lines.join("\\N"));
    expect(ass).toContain(layout.secondaryLines.join("\\N"));
    expect(graphicAssEvents([title(undefined)], 1000, 1000, 1)).not.toContain(
      "\\fn"
    );
  });

  it("leaves space for progress and quote rules even after multiple wrapped lines", () => {
    const g = title(fontId, { composition: "progress" }).graphic!;
    const card = graphicCardLayout(
      g.text,
      g.size,
      g.padding,
      g.secondaryText,
      g.fontId
    );
    const [, track, progress] = graphicShapes(g, 0.5, 1);
    for (const shape of [track, progress]) {
      expect(Math.min(...shape.points.map(p => p[1]))).toBeGreaterThan(
        card.height / 2 + card.centerY
      );
    }
    const [, quote] = graphicShapes({ ...g, composition: "quote" }, 0.5, 1);
    expect(Math.max(...quote.points.map(p => p[0]))).toBeLessThan(
      -card.width / 2
    );
    const [, legacy] = graphicShapes(
      { ...g, fontId: undefined, composition: "quote" },
      0.5,
      1
    );
    expect(Math.max(...legacy.points.map(p => p[0]))).toBeCloseTo(-34.7);
  });

  it("offers a face picker on supported editable sources, excluding shapes", () => {
    const composer = (kind: string) =>
      renderToStaticMarkup(
        <GraphicComposer
          initial={title(fontId, { kind }).graphic}
          onSave={async () => {}}
        />
      );
    expect(composer("text")).toContain('aria-label="Font"');
    expect(composer("text")).toContain('font-family="Reel-montserrat-black"');
    expect(composer("counter")).toContain('aria-label="Font"');
    expect(composer("rectangle")).not.toContain('aria-label="Font"');
  });

  it("loads each checked face just once across visible titles and captions, respecting hidden and solo lanes", () => {
    const active = title(fontId);
    const second = title("opensans-bold");
    const edit = {
      ...project,
      captionAppearance: { fontId },
      clips: [
        active,
        active,
        { ...second, lane: 2 },
        { ...title("roboto-medium"), hidden: true },
        { ...title("roboto-bold"), start: 2 },
        title("scream"),
      ],
    };
    expect(renderFontIds(edit)).toEqual([fontId, "opensans-bold"]);
    expect(
      renderFontIds({
        ...edit,
        trackSettings: [{ kind: "text", number: 1, soloPicture: true }],
      })
    ).toEqual([fontId]);
  });
});

it.skipIf(
  spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status !== 0
)(
  "encodes two different selected faces in one MP4 and keeps both titles in their measured boxes",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "reel-graphic-fonts-"));
    try {
      const clips = [
        title(fontId, {
          kind: "text",
          text: "MILANO",
          secondaryText: "La mia città",
          y: 26,
        }),
        {
          ...title("opensans-bold", {
            kind: "text",
            text: "ROMA",
            secondaryText: "Luce d'oro",
            y: 70,
          }),
          id: "second",
        },
      ];
      const next = { ...project, clips };
      const plan = buildRenderPlan(next, [], new Set());
      writeFileSync(join(dir, "captions.ass"), plan.ass);
      copyFileSync("public/fonts/DejaVuSans.ttf", join(dir, "DejaVuSans.ttf"));
      for (const id of renderFontIds(next)) {
        copyFileSync("public" + editorFont(id)!.url, join(dir, id + ".ttf"));
      }
      const result = spawnSync("ffmpeg", ["-hide_banner", ...plan.args], {
        cwd: dir,
        windowsHide: true,
        timeout: 30000,
      });
      const logs = result.stderr.toString();
      expect(result.status, logs).toBe(0);
      for (const id of [fontId, "opensans-bold"])
        expect(logs).toContain(editorFont(id)!.postscript);
      expect(logs).not.toContain("Glyph 0x");
      const gray = execFileSync(
        "ffmpeg",
        [
          "-v",
          "error",
          "-ss",
          "0.5",
          "-i",
          "output.mp4",
          "-frames:v",
          "1",
          "-pix_fmt",
          "gray",
          "-f",
          "rawvideo",
          "pipe:1",
        ],
        { cwd: dir, windowsHide: true }
      );
      expect(gray).toHaveLength(720 * 720);
      const boxes = clips.map(c => graphicSelectionBounds(c, 0.5, 720, 720)!);
      const count = [0, 0];
      let outside = 0;
      for (let pos = 0; pos < gray.length; pos++) {
        if (gray[pos] < 100) continue;
        const x = pos % 720,
          y = Math.floor(pos / 720),
          i = y < 360 ? 0 : 1,
          box = boxes[i];
        if (
          x < box.x - 2 ||
          x > box.x + box.width + 2 ||
          y < box.y - 2 ||
          y > box.y + box.height + 2
        )
          outside++;
        count[i]++;
      }
      expect(Math.min(...count)).toBeGreaterThan(500);
      expect(outside).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  45000
);
