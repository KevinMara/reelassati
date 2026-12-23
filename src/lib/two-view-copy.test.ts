import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyWorkspace, type Asset, type EditProject, type WorkspaceDocument } from "@contracts/workspace";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { normalizeVisual } from "@contracts/clip-visual";
import { captureEditBlueprint, projectFromEditBlueprint } from "@contracts/edit-template-blueprint";
import { duplicateSavedProject } from "./duplicate-project";
import { restoreEditorRevision } from "./editor-history";
import { buildRenderPlan } from "./render-plan";
import { createClippingProject } from "./clipping-project";
import { twoViewKey, twoViewLayout, twoViewReviews, twoViewSource, type TwoViewRequest } from "./two-view-copy";
import { twoViewUi } from "./i18n/locales/ui-two-view";

const owner = "example@example.test";
const fixture = (width = 1920, height = 1080) => {
  vi.stubGlobal("sessionStorage", { getItem: () => null });
  const a: Asset = {
    id: "original", name: "Wide.webm", kind: "video", status: "ready",
    size: 3450000, contentType: "video/webm", width, height, duration: 96.447,
    createdAt: "2026-03-01", url: "/original",
  };
  const p = createClippingProject({
    title: "Test", asset: a, projectId: "source", start: 19.3, end: 78.65,
    importedSubtitles: true, sourceSpeech: {
      assetId: a.id, segments: [
        { id: "first", start: 19.3, end: 20.60, text: "मैं भी बोलती थी मत जाइए।" },
        { id: "reply", start: 20.76, end: 23.06, text: "आप भी बोलती थी कि विकिपीडिया पे मत जाइए?" },
      ],
    },
  });
  const layout: TwoViewRequest = { side: "right", expected: twoViewKey(p, a), label: "Right half on top" };
  let doc = { ...createEmptyWorkspace(owner), assets: [a], projects: [p] };
  const opts = {
    sourceId: p.id, brand: "default", owner, copyTitle: (n: string) => "Copy " + n,
    getWorkspaceSnapshot: () => doc,
    updateWorkspace: vi.fn(async (fn: (d: WorkspaceDocument) => WorkspaceDocument) => {
      doc = JSON.parse(JSON.stringify(fn(doc)));
      return doc;
    }),
  };
  return { a, p, opts, layout };
};
afterEach(() => vi.unstubAllGlobals());

