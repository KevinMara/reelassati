import { editorReceiptUi } from "./i18n/locales/ui-editor-receipts";
import { STYLE_AUDIO_NOTE, STYLE_AUDIO_PURPOSE } from "./i18n/locales/ui-style-audio";
import { EDITORIAL_REPAIR_NOTES } from "@contracts/editorial-repair-notes";
import { PAUSE_HELD, SPEECH_TRIM_HELD, STORY_CUT_HELD, VISUAL_PAUSE_HELD } from "@contracts/editor-errors";
import type { AutonomousGraphicReview } from "./autonomous-execution";
import type { EditOperation, EditProject } from "@contracts/workspace";
import type { EditorChatMessage } from "@contracts/editor-chat";
import type { EditorialCoverageReview } from "@contracts/editorial-coverage";
import type { EditorialStockReview } from "@contracts/editorial-stock";
import type { StyleCaptionAdjustment } from "./style-caption-transfer";

/** The server may withdraw a graphic before the client preflight sees it. Its
 * omission still belongs to the saved result, even when every remaining step
 * executes successfully. Deduplicate by operation, never by model-written text. */
export function autonomousReceiptReview(
  local: AutonomousGraphicReview,
  withdrawn: AutonomousGraphicReview["omitted"] = [],
  omittedSounds: AutonomousGraphicReview["omittedSounds"] = []
): AutonomousGraphicReview {
  const omitted = new Map(
    withdrawn.map(decision => [decision.operationId, decision])
  );
  for (const decision of local.omitted) {
    const previous = omitted.get(decision.operationId);
    omitted.set(decision.operationId, {
      ...decision,
      issues: [
        ...new Map(
          [...(previous?.issues ?? []), ...decision.issues].map(issue => [
            issue.reason,
            issue,
          ])
        ).values(),
      ],
    });
  }
  const sounds = new Map([...omittedSounds, ...(local.omittedSounds ?? [])].map(sound => [sound.operationId, sound]));
  return { ...local, omitted: [...omitted.values()], ...(sounds.size ? { omittedSounds: [...sounds.values()] } : {}) };
}

type UiText = (text: string) => string;

// Preserve the two existing activity texts as stable identifiers. The open
// dialog and restored chat both display the current language, including when
// a project was saved before translated stop messages were available.
const stopPrefix =
  "Stopped. Provider work already submitted may still finish in your Library; no further steps will start. ";
const stoppedBeforeSave = stopPrefix + "Your original timeline is intact.";
const stoppedDuringSave = stopPrefix +
  "The timeline save had already started; review your project and use Undo if needed.";

export function autonomousStopReceipt(timelineSaveStarted: boolean, ui: UiText) {
  const notice = ui(
    "Stopped. Work already submitted may still finish and appear in your Library. No further steps will start."
  );
  const timeline = timelineSaveStarted
    ? ui("The timeline save had already started. Check your project and use {undo} if needed.")
        .replace("{undo}", ui("Undo"))
    : ui("Your original timeline is intact.");
  return {
    text: timelineSaveStarted ? stoppedDuringSave : stoppedBeforeSave,
    summary: notice + " " + timeline,
  };
}

const graphicReasonKeys = {
  "role-badge-contrast": "The role text has low contrast against its badge. Choose a contrasting badge text color.",
  "unknown-source-layout": "Source layout is unverified.",
  "overlay-check-failed": "Reel could not verify every frame of the overlay.",
  "source-overlap": "Overlay would cover source content.",
  "repeated-source-text": "Overlay repeats existing text.",
  "unsupported-source-copy": "Overlay adds unsupported text.",
  "unverified-style-source": "The graphic has no verified design from the requested saved example.",
  "competing-text": "Overlays overlap.",
  "reading-time": "Not enough reading time.",
  "text-readability": "Overlay text is not readable.",
} as const;

type GraphicReason = (typeof graphicReasonKeys)[keyof typeof graphicReasonKeys];
type GraphicHold = { count: number; reason: GraphicReason };

