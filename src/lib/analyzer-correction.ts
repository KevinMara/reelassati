import type { Asset, EditProject, TimelineClip, WorkspaceDocument } from "@contracts/workspace";
import { eligibleAnalyzerOptimization } from "@contracts/analyzer-report";
import { automaticGraphicProblems, protectedSourceBounds } from "@contracts/automatic-graphic-protection";
import { graphicSelectionBounds } from "@contracts/graphic-selection";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { normalizeSourceVisualEvidence, type SourceVisualEvidence } from "@contracts/source-visual-evidence";
import { effectiveTimelineClips } from "@contracts/timeline-mixer";
import { applyEditOperation } from "@contracts/edit-timeline";

type Sources = Pick<WorkspaceDocument, "assets" | "analyzerReports">;
type Region = SourceVisualEvidence["regions"][number];
type Target = {
  source: Asset;
  original: EditProject;
  review: SourceVisualEvidence;
  region: Region;
  text: SourceVisualEvidence["observedText"][number];
  start: number;
  end: number;
  binding: string;
};
const hold = (reason: string) => ({ reason });
const stale = "Your edit changed. Please try again with the current timeline.";
const manual = "This change needs an explicit timeline decision.";
const overlap = "The words share an area with other content. Place the graphic manually.";
const clock = "The source time range is invalid.";

// Only a single selected recommendation quoting the exact visible words is
// eligible. Neither the generated action nor the editable Build field supplies
// replacement copy. The user sees the observed interval before confirming.
export function analyzerTextTarget(project: EditProject, sources: Sources): Target | { reason: string } {
  const handoff = eligibleAnalyzerOptimization(project.analyzerOptimization, sources.assets);
  const selection = handoff?.selection;
  if (!handoff || !selection || !Array.isArray(selection.actions) || selection.actions.length !== 1)
    return hold(manual);
  const selected = selection.actions[0];
  const reports = sources.analyzerReports?.filter(r => r.assetId === handoff.assetId &&
    r.platform === project.platform && r.platform === selection.platform);
  const report = reports?.length === 1 ? reports[0] : undefined;
  const source = sources.assets.find(a => a.id === handoff.assetId);
  if (!selected || !source || source.kind !== "video" || source.status !== "ready" ||
      !source.width || !source.height || !Number.isFinite(source.width) || !Number.isFinite(source.height) ||
      source.width <= 0 || source.height <= 0 || !source.duration || source.duration !== handoff.sourceDuration ||
      !report || report.duration !== source.duration || !selection.recordId ||
      report.result.provenance?.recordId !== selection.recordId ||
      report.result.provenance.operation !== "video-analysis") return hold(stale);
  const matches = report.result.recommendations?.filter(row => row.id === selected.id);
  const action = matches?.length === 1 ? matches[0] : undefined;
  if (!action || action.label !== selected.label || action.action !== selected.action ||
      action.start !== selected.start || action.end !== selected.end ||
      !(0 <= action.start && action.start < action.end && action.end <= source.duration)) return hold(stale);
  const raw = report.result.review?.visualProtection;
  const review = normalizeSourceVisualEvidence(raw, source.duration);
  if (review.coverage !== "complete" || review.sourceDuration !== source.duration ||
      raw?.observedText?.length !== review.observedText.length) return hold(manual);
  const prior = project.sourceReviews?.filter(r => r.assetId === source.id) ?? [];
  if (prior.length > 1 || (prior[0] && JSON.stringify(normalizeSourceVisualEvidence(
    prior[0].visualProtection, source.duration)) !== JSON.stringify(review))) return hold(stale);

  const names = review.observedText.filter(t =>
    t.start < action.end && action.start < t.end &&
    [["'", "'"], ['"', '"'], ["“", "”"], ["‘", "’"], ["«", "»"]].some(([a, b]) =>
      action.observation.includes(a + t.text + b)));
  if (names.length !== 1) return hold(manual);
  const text = names[0];
  const region = review.regions.find(r => r.kind === "text" && r.id === text.regionId);
  if (!region || text.confidence < 0.9 || region.confidence < 0.9) return hold(manual);
  if (review.observedText.some(t => t.id !== text.id && t.start < text.end && text.start < t.end &&
      (!t.regionId || t.regionId === region.id || t.text === text.text))) return hold(overlap);
  if (Math.max(action.start, region.start) > text.start || Math.min(action.end, region.end) < text.end)
    return hold(clock);

  // One complete occurrence, including a retained, offset or sped-up passage.
  // Never clip the instruction to the surviving span or guess between copies.
  const clip = project.clips[0];
  if (project.clips.length !== 1 || clip.assetId !== source.id || clip.track !== "video" ||
      clip.graphic || clip.hidden || clip.locked || clip.fadeIn || clip.fadeOut || clip.visual ||
      clip.transitionHandle || clip.shotTransition || clip.fit === "cover" ||
      project.trackSettings?.some(row => row.soloPicture)) return hold(manual);
  const speed = clip.speed ?? 1;
  if (![clip.start, clip.duration, clip.inPoint, clip.outPoint, project.duration, speed].every(Number.isFinite) ||
      speed < 0.25 || speed > 4 || clip.start < 0 || clip.inPoint < 0 || clip.duration <= 0 ||
      clip.outPoint > source.duration || clip.start + clip.duration > project.duration + 1e-6 ||
      Math.abs(clip.inPoint + clip.duration * speed - clip.outPoint) > 1e-6 ||
      clip.inPoint > text.start || clip.outPoint < text.end) return hold(clock);
  const start = clip.start + (text.start - clip.inPoint) / speed;
  const end = clip.start + (text.end - clip.inPoint) / speed;
  if (start < 0 || end > project.duration || end <= start) return hold(clock);
  // Compare just the inputs to this decision. Playhead and asset URL refreshes
  // do not represent a new edit. The record never goes into a model payload.
  const binding = JSON.stringify([project.id, handoff, report.createdAt, action, source.id, source.size,
    source.width, source.height, review, prior, project.clips, project.trackSettings, project.duration,
    project.aspectRatio, project.frameRate, project.transcript, project.captionStyle, project.captionAppearance,
    project.revisionIndex, project.revisions.map(r => r.id)]);
  return { source, original: project, review, region, text, start, end, binding };
}