describe("two-view project copy", () => {
  it.each(["left", "right"] as const)("needs a user choice, keeps one clock and one mix with %s above", async side => {
    const { p, a, opts, layout } = fixture();
    const before = JSON.stringify(p);
    expect(twoViewSource(p, [a])).toBe(a);
    const ordinary = await duplicateSavedProject(opts);
    expect(ordinary.clips).toHaveLength(1);
    expect(ordinary.clips[0].visual).toBeUndefined();
    expect(ordinary.revisions).toHaveLength(1);
    const copy = await duplicateSavedProject({ ...opts, layout: { ...layout, side } });
    expect(opts.updateWorkspace).toHaveBeenCalledTimes(2);
    expect(copy.id).not.toBe(p.id);
    expect(copy.revisionIndex).toBe(1);
    expect(new Set(copy.revisions.map(r => r.id)).size).toBe(2);
    expect(new Set(copy.clips.map(c => c.id)).size).toBe(2);
    const [upper, lower] = copy.clips;
    expect(upper.visual!.polygon[0].x).toBe(side === "left" ? 0 : 50);
    expect(lower.visual!.polygon[0].x).not.toBe(upper.visual!.polygon[0].x);
    expect(upper.id).toBe(p.clips[0].id);
    expect(lower).toMatchObject({ assetId: a.id, lane: 2, muted: true, volume: 0,
      inPoint: 19.3, outPoint: 78.65, start: 0, duration: p.duration });
    expect(copy.transcript).toEqual(p.transcript);
    expect(copy.captionAppearance?.motion?.verticalAnchor).toBe("center");
    expect(twoViewSource(copy, [a])).toBeUndefined();
    const undo = restoreEditorRevision(copy, 0), redo = restoreEditorRevision(undo, 1);
    expect(undo.clips).toEqual(ordinary.clips);
    expect(undo.captionAppearance).toEqual(p.captionAppearance);
    expect(redo.clips).toEqual(copy.clips);
    expect(JSON.stringify(p)).toBe(before);
    const render = (q: EditProject) => buildRenderPlan(q, [a], new Set([a.id]));
    const recovered = projectFromEditBlueprint(captureEditBlueprint(redo), copy.id, copy.title);
    expect(render(recovered).args).toEqual(render(copy).args);
    expect(render(undo).args).toEqual(render(p).args);
    expect(render(undo).ass).toEqual(render(p).ass);
    const plan = render(recovered), graph = plan.args[plan.args.indexOf("-filter_complex") + 1];
    expect(graph.match(/\[\d+:a\]/g)).toEqual(["[0:a]"]);
    expect(graph.match(/crop=/g)).toHaveLength(2);
    expect(graph).not.toContain("geq=");
    expect(plan.ass.match(/^Dialogue:.+$/gm)).toEqual(render(p).ass.match(/^Dialogue:.+$/gm));
    expect(plan.ass).toMatch(/Style: Caption,.*?,5,58,58,/);
  });
  it.each([[1280,720], [1920,1080], [1920,1200], [2560,1080], [3840,2160]])(
    "contains both full halves of %i by %i", (w,h) => {
      const { p, a } = fixture(w, h);
      p.transcript = [];
      expect(twoViewSource(p, [a])).toBe(a);
      const q = twoViewLayout(p, a, "left", "second");
      for (const [i,c] of q.clips.entries()) {
        const v = c.visual!;
        const box = v.polygon;
        expect(box[0].y).toBeLessThan(50 - 50 * (9/16) * h/w);
        expect(box[2].y).toBeGreaterThan(50 + 50 * (9/16) * h/w);
        const y = (edge: number) => 50 + v.y + (edge - 50) * v.scale;
        expect(y(box[0].y)).toBeGreaterThan(60 * i);
        expect(y(box[2].y)).toBeLessThan(40 + 60 * i);
        expect(50 * v.scale).toBeLessThan(100);
      }
      for (const resolution of [720,1080,2160] as const) {
        const {args} = buildRenderPlan(q, [a], new Set([a.id]), resolution);
        expect(args.join(" ")).not.toContain("geq=");
      }
    });
  it("leaves edits, mixed tracks, competing text, unknown sources and oversized cues alone", () => {
    const { p, a } = fixture();
    for (const change of [{ locked:true }, { hidden:true }, { muted:true }, { volume:0 }, { speed:2 },
      { fit:"cover" as const }, { start:1 }, { visual:normalizeVisual({x:4}) }])
      expect(twoViewSource({ ...p, clips:[{ ...p.clips[0], ...change }] }, [a])).toBeUndefined();
    for (const change of [{ width:0 }, { width:900 }, { height:undefined }, { width:Infinity },
      { width:3000 }, { width:1080, height:1920 }, { duration:44 }])
      expect(twoViewSource(p,[{...a,...change}])).toBeUndefined();
    for (const change of [{ sourceClipId:"other" }, { captionSide:"left" as const }, { words:[] },
      { text:"एक दो तीन चार पाँच छह\nएक दो तीन चार पाँच छह\nएक दो तीन चार पाँच छह\nएक दो तीन चार पाँच छह" }])
      expect(twoViewSource({ ...p, transcript:[{...p.transcript[0],...change}] },[a])).toBeUndefined();
    expect(twoViewSource(p,[a,a])).toBeUndefined();
    expect(twoViewSource({ ...p, aspectRatio:"16:9" },[a])).toBeUndefined();
    expect(twoViewSource({ ...p, trackSettings:[{ kind:"video", number:1, soloPicture:true }] },[a])).toBeUndefined();
    expect(twoViewSource({ ...p, clips:[...p.clips,...p.clips] },[a])).toBeUndefined();
  });
  it("uses display aspect for full-height panels unless the coded aspect is verified", () => {
    const { p, a } = fixture();
    const layout = twoViewLayout(p, a, "right", "other");
    const graph = (project: EditProject, square?: { width: number; height: number }) => {
      const plan = buildRenderPlan(project, [a], new Set([a.id]), 720,
        new Map([[a.id, { hasAudio: true, opaquePicture: square }]]));
      return plan.args[plan.args.indexOf("-filter_complex") + 1];
    };
    expect(graph(p)).not.toContain("*dar");
    expect(graph(layout, { width: 1920, height: 1080 })).not.toContain("*dar");
    for (const filter of [graph(layout), graph(layout, { width: 1440, height: 1080 })]) {
      expect(filter.match(/round\(407\*dar\)/g)).toHaveLength(2);
      expect(filter.match(/round\(720\/dar\)/g)).toHaveLength(2);
      expect(filter.match(/\[\d+:a\]/g)).toEqual(["[0:a]"]);
      expect(filter).toContain("crop=360:409:360:436");
      expect(filter).toContain("crop=360:409:0:436");
    }
    const custom = structuredClone(layout);
    custom.clips[0].visual!.polygon[1].x = 94;
    expect(graph(custom).match(/\*dar/g)).toHaveLength(1);
    Reflect.deleteProperty(custom.clips[0].visual!, "polygon");
    expect(graph(custom).match(/\*dar/g)).toHaveLength(1);
  });

  it("declines confirmed missing sound or a zero envelope across the retained source window", () => {
    const { p, a } = fixture();
    const [v] = p.clips;
    v.audioMix = { pan: 0, gainKeys: [{ at: 1, gain: 1 }, { at: 19, gain: 0 }, { at: 79, gain: 0 }] };
    expect(twoViewSource(p, [a])).toBeUndefined();
    v.audioMix.gainKeys.push({ at: 50, gain: .7 });
    expect(twoViewSource(p, [a])).toBe(a);
    p.sourceReviews = [{ assetId: a.id, captions: "absent", audio: "absent" } as NonNullable<EditProject["sourceReviews"]>[number]];
    expect(twoViewSource(p, [a])).toBeUndefined();
  });
  it("rejects stale inputs even under the same ID and ignores link rotation", async () => {
    const { a, p, opts, layout } = fixture();
    a.url="/refreshed";
    expect(twoViewKey(p,a)).toEqual(layout.expected);
    p.transcript[0].text+="!";
    await expect(duplicateSavedProject({...opts,layout})).rejects.toThrow();
    expect(opts.getWorkspaceSnapshot().projects).toHaveLength(1);
  });
  it("uses source-clock risks across linked projects and Analyzer, including a late change", async () => {
    const { p, a, opts, layout } = fixture();
    const w = opts.getWorkspaceSnapshot();
    const report = (assetId: string, duration: number, captions: string, start: number) => ({
      assetId, duration, result: { review: { captions, visualProtection: {
        sourceDuration: duration, regions: [{
          id: "face", kind: "face", start, end: start + 1,
          confidence: .9, rect: { x: .42, y: .2, width: .18, height: .3 },
        }],
      } } },
    }) as unknown as NonNullable<WorkspaceDocument["analyzerReports"]>[number];
    w.analyzerReports = [
      report("other", a.duration!, "present", 50),
      report(a.id, 100, "present", 55),
      report(a.id, a.duration!, "unknown", 78.65),
      report(a.id, a.duration!, "absent", 17),
    ];
    expect(twoViewSource(p,[a],twoViewReviews(w))).toBe(a);
    w.analyzerReports.push(report(a.id, a.duration!, "unknown", 78.649));
    expect(twoViewSource(p,[a],twoViewReviews(w))).toBeUndefined();
    await expect(duplicateSavedProject({...opts,layout})).rejects.toThrow();
    expect(w.projects).toHaveLength(1);
    w.analyzerReports = [report(a.id,a.duration!,"present",90)];
    expect(twoViewSource(p,[a],twoViewReviews(w))).toBeUndefined();
    w.analyzerReports = [];
    w.projects.push({...p,id:"linked",sourceReviews:[
      { assetId:a.id, captions:"present" } as NonNullable<EditProject["sourceReviews"]>[number],
    ]});
    expect(twoViewSource(p,[a],twoViewReviews(w))).toBeUndefined();
    const ordinary = await duplicateSavedProject(opts);
    expect(ordinary.clips).toHaveLength(1);
  });
  it.each(INTERFACE_LANGUAGE_CODES)("has both explicit directions in %s", code => {
    const values=Object.values(twoViewUi[code]);
    expect(new Set(values).size).toBe(4);
    expect(values.every(v=>v.trim().length>0)).toBe(true);
    if(code!=="en")expect(values.every(v=>!Object.keys(twoViewUi.en).includes(v))).toBe(true);
  });
});
