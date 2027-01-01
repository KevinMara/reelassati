import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import {
  exactCommand,
  exactProblems,
  type LiteralBrief,
} from "@contracts/literal-command";
import {
  effectiveTimelineClips,
  timelineTrackGain,
} from "@contracts/timeline-mixer";
import {
  graphicFontSupports,
  normalizeGraphic,
} from "@contracts/motion-graphics";
import { nativeGraphicTemplate } from "@contracts/native-graphics";
import { audioBaseVolume } from "@contracts/audio-mix";
import { compareTimelineLayers } from "./timeline-lanes";
import { groupedGradeAudio } from "./render-grade-audio";

export type LocalLiteral =
  | { kind: "label"; id: string; text: string }
  | { kind: "volume"; id: string; volume: number }
  | { kind: "caption"; text: string; start: number; end: number };

export function literalSummary(
  edit: LocalLiteral,
  ui: (key: string) => string
) {
  switch (edit.kind) {
    case "volume":
      return ui("Gain") + " · " + Number((edit.volume * 100).toFixed(2)) + "%";
    case "label":
      return ui("Title") + " · " + edit.text;
    case "caption":
      return ui("Add captions") + " · " + edit.start + "–" + edit.end + " s";
  }
}

function titleCanChange(clip: TimelineClip, text: string) {
  const g = clip.graphic;
  if (
    !g ||
    !["text", "callout"].includes(g.kind) ||
    !g.text.trim() ||
    text === g.text
  )
    return false;
  if (
    g.native &&
    !nativeGraphicTemplate(g.native.id)?.controls.some(
      c => c.type === "text" && (c.textSlot ?? 0) === 0
    )
  )
    return false;
  const next = { ...g, text };
  if (g.fontId && !g.native && !graphicFontSupports(g.fontId, next))
    return false;
  // A legacy template may retain its text in another control. Never
  // approve a change the authoritative save would discard or rewrite.
  return normalizeGraphic(next)?.text === text;
}

type Outcome =
  { edit: LocalLiteral; problem?: never } | { edit?: never; problem: string };
export function literalTarget(
  project: EditProject,
  assets: readonly Asset[],
  brief: LiteralBrief
): Outcome | undefined {
  const command = exactCommand(brief);
  if (!command) return;
  const invalid = { problem: exactProblems[command.kind] };
  const ids = brief.selectedClipIds ?? [];
  if (brief.ranges?.length || !Number.isFinite(project.duration))
    return invalid;
  if (
    command.kind !== "volume" &&
    (!command.text.trim() ||
      command.text.trim() !== command.text ||
      command.text.length > 500 ||
      /\p{Cs}/u.test(command.text))
  )
    return invalid;
  if (command.kind === "caption") {
    const range = command.range ?? brief.range;
    if (
      ids.length ||
      !range ||
      (brief.range &&
        (brief.range.start !== range.start || brief.range.end !== range.end))
    )
      return invalid;
    const { start, end } = range;
    if (
      !(
        Number.isFinite(start) &&
        start >= 0 &&
        end <= project.duration &&
        end - start + 1e-8 >= 1 / (project.frameRate ?? 30)
      ) ||
      project.transcript.some(row => row.start < end && row.end > start) ||
      project.clips.some(
        c =>
          c.track === "captions" &&
          c.start < end &&
          c.start + c.duration > start
      )
    )
      return invalid;
    return { edit: { kind: "caption", text: command.text, start, end } };
  }
  if (ids.length !== 1 || brief.range) return invalid;
  const active = effectiveTimelineClips(project);
  const hits = active.filter(c => c.id === ids[0]);
  const c = hits[0];
  if (
    hits.length !== 1 ||
    c.locked ||
    c.hidden ||
    c.transitionHandle ||
    c.shotTransition ||
    c.replacementLink ||
    c.groupId ||
    c.linkId ||
    !(
      c.duration > 0 &&
      c.start >= 0 &&
      c.start + c.duration <= project.duration + 1e-6
    )
  )
    return invalid;
  if (command.kind === "label")
    return titleCanChange(c, command.text)
      ? { edit: { ...command, id: c.id } }
      : invalid;
  if (
    command.volume < 0 ||
    command.volume > 2 ||
    c.graphic ||
    c.track === "captions" ||
    c.muted ||
    !timelineTrackGain(project, c) ||
    !c.assetId ||
    !assets.some(
      a =>
        a.id === c.assetId &&
        a.status === "ready" &&
        (a.kind === "audio" || a.kind === "video")
    )
  )
    return invalid;
  // Clip gain is independent of track gain and envelope automation.
  // Never apply it to just one fragment of a continuous linked soundtrack.
  const groups = groupedGradeAudio(
    project,
    active
      .filter(a => a.track !== "captions" && !a.graphic)
      .sort(compareTimelineLayers)
  );
  if ([...groups.members.values()].some(m => m.length > 1 && m.includes(c.id)))
    return invalid;
  return { edit: { ...command, id: c.id } };
}

/** A local queue item has no remote retry. Bind the small, relevant part
 * of the edit, not unrelated conversation history or source file bytes. */
export async function literalBinding(project: EditProject, edit: LocalLiteral) {
  const anchors =
    edit.kind === "caption"
      ? project.clips.filter(
          c => c.start < edit.end && c.start + c.duration > edit.start
        )
      : project.clips.filter(c => c.id === edit.id);
  const payload = JSON.stringify([
    project.id,
    edit,
    anchors.map(c => [
      c.id,
      c.assetId,
      c.track,
      c.lane,
      c.start,
      c.duration,
      c.inPoint,
      c.outPoint,
      c.speed,
      edit.kind === "volume"
        ? [audioBaseVolume(c), timelineTrackGain(project, c)]
        : null,
      edit.kind === "label"
        ? [
            c.graphic?.kind,
            c.graphic?.native?.id,
            c.graphic?.text,
            c.graphic?.fontId,
          ]
        : null,
    ]),
  ]);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(payload)
  );
  return Array.from(new Uint8Array(digest), n =>
    n.toString(16).padStart(2, "0")
  ).join("");
}

export function changeLiteral(
  project: EditProject,
  assets: readonly Asset[],
  brief: LiteralBrief,
  edit: LocalLiteral,
  requestId: string
): EditProject {
  const checked = literalTarget(project, assets, brief);
  if (!checked?.edit || JSON.stringify(checked.edit) !== JSON.stringify(edit))
    throw new Error(
      checked?.problem ??
        "Your edit changed. Please try again with the current timeline."
    );
  if (edit.kind === "caption") {
    const id = "reel-caption-" + requestId;
    if (project.transcript.some(c => c.id === id))
      throw new Error(exactProblems.caption);
    return {
      ...project,
      transcriptProvenance: undefined,
      transcript: [
        ...project.transcript,
        { id, text: edit.text, start: edit.start, end: edit.end },
      ].sort((a, b) => a.start - b.start),
    };
  }
  return {
    ...project,
    clips: project.clips.map(c =>
      c.id !== edit.id
        ? c
        : edit.kind === "volume"
          ? { ...c, volume: edit.volume }
          : {
              ...c,
              graphic: { ...c.graphic!, text: edit.text },
              label: c.label === c.graphic!.text ? edit.text : c.label,
            }
    ),
  };
}
