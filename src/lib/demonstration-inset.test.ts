import { describe, expect, it } from "vitest";
import { demonstrationInset } from "@contracts/demonstration-inset";
import { pictureBeats } from "@contracts/picture-beats";
import {
  executeAutonomousPlan,
  preflightAutonomousPlan,
} from "@contracts/autonomous-execution";
import type { Asset, EditProject, EditOperation } from "@contracts/workspace";
import { visualRenderFilter } from "./visual-rendering";

function fixture() {
  const asset = {
    id: "source",
    kind: "video",
    name: "Camera",
    width: 1920,
    height: 1080,
    duration: 12,
    status: "ready",
  } as Asset;
  const change = {
    id: "edit",
    type: "style",
    status: "proposed",
    start: 0,
    end: 12,
    targetClipIds: ["main"],
    parameters: { contrast: 1.04 },
  } as EditOperation;
  const project = {
    aspectRatio: "9:16",
    duration: 12,
    proposedChanges: [],
    revisions: [],
    transcript: [],
    clips: [
      {
        id: "main",
        track: "video",
        assetId: asset.id,
        inPoint: 0,
        outPoint: 12,
        start: 0,
        duration: 12,
        locked: false,
        muted: false,
      },
    ],
    sourceReviews: [
      {
        assetId: asset.id,
        captions: "absent",
        visualProtection: {
          version: 1,
          sourceDuration: 12,
          coverage: "complete",
          reviewedRanges: [{ start: 0, end: 12 }],
          regions: [
            {
              kind: "text",
              id: "state",
              confidence: 0.94,
              start: 0,
              end: 12,
              rect: { x: 0.69, y: 0.05, width: 0.22, height: 0.06 },
            },
            {
              kind: "demonstration",
              id: "control",
              confidence: 0.9,
              start: 0,
              end: 12,
              rect: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 },
            },
          ],
          observedText: ["Select", "Saving", "File saved"].map((text, i) => ({
            text,
            id: String(i),
            start: 4 * i,
            end: 4 * i + 4,
            confidence: 0.95,
            regionId: "state",
          })),
        },
      },
    ],
  } as unknown as EditProject;
  const beats = pictureBeats(project, [
    { clipId: "main", textId: "1", sourceTime: 4.08 },
    { clipId: "main", textId: "2", sourceTime: 8.24 },
  ]);
  return {
    asset,
    project,
    change,
    beats,
    view: project.sourceReviews![0].visualProtection!,
  };
}
describe("portrait demonstration detail", () => {
  it("uses the named source pixels when an outline misses the entire fitted picture", () => {
    const { project, change, asset, view } = fixture();
    view.regions[0].rect = { x: 0.65, y: 0.72, width: 0.13, height: 0.05 };
    const focus = {
      id: "focus",
      type: "graphic",
      label: "Focus on the Saving indicator",
      reason: "Follow the current status",
      start: 5.3,
      end: 6.7,
      targetClipIds: ["main"],
      parameters: {
        graphicMode: "create",
        graphic: {
          kind: "highlight",
          text: "",
          animation: "fade",
          x: 71.5,
          y: 74.5,
          width: 16,
          height: 8,
          strokeWidth: 0.5,
        },
      },
    } as EditOperation;
    const attempt = (ops = [change]) =>
      demonstrationInset(project, ops, [asset], [], focus);
    const result = attempt()!;
    expect(result).toMatchObject({
      id: "focus",
      type: "broll",
      start: 5.3,
      end: 6.7,
      parameters: { sourceIn: 5.3, assetId: asset.id },
    });
    const checked = preflightAutonomousPlan(
      project,
      [change, result],
      [asset],
      () => {},
      { request: "" }
    );
    expect(checked.omitted).toEqual([]);
    const applied = executeAutonomousPlan(project, checked.changes, [asset]);
    const detail = applied.clips.find(c => c.id === result.id)!;
    expect(detail).toMatchObject({
      start: 5.3,
      inPoint: 5.3,
      outPoint: 6.7,
      muted: true,
    });
    expect(detail.visual!.scale).toBeGreaterThan(2);
    expect(
      attempt([
        change,
        {
          ...change,
          type: "sound",
          parameters: { syncGraphicLabel: focus.label },
        },
      ])
    ).toBeUndefined();
    const g = focus.parameters!.graphic!;
    g.y = 57.75;
    expect(attempt()).toBeUndefined();
    g.y = 74.5;
    g.x = 62;
    expect(attempt()).toBeUndefined();
    g.x = 71.5;
    focus.label = "A decorative frame";
    expect(attempt()).toBeUndefined();
    focus.label = "Saving";
    focus.end = 8.5;
    expect(attempt()).toBeUndefined();
    focus.end = 6.7;
    g.text = "Custom text";
    expect(attempt()).toBeUndefined();
  });
  it.each(["top", "bottom"] as const)(
    "includes the adjacent action in a timed detail opposite %s captions",
    position => {
      const { project, change, asset, view } = fixture();
      project.captionAppearance = { position };
      const label = view.regions[0];
      // The control is visible throughout, but a status appears only during
      // part of the recording. The project trims two seconds from the head.
      project.clips[0].inPoint = 2;
      project.duration = project.clips[0].duration = change.end = 10;
      label.start = 4;
      label.end = 8;
      label.rect = { x: 0.6, y: 0.68, width: 0.12, height: 0.05 };
      view.observedText = [view.observedText[1]];
      const focus = {
        id: "detail",
        type: "graphic",
        label: "Focus on Saving",
        reason: "Show the state",
        start: 2,
        end: 6,
        targetClipIds: ["main"],
        parameters: {
          graphicMode: "create",
          graphic: {
            kind: "highlight",
            text: "",
            animation: "fade",
            x: 66,
            y: 70.5,
            width: 16,
            height: 8,
            strokeWidth: 0.5,
          },
        },
      } as EditOperation;
      const attempt = () =>
        demonstrationInset(project, [change], [asset], [], focus);
      const detail = attempt()!;
      expect(detail.parameters!.sourceIn).toBe(4);
      const checked = preflightAutonomousPlan(
        project,
        [change, detail],
        [asset],
        () => {},
        { request: "" },
        [],
        true
      );
      expect(checked.omitted).toEqual([]);
      const applied = executeAutonomousPlan(project, checked.changes, [asset]);
      const layer = applied.clips.find(c => c.id === detail.id)!;
      expect(layer).toMatchObject({
        start: 2,
        inPoint: 4,
        outPoint: 8,
        muted: true,
      });
      const v = layer.visual!;
      expect(v.scale).toBe(3);
      const projected = (sourceY: number) =>
        50 + ((sourceY - 0.5) * 100 * 81) / 256;
      expect(v.polygon[0].y).toBeLessThan(projected(0.59));
      for (const p of v.polygon) {
        const y = 50 + v.y + (p.y - 50) * v.scale;
        const margin = position === "bottom" ? y : 100 - y;
        expect(margin).toBeGreaterThan(10);
        expect(margin).toBeLessThan(30);
      }

      // An adjacent field or a second demonstration blocks only expansion.
      // A protected neighbor inside the label crop prevents the inset entirely.
      const neighbor = {
        ...label,
        id: "neighbor",
        start: 7.95,
        rect: { ...label.rect, y: 0.59, height: 0.03 },
      };
      view.regions.push(neighbor);
      const tight = attempt()!.parameters!.visual!;
      expect(tight.polygon![0].y).toBeCloseTo(projected(0.635));
      neighbor.kind = "demonstration";
      expect(attempt()!.parameters!.visual).toEqual(tight);
      neighbor.kind = "text";
      neighbor.rect.y = 0.66;
      expect(attempt()).toBeUndefined();
      view.regions.pop();
      label.start = 4.01;
      expect(attempt()).toBeUndefined();
      label.start = 4;
      label.end = 7.99;
      expect(attempt()).toBeUndefined();
      label.end = 8;
      view.observedText[0].end = 7.99;
      expect(attempt()).toBeUndefined();
      view.observedText[0].end = 8;
      // A label at the opposite edge expands down instead of up.
      label.rect.y = 0.25;
      focus.parameters!.graphic!.y = 27.5;
      const mirror = attempt()!.parameters!.visual!;
      expect(mirror.polygon![2].y).toBeGreaterThan(projected(0.39));
    }
  );
  it.each(["bottom", "top"] as const)(
    "preserves real pixels, chronology and one voice with %s captions",
    position => {
      const { project, asset, change, beats } = fixture();
      project.captionAppearance = { position };
      const inset = demonstrationInset(project, [change], [asset], beats)!;
      expect(inset?.parameters?.visual?.scale).toBeGreaterThan(2);
      const plan = preflightAutonomousPlan(
        project,
        [change, inset],
        [asset],
        () => {},
        { request: "" }
      );
      expect(plan.omitted).toEqual([]);
      const result = executeAutonomousPlan(project, plan.changes, [asset]);
      expect(result.clips).toHaveLength(2);
      expect(result.clips[0].muted).toBe(false);
      const detail = result.clips[1];
      expect(detail).toMatchObject({
        assetId: asset.id,
        lane: 2,
        fit: "contain",
        muted: true,
        start: 0,
        inPoint: 0,
        outPoint: 12,
      });
      const v = detail.visual!;
      for (const p of v.polygon) {
        const y = 50 + v.y + (p.y - 50) * v.scale;
        expect(position === "bottom" ? y : 100 - y).toBeLessThan(32);
        expect(position === "bottom" ? y : 100 - y).toBeGreaterThan(10);
      }
      const fast = visualRenderFilter(detail, { width: 720, height: 1280 });
      expect(fast).toContain("crop=");
      expect(fast).toContain("black@0");
      expect(fast).not.toContain("geq=");
      v.polygon[2].x -= 3;
      expect(
        visualRenderFilter(detail, { width: 720, height: 1280 })
      ).toContain("geq=");
    }
  );
  const guards: Record<string, (f: ReturnType<typeof fixture>) => void> = {
    "unmeasured boundary": f => {
      f.beats.pop();
    },
    "unrelated measured text": f => {
      f.beats[0].text = "other";
    },
    "no demonstration": f => {
      f.view.regions.pop();
    },
    "another operation moved the picture": f => {
      f.change.parameters = { visual: { x: 12 } };
    },
    "authored layout": f => {
      f.change.type = "graphic";
    },
    "a cut": f => {
      f.change.type = "silence";
    },
    landscape: f => {
      f.project.aspectRatio = "16:9";
    },
    "phone source": f => {
      f.asset.width = 700;
    },
    "subtitles on source": f => {
      f.project.sourceReviews![0].captions = "present";
    },
    "solo mode": f => {
      f.project.trackSettings = [
        { kind: "video", number: 1, soloPicture: true },
      ];
    },
    "locked clip": f => {
      f.project.clips[0].locked = true;
    },
    "transformed source": f => {
      f.project.clips[0].fit = "cover";
    },
    "wrong source clock": f => {
      f.project.clips[0].speed = 2;
    },
    "missing frames": f => {
      f.asset.duration = 10;
    },
    "partial spatial evidence": f => {
      f.view.coverage = "partial";
    },
    "low confidence": f => {
      f.view.observedText[1].confidence = 0.6;
    },
    "overlapping neighbor": f => {
      f.view.regions[1].rect.y = 0.08;
    },
    "portrait subject": f => {
      f.view.regions.push({ ...f.view.regions[0], id: "host", kind: "face" });
    },
    "competing visual": f => {
      f.project.clips.push({ ...f.project.clips[0], id: "other" });
    },
  };
  it.each(Object.keys(guards))("leaves %s alone", key => {
    const f = fixture();
    guards[key](f);
    expect(
      demonstrationInset(f.project, [f.change], [f.asset], f.beats)
    ).toBeUndefined();
  });
});