const translatedGraphicNotices = (
  Object.values(editorReceiptUi) as Record<string, string>[]
).map(copy => {
  const [prefix, suffix] = copy["Skipped overlays: {count}."].split("{count}");
  return { prefix, suffix, copy };
});

function withGraphicHold(
  summary: string,
  hold: GraphicHold | undefined,
  ui: UiText
) {
  if (!hold) return summary;
  const count = ui("Skipped overlays: {count}.").replace(
    "{count}",
    String(hold.count)
  );
  const offer =
    hold.reason === graphicReasonKeys["repeated-source-text"]
      ? ui("Would you like to try a graphic without text?")
      : "";
  return (
    summary + "\n" + [count, ui(hold.reason), offer].filter(Boolean).join(" ")
  );
}

// Older projects store localized notices. Recognize only our own count and reason
// templates, then render the result in the current language.
function savedGraphicHold(
  notices: readonly string[] = []
): GraphicHold | undefined {
  for (const notice of notices) {
    for (const { prefix, suffix, copy } of translatedGraphicNotices) {
      if (!notice.startsWith(prefix)) continue;
      const afterPrefix = notice.slice(prefix.length);
      const digits = /^\d+/.exec(afterPrefix)?.[0];
      if (
        !digits ||
        !Number.isSafeInteger(Number(digits)) ||
        Number(digits) < 1
      )
        continue;
      const remainder = afterPrefix.slice(digits.length);
      if (!remainder.startsWith(suffix + " ")) continue;
      const reasons = remainder.slice(suffix.length + 1);
      const reason = Object.values(graphicReasonKeys).find(key => {
        const localized = copy[key];
        const matches = (text: string) =>
          reasons === text || reasons.startsWith(text + " ");
        // Older non-English builds left the readability notice in English.
        return (
          (localized && matches(localized)) ||
          (key === graphicReasonKeys["text-readability"] && matches(key))
        );
      });
      if (reason) return { count: Number(digits), reason };
    }
  }
}

/** Planning prose is never an execution receipt. Summarize the applied
 * categories and verified omissions, keeping the proposed rationale in the details. */
