import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { audioBaseVolume, audioEnvelopeAt, MAX_AUDIO_GAIN_KEYS, normalizeAudioMix } from "@contracts/audio-mix";
import { effectiveTimelineClips, timelineTrackGain } from "@contracts/timeline-mixer";
import { compareTimelineLayers } from "./timeline-lanes";
import { readSelectionRanges } from "@contracts/editor-selection-ranges";
import { rejectMute, type MuteRange } from "@contracts/timed-mute";
import { groupedGradeAudio } from "./render-grade-audio";

const rate = 48000;
const tick = (t: number) => Math.ceil(t * rate - 1e-7);

/** Match the inspector mute switch, leaving gains, keys and pictures in
 * place. Never silently widen a partial selection to linked grade spans. */
export function muteSelectedClips(
  project: EditProject, assets: readonly Asset[], selectedClipIds: readonly string[]
): EditProject {
  const selected = new Set(selectedClipIds);
  const clips = project.clips.filter(c => selected.has(c.id));
  if (!selected.size || selected.size !== clips.length ||
      new Set(clips.map(c => c.id)).size !== clips.length) return rejectMute();
  const ready = new Set(assets.filter(a => a.status === "ready" &&
    (a.kind === "audio" || a.kind === "video")).map(a => a.id));
  if (clips.every(c => c.muted) || clips.some(c =>
    c.locked || c.graphic || c.track === "captions" || c.transitionHandle || c.replacementLink ||
    !c.assetId || !ready.has(c.assetId))) return rejectMute();
  const { members } = groupedGradeAudio(project, effectiveTimelineClips(project)
    .filter(c => c.track !== "captions" && !c.graphic).sort(compareTimelineLayers));
  for (const group of members.values()) {
    if (group.some(id => selected.has(id)) && group.some(id => !selected.has(id))) return rejectMute();
  }
  return {
    ...project,
    clips: project.clips.map(c => selected.has(c.id) ? { ...c, muted: true } : c),
  };
}

function attenuate(clip: TimelineClip, range: MuteRange) {
  const speed = clip.speed ?? 1;
  if (![clip.start, clip.duration, clip.inPoint, clip.outPoint, speed].every(Number.isFinite) ||
      clip.start < 0 || clip.inPoint < 0 || clip.outPoint > 86400 ||
      speed < .25 || speed > 4 || !(clip.duration > 0) ||
      Math.abs(clip.inPoint + speed * clip.duration - clip.outPoint) > .001) return rejectMute();
  const delay = Math.round(clip.start * rate);
  const a = Math.max(0, tick(range.start) - delay);
  const b = Math.min(tick(range.end), Math.round((clip.start + clip.duration) * rate)) - delay;
  if (a >= b) return;
  const mix = normalizeAudioMix(clip.audioMix);
  // One microsecond is the envelope's storage precision. Place the two
  // corners between consecutive 48 kHz samples even at quarter speed.
  // Keep the discontinuities a whole microsecond away from sample times.
  // FFmpeg can evaluate e.g. 7.99 as 7.989999999999999, inside a ramp.
  const source = (n: number) => Math.max(0,
    Math.floor((clip.inPoint + (n / rate) * speed) * 1e6) - 1
  );
  const from = source(a), to = Math.min(source(b), 86400e6);
  if (to <= from + 1) return rejectMute();
  const left = (from - 1) / 1e6, right = to / 1e6;
  const keys = mix.gainKeys.filter(k => k.at < left || k.at > right);
  if (left >= 0) keys.push({ at: left, gain: audioEnvelopeAt(mix, left) });
  keys.push({ at: from / 1e6, gain: 0 }, { at: (to - 1) / 1e6, gain: 0 },
    { at: right, gain: audioEnvelopeAt(mix, right) });
  if (keys.length > MAX_AUDIO_GAIN_KEYS) return rejectMute();
  return normalizeAudioMix({ ...mix, gainKeys: keys });
}

/** Apply a literal time-only mute to audible clips. No timeline splits,
 * service calls, regenerated captions or implicit expansion of a selection. */
export function applyTimedMute(
  project: EditProject,
  assets: readonly Asset[],
  range: MuteRange,
  scope?: { range?: MuteRange; ranges?: MuteRange[]; selectedClipIds?: string[] }
): EditProject {
  const { start, end } = range;
  if (![start, end, project.duration].every(Number.isFinite) || start < 0 ||
      !(end > start) || end > Math.min(project.duration + 1e-10, 86400) || tick(start) >= tick(end)) rejectMute();
  const contains = (area: MuteRange) => start >= area.start && end <= area.end;
  if (scope?.range && !contains(scope.range)) rejectMute();
  if (scope?.ranges && !readSelectionRanges(scope.ranges)?.some(contains)) rejectMute();
  const selected = scope?.selectedClipIds?.length ? new Set(scope.selectedClipIds) : undefined;
  const ids = new Set(project.clips.map(c => c.id));
  if (ids.size !== project.clips.length || selected && [...selected].some(id => !ids.has(id))) rejectMute();
  const available = new Map(assets.map(a => [a.id, a]));
  const media = effectiveTimelineClips(project)
    .filter(c => c.track !== "captions" && !c.graphic)
    .sort(compareTimelineLayers);
  const { spans, members } = groupedGradeAudio(project, media);
  const updates = new Map<string, NonNullable<TimelineClip["audioMix"]>>();
  for (const [index, span] of spans.entries()) {
    if (!span || span.muted || audioBaseVolume(span) === 0 || timelineTrackGain(project, span) === 0 ||
        span.start + span.duration <= start || span.start >= end) continue;
    const group = members.get(index) ?? [span.id];
    if (selected && !group.some(id => selected.has(id))) continue;
    const asset = span.assetId && available.get(span.assetId);
    if (!asset || asset.status !== "ready") return rejectMute();
    if (asset.kind === "image") continue;
    if (span.locked || span.transitionHandle || span.replacementLink ||
        (selected && group.some(id => !selected.has(id)))) rejectMute();
    const mix = attenuate(span, range);
    if (mix) for (const id of group) updates.set(id, mix);
  }
  if (!updates.size) return rejectMute();
  return {
    ...project,
    clips: project.clips.map(c => updates.has(c.id)
      ? { ...c, audioMix: structuredClone(updates.get(c.id)!) } : c),
  };
}