function placement(t: Target, words: string): TimelineClip | undefined {
  const { original, source, start, end, review, region } = t;
  const clip = original.clips[0];
  const picture = { width: source.width!, height: source.height! };
  const canvas = { width: 1000, height: original.aspectRatio === "9:16" ? 16000 / 9 :
    original.aspectRatio === "16:9" ? 562.5 : 1000 };
  const box = protectedSourceBounds(clip, start, region.rect, picture, canvas);
  if (!box) return;
  const x = (box.x + box.width / 2) * 100 / canvas.width;
  const y = (box.y + box.height / 2) * 100 / canvas.height;
  const protectedRegions = review.regions.filter(r =>
    r.id !== region.id && r.start < t.text.end && t.text.start < r.end
  ).map(r => protectedSourceBounds(clip, start, r.rect, picture, canvas));
  for (let size = 4; size <= 10; size += 0.5) {
    for (let padding = 1; padding <= 6; padding++) {
      const graphic = normalizeGraphic({ kind: "callout", text: words, animation: "none", cornerRadius: 0,
        color: "#FFFFFF", background: "#102B24", x, y, size, padding });
      if (!graphic || graphic.text !== words) return;
      const candidate: TimelineClip = { id: "preview", track: "overlay", locked: false, label: words,
        color: graphic.background, graphic, start, duration: end - start, inPoint: 0, outPoint: end - start };
      const paint = graphicSelectionBounds(candidate, start, canvas.width, canvas.height);
      if (!paint || paint.x > box.x - 2 || paint.y > box.y - 2 ||
          paint.x + paint.width < box.x + box.width + 2 || paint.y + paint.height < box.y + box.height + 2 ||
          paint.x < 0 || paint.y < 0 || paint.x + paint.width > canvas.width ||
          paint.y + paint.height > canvas.height) continue;
      if (protectedRegions.some(r => !r || (r.x < paint.x + paint.width && r.y < paint.y + paint.height &&
          paint.x < r.x + r.width && paint.y < r.y + r.height))) continue;
      return candidate;
    }
  }
}

export function previewAnalyzerCorrection(t: Target, words: string) {
  if (typeof words !== "string" || !words.trim() || words !== words.trim() || words.length > 80 ||
      words === t.text.text || /[\p{C}\p{Zl}\p{Zp}]/u.test(words)) return hold(manual);
  const candidate = placement(t, words);
  if (!candidate) return hold(manual);
  const project = { ...t.original, sourceReviews: [{
    assetId: t.source.id, reviewedAt: "", summary: "", moments: [], captions: "unknown" as const,
    captionNote: "", audio: "unknown" as const, audioNote: "", visualProtection: t.review,
  }] };
  // Explicit region set for this one locally constructed operation only. No
  // request parsing or generalized exception for the rest of the model plan.
  const issues = automaticGraphicProblems(project, candidate, [t.source], "replace", () => {},
    new Set([t.source.id + ":" + t.region.id]));
  if (issues.length)
    return hold(manual);
  return { candidate };
}

// A high-confidence review can still put a plate above the real letters.
// Veto blank, moving and continuing labels. This is a sampled consistency
// check, not OCR. The person must still inspect the preview before applying.
export type LabelSamples = {
  binding: string;
  frames: { at: number; width: number; gray: Uint8Array }[];
};
export function labelTimes(t: Target) {
  const { start, end } = t.text;
  const times = [start + 0.05, (start + end) / 2, end - 0.05];
  if (start > 0) times.unshift(Math.max(0, start - 0.07));
  if (end < t.source.duration!) times.push(Math.min(end + 0.07, t.source.duration! - 0.002));
  return times;
}