export function autonomousResultReceipt(
  proposedSummary: string,
  applied: ReadonlyArray<Pick<EditOperation, "type">>,
  review: AutonomousGraphicReview,
  ui: (text: string) => string,
  coverage?: EditorialCoverageReview,
  stockReview?: EditorialStockReview,
  styleCaptions?: StyleCaptionAdjustment
) {
  const reasonText = (reason: keyof typeof graphicReasonKeys) =>
    ui(graphicReasonKeys[reason]);
  const reasons = [
    ...new Set(
      review.omitted.flatMap(item => item.issues.map(issue => issue.reason))
    ),
  ];
  const skipped = ui("Skipped overlays: {count}.").replace(
    "{count}",
    String(review.omitted.length)
  );
  const details: string[] = [];
  if (styleCaptions === "adapted")
    details.push(ui("The saved font lacks some characters. The captions use a compatible font."));
  if (styleCaptions === "held")
    details.push(ui("The saved font lacks some characters. Check the caption layout before export."));
  const keptSource = Boolean(review.omittedPauses?.length || review.omittedSpeechTrims?.length ||
    review.omittedPictureCuts?.length || review.omittedRecordingChanges?.length || review.heldStoryCut);
  if (review.heldStoryCut) details.push(ui(STORY_CUT_HELD));
  if (review.omittedRecordingChanges?.length)
    details.push(ui("Kept the original sound to avoid cutting it off or masking it."));
  if (review.omittedPictureCuts?.length) details.push(ui(VISUAL_PAUSE_HELD));
  if (review.omittedPauses?.length) details.push(ui(PAUSE_HELD));
  if (review.omittedSpeechTrims?.length) details.push(ui(SPEECH_TRIM_HELD));
  if (stockReview?.omitted.length)
    details.push(
      ui(
        "Supporting shots left out: {count}. Their source timing or availability could not be verified."
      ).replace("{count}", String(stockReview.omitted.length))
    );
  if (coverage?.status === "partial")
    details.push(
      ui("Content decisions need review: {count}.").replace(
        "{count}",
        String(
          Math.max(
            1,
            coverage.scenes.filter(scene => scene.issues.length).length
          )
        )
      )
    );
  if (review.omittedSounds?.length)
    details.push(
      ui("Skipped sound cues: {count}.").replace(
        "{count}",
        String(review.omittedSounds.length)
      )
    );
  const missingActions = review.omittedSounds?.filter(item => item.missingGraphicAction) ?? [];
  if (missingActions.length)
    details.push(ui("Skipped {labels} because the expected graphic action was missing at that time.")
      .replace("{labels}", missingActions.map(item => item.label).join(", ")));
  const missingGraphicSounds = review.omittedSounds?.filter(
    item => item.missingGraphic && !item.graphicDependency && !item.missingGraphicAction
  ) ?? [];
  if (missingGraphicSounds.length)
    details.push(ui("Sound cues left out because their graphic is missing: {labels}.")
      .replace("{labels}", missingGraphicSounds.map(item => item.label).join(", ")));
  const namedSounds = (review.omittedSounds ?? []).flatMap(item => item.missingGraphic && item.graphicDependency
    ? [`${item.label} → ${item.graphicDependency.label} (${item.graphicDependency.at.toFixed(2)} s)`] : []);
  const missingGraphicCue = Boolean(missingActions.length || missingGraphicSounds.length || namedSounds.length);
  if (namedSounds.length)
    details.push(ui("No visible graphic at the sound cue: {labels}.").replace("{labels}", namedSounds.join(", ")));
  if (review.omitted.length)
    details.push(
      `${skipped} ${reasons.map(reasonText).join(" ")}`
    );
  if (review.warnings.length)
    for (const reason of new Set(
      review.warnings.flatMap(item => item.issues.map(issue => issue.reason))
    )) {
      const notice = reasonText(reason);
      if (notice && !details.some(detail => detail.includes(notice)))
        details.push(notice);
    }
  const categories: Record<EditOperation["type"], string> = {
    trim: ui("Refined the pacing and cuts."),
    split: ui("Refined the pacing and cuts."),
    move: ui("Refined the pacing and cuts."),
    delete: ui("Refined the pacing and cuts."),
    silence: ui("Refined the pacing and cuts."),
    pacing: ui("Refined the pacing and cuts."),
    style: ui("Updated the visual treatment."),
    transition: ui("Updated the visual treatment."),
    audio: ui("Updated the sound."),
    sound: ui("Updated the sound."),
    caption: ui("Updated the captions."),
    graphic: ui("Updated the graphics."),
    broll: ui("Added supporting shots."),
  };
  const appliedCategories = [
    ...new Set(applied.map(operation => categories[operation.type])),
  ].slice(0, 2);
  const partial =
    styleCaptions === "held" ||
    (styleCaptions === "adapted" && !appliedCategories.length) ||
    keptSource ||
    review.omitted.length > 0 ||
    Boolean(review.omittedSounds?.length) ||
    coverage?.status === "partial" ||
    Boolean(stockReview?.omitted.length);
  const preservedAll = coverage?.status === "accounted" && coverage.scenes.length > 0 &&
    coverage.scenes.every(scene => scene.decision === "preserve");
  const appliedSummary = appliedCategories.length
    ? appliedCategories.join(" ")
    : ui(preservedAll ? "No changes made" : "Edit saved.");
  const summary =
    !appliedCategories.length &&
    (missingGraphicCue || review.omitted.length || keptSource || styleCaptions)
      ? ui("No changes made")
      : partial
        ? [ui("Partial edit saved."), ...appliedCategories].join(" ")
        : appliedSummary;
  const firstReason = reasons[0];
  return {
    status: partial ? ("partial" as const) : ("completed" as const),
    summary: withGraphicHold(
      summary,
      firstReason
        ? {
            count: review.omitted.length,
            reason: graphicReasonKeys[firstReason],
          }
        : undefined,
      ui
    ),
    details,
    planSummary: missingGraphicCue || keptSource || styleCaptions ? "" : proposedSummary.trim(),
  };
}

