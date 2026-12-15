import type { SourceEvidence } from "./edit-decision-evidence";
import { buildEditorialSpeechEvidence } from "./editorial-evidence";
import { LOCAL_SPEECH_MODEL } from "./local-speech-model";
import type { EditProject } from "./workspace";

export type AnswerHold = {
  assetId: string;
  clipId: string;
  recordId: string;
  questionEnd: number;
  replyStart: number;
  start: number;
  end: number;
};

// Offer one comparison on an unaltered opening placement. No removed words,
// performance claims or permission to ripple follow from an ASR gap.
export function answerWindow(project: EditProject): AnswerHold | undefined {
  const shot = project.clips[0];
  if (
    !shot?.assetId ||
    !shot.id ||
    project.clips.length > 2 ||
    project.storyBeats?.length ||
    project.analyzerOptimization ||
    project.referenceStyleBrief?.trim() ||
    project.editStyleTemplate ||
    project.proposedChanges?.length ||
    project.lastCommand?.trim() ||
    shot.start !== 0 ||
    shot.inPoint !== 0 ||
    !Number.isFinite(shot.duration) ||
    Math.abs(shot.outPoint - shot.duration) > 0.001 ||
    project.clips.some(
      c =>
        c.assetId !== shot.assetId ||
        c.track !== "video" ||
        c.hidden ||
        c.muted ||
        c.locked ||
        c.visual ||
        c.linkId ||
        c.groupId ||
        c.graphic ||
        c.shotTransition ||
        c.transitionHandle ||
        c.audioMix ||
        c.fadeIn ||
        c.fadeOut ||
        (c.speed ?? 1) !== 1 ||
        (c.volume ?? 1) <= 0 ||
        ![c.start, c.duration, c.inPoint, c.outPoint].every(Number.isFinite)
    )
  )
    return;
  const second = project.clips[1];
  if (
    second &&
    (second.start !== shot.duration || second.inPoint <= shot.outPoint)
  )
    return;
  const sources = project.sourceSpeech?.filter(s => s.assetId === shot.assetId);
  const source = sources?.[0],
    receipt = source?.provenance;
  if (
    sources?.length !== 1 ||
    source?.range ||
    !receipt?.recordId ||
    receipt.operation !== "transcription" ||
    receipt.origin !== "ai-assisted" ||
    receipt.provider !== "Local browser" ||
    receipt.model !== LOCAL_SPEECH_MODEL.id ||
    (receipt.humanReview && receipt.humanReview.status !== "not-reviewed")
  )
    return;
  const segments = buildEditorialSpeechEvidence(project).filter(
    s => s.clipId === shot.id
  );
  const index = segments.findIndex(s => /[?？]\s*$/u.test(s.text));
  if (index < 0 || index > 4) return;
  const q = segments[index],
    a = segments[index + 1];
  if (
    !a ||
    q.partial ||
    a.partial ||
    !q.words.length ||
    a.words.length < 3 ||
    (q.speaker && a.speaker && q.speaker !== a.speaker) ||
    a.start - q.end < 1.65 ||
    a.start - q.end > 4.5 ||
    !(
      q.end > 1.6 &&
      q.end < 15 &&
      a.end > a.start + 0.65 &&
      a.end <= shot.duration
    ) ||
    q.sourceEnd !== q.end ||
    a.sourceStart !== a.start ||
    Math.abs(q.words.at(-1)!.end - q.end) > 0.02 ||
    Math.abs(a.words[0].start - a.start) > 0.02 ||
    segments.some(
      s => s !== q && s !== a && s.start < a.start && s.end > q.end
    ) ||
    project.transcript.some(
      s => s.emphasis || (s.start < a.start - 0.05 && s.end > q.end + 0.05)
    )
  )
    return;
  const notes =
    project.sourceReviews?.filter(r => r.assetId === shot.assetId) ?? [];
  if (
    notes.some(
      r =>
        r.audio === "absent" ||
        r.moments?.some(m => m.start < a.start && m.end > q.end) ||
        r.visualProtection?.observedText?.some(
          t => t.start > q.end - 0.6 && t.start < a.start
        ) ||
        r.observations?.some(o => o.start < a.start && o.end > q.end)
    )
  )
    return;
  const context = [
    ...segments.slice(0, index + 2).map(s => s.text),
    ...notes.flatMap(r => [r.summary, r.audioNote]),
  ].join(" ");
  if (
    /\b(?:wait|guess|reaction|punchline|laugh|suspense|think|pause|quiz|countdown|seconds|reveal|timer|indovina|aspetta|pausa|pensa|secondi|risata|reazione|adivina|espera|devine|attends)\b/iu.test(
      context
    )
  )
    return;
  return {
    assetId: shot.assetId,
    clipId: shot.id,
    recordId: receipt.recordId,
    questionEnd: q.end,
    replyStart: a.start,
    start: Math.ceil((q.end + 0.49) * 1000) / 1000,
    end: Math.floor((a.start - 0.41) * 1000) / 1000,
  };
}

// Rebuild every clock from this request's own speech and active occurrence.
// No free text, client instruction or unchecked time is sent to the planner.
export function plannerAnswerHold(
  project: EditProject,
  packet: SourceEvidence[],
  raw: unknown
) {
  if (
    !Array.isArray(raw) ||
    raw.length !== 1 ||
    !raw[0] ||
    typeof raw[0] !== "object"
  )
    return;
  const h = answerWindow(project);
  if (
    !h ||
    Object.entries(h).some(([key, val]) => raw[0][key] !== val) ||
    !packet.some(
      m =>
        m.assetId === h.assetId &&
        (m.input === "original" ||
          (m.input === "stills" &&
            m.times?.some(t => t >= 0 && t < h.replyStart)))
    )
  )
    return;
  return {
    clipId: h.clipId,
    questionEnd: h.questionEnd,
    replyStart: h.replyStart,
    alternative: { type: "silence", start: h.start, end: h.end },
    evidence:
      "Client reports low waveform peaks and stable decoded frames through this inner hold. This does not identify a speaker, an empty frame or intent.",
    compare:
      "Compare keeping the question pause with removing just the measured middle. Prefer the tighter answer on an already legible, stationary explanatory card. Keep any reaction, deliberate thinking time, joke, reading, suspense or uncertainty. Do not combine with another cut on this pause. Preserve the reply and time all other operations on the supplied clock.",
  };
}