export function stableLabel(t: Target, samples: LabelSamples) {
  const times = labelTimes(t);
  if (!samples || t.binding !== samples.binding || samples.frames.length !== times.length ||
      t.text.end - t.text.start < 0.5) return false;
  const { width, gray: first } = samples.frames[0];
  const height = first.length / width;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 6) return false;
  const inside = (n: number) => n >= t.text.start && n < t.text.end;
  const mid = samples.frames[t.text.start > 0 ? 2 : 1].gray;
  let previous = -Infinity;
  for (const [i, frame] of samples.frames.entries()) {
    if (!Number.isFinite(frame.at) || frame.at <= previous || frame.at < 0 ||
        Math.abs(frame.at - times[i]) > 0.05 || inside(frame.at) !== inside(times[i]) ||
        frame.width !== width || frame.gray.length !== first.length) return false;
    previous = frame.at;
    let edges = 0, delta = 0;
    const inset = Math.max(1, Math.floor(height * 0.15));
    for (let y = inset; y < height - inset; y++) {
      let transitions = 0;
      for (let x = 1; x < width; x++) {
        const k = y * width + x;
        if (Math.abs(frame.gray[k] - frame.gray[k - 1]) >= 40) transitions++;
        delta += Math.abs(frame.gray[k] - mid[k]);
      }
      if (transitions >= Math.max(5, width * 0.08)) edges++;
    }
    const change = delta / ((width - 1) * (height - 2 * inset));
    if (inside(frame.at) ? (edges < Math.max(2, height * 0.12) || change > 9) : change < 18)
      return false;
  }
  return true;
}

export async function inspectLabel(t: Target, signal: AbortSignal): Promise<LabelSamples> {
  const { timelineThumbnails } = await import("./timeline-media");
  signal.throwIfAborted();
  // Confirmation needs a fresh read of this exact source. The decorative
  // filmstrip cache retains a failed seek for a minute, even on a reopen.
  const frames = await timelineThumbnails(t.source, labelTimes(t), signal, "confirm-label");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const samples: LabelSamples = { binding: t.binding, frames: [] };
  if (!ctx) return samples;
  const r = t.region.rect;
  for (const frame of frames) {
    signal.throwIfAborted();
    const image = new Image();
    image.src = frame.url;
    await image.decode();
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    ctx.drawImage(image, 0, 0);
    const width = Math.floor(r.width * canvas.width);
    const pixels = ctx.getImageData(Math.floor(r.x * canvas.width), Math.floor(r.y * canvas.height),
      width, Math.floor(r.height * canvas.height)).data;
    const gray = new Uint8Array(pixels.length / 4);
    for (let i = 0; i < gray.length; i++)
      gray[i] = Math.round(pixels[4 * i] * 0.299 + pixels[4 * i + 1] * 0.587 + pixels[4 * i + 2] * 0.114);
    samples.frames.push({ at: frame.sourceTime, width, gray });
  }
  return samples;
}

/** A closure held only while the confirmation view is open. Re-resolve the
 * source and recalculate placement in the editor's existing commit transaction. */
export function confirmAnalyzerCorrection(target: Target, words: string, id: string, samples: LabelSamples) {
  if (!stableLabel(target, samples)) throw new Error(manual);
  const preview = previewAnalyzerCorrection(target, words);
  if ("reason" in preview) throw new Error(preview.reason);
  const binding = target.binding;
  const expected = JSON.stringify(preview.candidate);
  let used = false;
  return (project: EditProject, sources: Sources) => {
    if (used || !id || project.clips.some(c => c.id === id) || project.proposedChanges.some(c => c.id === id))
      throw new Error(stale);
    used = true;
    const current = analyzerTextTarget(project, sources);
    if ("reason" in current || current.binding !== binding || !stableLabel(current, samples)) throw new Error(stale);
    const checked = previewAnalyzerCorrection(current, words);
    if ("reason" in checked || JSON.stringify(checked.candidate) !== expected) throw new Error(stale);
    const edited = applyEditOperation(project, {
      id, label: words, type: "graphic", status: "proposed", intensity: "balanced",
      confidence: 1, start: current.start, end: current.end, targetClipIds: [],
      parameters: { graphicMode: "create", graphic: checked.candidate.graphic }, reason: words,
    });
    const inserted = effectiveTimelineClips(edited).find(c => c.id === id);
    if (!inserted || inserted.hidden || JSON.stringify(inserted.graphic) !== JSON.stringify(checked.candidate.graphic))
      throw new Error(stale);
    return { ...project, clips: [...project.clips, edited.clips.at(-1)!] };
  };
}