/** The model can describe planned subtitles even for a preserve decision
 * with no linked caption operation. Attach the actual admission decision
 * on the planning clock, before the final timeline can ripple or be edited. */
export function captionReceiptCoverage(
  review: EditorialCoverageReview | undefined,
  blockedText: readonly Pick<EditOperation, "start" | "end">[],
  rejected: readonly Pick<EditOperation, "start" | "end">[]
): EditorialCoverageReview | undefined {
  if (!review || (!blockedText.length && !rejected.length)) return review;
  return {
    ...review,
    scenes: review.scenes.map(scene => {
      const overlaps = (op: { start: number; end: number }) =>
        op.start < scene.end && op.end > scene.start;
      if (blockedText.some(overlaps)) return { ...scene, captionHold: "layout" };
      return rejected.some(overlaps)
        ? { ...scene, captionHold: "omitted" } : scene;
    }),
  };
}

// Before per-scene holds, sampled builds stored our own localized skip step.
// Never parse model prose or infer a previous result from today's timeline.
const captionSkipSteps = new Set((Object.values(editorReceiptUi) as Record<string, string>[]).map(
  labels => labels["Automatic captions are skipped where existing text cannot be checked."]
));

/** Only the server's counted hold receipt and its matching decision are UI
 * copy. Never translate a phrase in creator text or a model explanation. */
function hasStyleAudioHold(message: EditorChatMessage) {
  const activity = message.activity;
  const text = activity?.planSummary;
  return message.role === "assistant" && activity?.kind === "auto-edit" &&
    (message.status === "completed" || message.status === "partial") &&
    text?.endsWith(STYLE_AUDIO_NOTE) &&
    /^Prepared (?:1 change|(?:[2-9]|[1-9]\d+) changes)\. $/.test(text.slice(0, -STYLE_AUDIO_NOTE.length)) &&
    activity.editorialNotes?.some(n => n.kind === "decision" && n.text === STYLE_AUDIO_NOTE);
}

export function savedEditorialNotes(message: EditorChatMessage, ui: UiText) {
  const notes = message.activity?.editorialNotes ?? message.plan?.editorialNotes;
  return hasStyleAudioHold(message)
    ? notes?.map(n => n.kind === "decision" && n.text === STYLE_AUDIO_NOTE
        ? { ...n, text: ui(STYLE_AUDIO_NOTE) } : n)
    : notes;
}

export function savedContentDecisions(message: EditorChatMessage, ui?: UiText) {
  const activity = message.activity;
  let review = activity?.editorialCoverage;
  if (ui && review && hasStyleAudioHold(message)) {
    review = { ...review, scenes: review.scenes.map(s =>
      s.purpose === STYLE_AUDIO_PURPOSE && s.reason === STYLE_AUDIO_NOTE
        ? { ...s, purpose: ui(STYLE_AUDIO_PURPOSE), reason: ui(STYLE_AUDIO_NOTE) }
        : s) };
  }
  if (!review || message.role !== "assistant" || activity?.kind !== "auto-edit" ||
      (message.status !== "partial" && message.status !== "completed") ||
      review.scenes.some(s => s.captionHold) || activity.appliedTypes?.includes("caption") ||
      !activity.steps?.some(step => captionSkipSteps.has(step))) return review;
  return captionReceiptCoverage(review, review.scenes.filter(s => s.speechIds.length), []);
}

/** Older receipts can contain a generic, English-only server fallback.
 * The localized notices already name the missing sound and its target. */
