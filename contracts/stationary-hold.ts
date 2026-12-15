import { isMeasuredSourceSilence } from "./analyzer-speech";
import type { SourceEvidence } from "./edit-decision-evidence";
import type { EditProject } from "./workspace";

export type StationaryHold = { clipId: string; start: number; end: number };
type Placement = {
  clipIndex: number;
  start: number;
  end: number;
  sourceStart: number;
  sourceEnd: number;
};

// Only uncut, consecutive, full-source placements on a fresh timeline.
// A held state has to be legible on BOTH sides of the redundant shot.
export function stationaryWindows(project: EditProject) {
  const { clips, sourceSpeech } = project;
  const windows: { index: number; hold: StationaryHold }[] = [];
  if (
    clips.length < 3 ||
    clips.length > 6 ||
    new Set(clips.map(c => c.id)).size !== clips.length ||
    new Set(clips.map(c => c.assetId)).size !== clips.length ||
    !Array.isArray(sourceSpeech) ||
    project.transcript.length ||
    project.trackSettings?.length ||
    project.proposedChanges?.length ||
    project.storyBeats?.length ||
    project.sourceReviews?.length ||
    project.analyzerOptimization ||
    project.editStyleTemplate ||
    project.referenceStyleBrief?.trim() ||
    project.lastCommand?.trim() ||
    !Number.isFinite(project.duration) ||
    clips.some(
      (c, i) =>
        !c.id ||
        !c.assetId ||
        c.track !== "video" ||
        c.locked ||
        c.hidden ||
        c.muted ||
        c.groupId ||
        c.linkId ||
        c.graphic ||
        c.shotTransition ||
        c.transitionHandle ||
        c.visual ||
        c.audioMix ||
        c.fadeIn ||
        c.fadeOut ||
        (c.speed ?? 1) !== 1 ||
        (c.volume ?? 1) !== 1 ||
        c.inPoint !== 0 ||
        c.outPoint !== c.duration ||
        !Number.isFinite(c.start) ||
        !Number.isFinite(c.duration) ||
        c.duration < 1.2 ||
        (i === 0 && c.start !== 0) ||
        Math.abs(
          c.start + c.duration - (clips[i + 1]?.start ?? project.duration)
        ) > 1e-6
    )
  )
    return windows;
  const silent = clips.map(c => {
    const rows = sourceSpeech.filter(s => s?.assetId === c.assetId);
    return rows.length === 1 &&
      !rows[0].localRecognition &&
      isMeasuredSourceSilence(rows[0], c.assetId!, c.duration)
      ? rows[0].provenance?.recordId
      : undefined;
  });
  for (let i = 1; i < clips.length - 1; i++) {
    const c = clips[i];
    const ids = silent.slice(i - 1, i + 2);
    if (
      c.duration < 2 ||
      c.duration > 6 ||
      !ids.every(Boolean) ||
      new Set(ids).size < 3
    )
      continue;
    windows.push({
      index: i,
      hold: {
        clipId: c.id,
        start: Math.round((c.start + 0.1) * 1e6) / 1e6,
        end: clips[i + 1].start,
      },
    });
  }
  return windows;
}

export function sampledAcross(times: number[] | undefined, duration: number) {
  return (
    !!times &&
    times.length >= 3 &&
    times.length <= 18 &&
    times.every(t => Number.isFinite(t) && t >= 0 && t < duration) &&
    times.some(t => t <= 0.2) &&
    times.some(t => t >= duration - 0.25) &&
    times.some(t => t >= duration * 0.2 && t <= duration * 0.8)
  );
}

// Never accept a cut instruction, a free-form reason or a permission from
// the browser. Rebuild the option from the checked packet and registrations.
export function plannerStationaryHold(
  project: EditProject,
  packet: SourceEvidence[],
  placements: Placement[],
  raw: unknown
) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const reported = raw as Record<string, unknown>;
  const match = stationaryWindows(project).find(
    ({ hold }) =>
      hold.clipId === reported.clipId &&
      hold.start === reported.start &&
      hold.end === reported.end
  );
  if (!match) return;
  const { index, hold } = match;
  for (let i = index - 1; i <= index + 1; i++) {
    const c = project.clips[i];
    const entries = packet.filter(e => e.assetId === c.assetId);
    if (
      entries.length !== 1 ||
      entries[0].input !== "stills" ||
      !sampledAcross(entries[0].times, c.duration) ||
      !placements.some(
        p =>
          p.clipIndex === i &&
          p.start === c.start &&
          p.end === c.start + c.duration &&
          p.sourceStart === 0 &&
          p.sourceEnd === c.duration
      )
    )
      return;
  }
  return {
    clipId: hold.clipId,
    alternative: {
      type: "silence",
      start: hold.start,
      end: hold.end,
      targetClipIds: [hold.clipId],
    },
    evidence:
      "Client reports stable decoded pictures through this shot and the following opening, with matching samples on both sides and separate all-channel silence checks. Intent is unknown.",
    compare:
      "Confirm the same already legible state across both joins in the pictures. Compare keeping the pause with removing just this repeated middle. Prefer the tighter version only if redundant. Preserve reading time, questions, countdowns, suspense, deliberate waits and uncertainty. If choosing this option use exactly that range as the only time removal. Keep all other times on the original timeline, including any full-film score and later cues.",
  };
}
