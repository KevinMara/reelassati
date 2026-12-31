import type { SourceEvidence } from "../contracts/edit-decision-evidence";
import { STILL_COUNT } from "../contracts/planning-footage";
import { isPrimaryFootage } from "../contracts/timeline-layers";
import type { EditProject, Asset } from "../contracts/workspace";

// Untrusted resemblance measurements can only point back to already
// admitted pictures. Never forward a client description or infer sound,
// mechanism, speed, exact event times or authority to remove a passage.
export function sampledReplay(
  project: EditProject,
  assets: readonly Asset[],
  evidence: SourceEvidence[],
  raw: unknown
) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      project.clips.length !== 1 || evidence.length !== 1 ||
      project.transcript.length || project.sourceSpeech?.some(s => s.segments?.length) ||
      project.sourceReviews?.length || project.trackSettings?.length ||
      project.analyzerOptimization || project.editStyleTemplate || project.referenceStyleBrief ||
      project.proposedChanges?.length || project.storyBeats?.length) return;
  const [clip] = project.clips, [source] = evidence;
  const asset = assets.find(a => a.id === clip.assetId);
  if (!clip.assetId || clip.track !== "video" || !isPrimaryFootage(clip) ||
      clip.graphic || clip.hidden || clip.locked || clip.groupId || clip.linkId ||
      clip.shotTransition || clip.transitionHandle || clip.visual || clip.fit === "cover" ||
      clip.start !== 0 || clip.inPoint !== 0 || (clip.speed ?? 1) !== 1 ||
      clip.outPoint !== clip.duration || clip.duration !== project.duration ||
      !asset || asset.kind !== "video" || asset.status !== "ready" ||
      asset.duration !== clip.duration || !(clip.duration > 0 && clip.duration <= 26) ||
      source.input !== "stills" || source.assetId !== clip.assetId ||
      source.times?.length !== STILL_COUNT) return;
  const times = source.times;
  const { clipId, earlier, later, resembles } = raw as Record<string, unknown>;
  if (clipId !== clip.id || !Array.isArray(earlier) || ![2, 4, 6].includes(earlier.length) ||
      !Array.isArray(later) || later.length !== 6) return;
  const clocks = [...earlier, ...later];
  if (times[0] > 0.1 || clip.duration - times[STILL_COUNT - 1] > 0.25 ||
      times.some((t, i) => !Number.isFinite(t) || t < 0 || t >= clip.duration ||
        (i > 0 && (t <= times[i - 1] || t - times[i - 1] > 1.5))) ||
      clocks.some((t, i) => !times.includes(t) || (i > 0 && t <= clocks[i - 1])) ||
      later[5] !== times[STILL_COUNT - 1]) return;
  const a = earlier.map(t => times.indexOf(t)), b = later.map(t => times.indexOf(t));
  if (a[a.length - 1] + 1 !== b[0]) return;
  if (a.length === 2) {
    if (![null, later[1], later[2], later[4]].includes(resembles) ||
        a[0] !== 0 || b[0] < 3 || b[0] >= STILL_COUNT / 2 || b[1] < b[0] + 2 ||
        b[1] + 1 !== b[2] || b[3] + 1 !== b[4] || b[4] + 1 >= b[5]) return;
    return {
      clipId,
      earlier: { setup: earlier[0], briefChange: earlier[1], resembles },
      later: { changedMark: later[0], intermediate: later[1], heldView: later.slice(2, 4),
        possibleReturn: later[4], tail: later[5] },
      comparison: "Client-reported similar views under different edge markings at sampled seconds. " +
        (resembles === null ? "The brief change has no clear phase match. " : "Check the possible visual match. ") +
        "Verify the pictured labels for a replay or distinct operations. Earlier steps may be unsampled. " +
        "Preserve prerequisites and check direction separately in each passage. " +
        "Do not copy motion order, speed, sound or cut timing between them.",
    };
  }
  if (a[a.length - 2] + 1 !== a[a.length - 1] || b[2] + 1 !== b[3]) return;
  const longView = { card: later[0], setup: later[1], intermediate: later[2],
    similarState: later.slice(3, 5), tail: later[5] };
  if (a.length === 6) {
    if (a[1] + 1 !== a[2] || a[2] + 1 !== a[3] || b[5] - b[1] < 4) return;
    return {
      clipId,
      first: { card: earlier[0], opening: earlier[1], end: earlier[2] },
      earlier: { card: earlier[3], similarState: earlier.slice(4) },
      later: longView,
      comparison: "Client-reported visual resemblance at sampled seconds. The first pair resembles the later setup and end. The middle passage only shows a similar changed view after its card. Its lead-in is unsampled. Check the pictured cards for replay versus distinct steps. Preserve prerequisites and return. Do not assume duplication, speed or exact action, sound or cut timing.",
    };
  }
  if (b[5] - b[1] <= a[3] - a[1]) return;
  return {
    clipId,
    earlier: { card: earlier[0], setup: earlier[1], similarState: earlier.slice(2) },
    later: longView,
    comparison: "Client-reported visual resemblance at sampled timeline seconds. Compare the pictured cards and following views for a possible replay or distinct operations. Verify any speed label in the image. Keep prerequisites, the order of changes and the return clear. Samples alone establish neither duplication nor exact movement, sound or cut timing.",
  };
}