export function savedAutoEditPlan(
  message: EditorChatMessage,
  ui: (key: string) => string
): string | undefined {
  const activity = message.activity;
  if (activity?.kind !== "auto-edit") return;
  if (savedContentDecisions(message)?.scenes.some(scene => scene.captionHold)) return;
  const text = activity.planSummary || (activity.appliedTypes === undefined ? message.text : undefined);
  if (
    message.status === "partial" && activity.notices?.length && text &&
    /^Prepared \d+ changes?\. Sound cues without their planned (?:graphics|visual event) were left out\.$/.test(text.trim())
  ) return;
  if (!text) return;
  // Only the fixed server suffix is interface copy. Leave the model's
  // explanation and any user-authored text in their original language.
  const suffix = hasStyleAudioHold(message) ? STYLE_AUDIO_NOTE : EDITORIAL_REPAIR_NOTES.find(note =>
    activity.planSummary?.endsWith(" " + note)
  );
  let plan = text;
  if (suffix) {
    const prefix = text.slice(0, -suffix.length);
    // Only the exact count followed by a single fixed note is server copy.
    const count = prefix === "Prepared 1 change. " ? "1" : /^Prepared ([1-9]\d*) changes\. $/.exec(prefix)?.[1];
    const label = count && ui("Prepared changes");
    plan = label && label !== "Prepared changes"
      ? `${label} (${count}) · ${ui(suffix)}`
      : prefix + ui(suffix);
  }
  return `${ui("Edit plan")}: ${plan}`;
}

/** Older auto-edit messages persisted the proposal as their headline. Derive a
 * display-only receipt only from this project's applied operations, exact saved
 * step labels and this message's time window. Ambiguity gets a neutral receipt;
 * neither advice, other projects nor later runs can manufacture an action. */
export function persistedAutonomousReceipt(
  message: EditorChatMessage,
  project: EditProject,
  ui: (text: string) => string
): string | undefined {
  if (message.activity?.kind !== "auto-edit") return;
  if (message.status === "stopped" && message.role === "assistant") {
    if (message.text === stoppedBeforeSave || message.text === stoppedDuringSave)
      return autonomousStopReceipt(message.text === stoppedDuringSave, ui).summary;
    return;
  }
  if (!["completed", "partial"].includes(message.status ?? "")) return;
  const saved = project.editorChat?.messages.find(
    candidate =>
      candidate.id === message.id && candidate.createdAt === message.createdAt
  );
  const start = Date.parse(message.createdAt);
  if (!saved || !Number.isFinite(start))
    return message.status === "partial"
      ? ui("Partial edit saved.")
      : ui("Edit saved.");
  const hold = savedGraphicHold(saved.activity?.notices);
  const completeSummary = (summary: string) =>
    saved.status === "partial" ||
    saved.activity?.editorialCoverage?.status === "partial" ||
    hold
      ? withGraphicHold(
          [
            ui("Partial edit saved."),
            summary === ui("Edit saved.") ? "" : summary,
          ]
            .filter(Boolean)
            .join(" "),
          hold,
          ui
        )
      : summary;
  if (
    (saved.status === "partial" || hold) &&
    saved.activity?.appliedTypes?.length === 0
  )
    return withGraphicHold(ui("No changes made"), hold, ui);
  if (saved.activity?.appliedTypes)
    return completeSummary(
      autonomousResultReceipt(
        "",
        saved.activity.appliedTypes.map(type => ({ type })),
        { changes: [], omitted: [], warnings: [] },
        ui,
        saved.activity.editorialCoverage?.status === "accounted"
          ? saved.activity.editorialCoverage : undefined
      ).summary
    );
  const next = Math.min(
    ...(project.editorChat?.messages ?? [])
      .map(candidate => Date.parse(candidate.createdAt))
      .filter(time => Number.isFinite(time) && time > start)
  );
  const completions = project.revisions
    .filter(revision => revision.label === "Auto-edit")
    .map(revision => Date.parse(revision.createdAt))
    .filter(time => Number.isFinite(time) && time >= start && time < next);
  if (completions.length !== 1) return completeSummary(ui("Edit saved."));
  const applied = project.proposedChanges.filter(operation => {
    const reviewed = Date.parse(operation.reviewedAt ?? "");
    return (
      operation.status === "accepted" &&
      Number.isFinite(reviewed) &&
      reviewed >= start &&
      reviewed <= completions[0] &&
      message.activity!.steps.includes(operation.label)
    );
  });
  return completeSummary(
    autonomousResultReceipt(
      "",
      applied,
      { changes: [], omitted: [], warnings: [] },
      ui
    ).summary
  );
}
