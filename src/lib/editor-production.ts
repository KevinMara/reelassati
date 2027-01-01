export { trimObservedEnding } from "@contracts/observed-ending";

export const EDIT_RECIPES = {
  "Fast product demo":
    "Show the product or result in the opening 1–2 seconds. Preserve a clear problem, demonstration, proof and payoff. Cut on completed phrases and visible action. Use supporting footage only where it proves a specific claim. Keep speech at natural speed. Avoid random transitions or unrelated stock shots.",
  "Clean editorial":
    "Use restrained straight cuts, legible short captions from actual speech and clean shot continuity. Preserve pauses that carry meaning. Prefer original framing; avoid cropping product details or faces. Subtle color and short fades only where motivated. No decorative B-roll without a clear purpose.",
  "Cinematic story":
    "Build setup, development and resolution using observed footage. Preserve intentional atmosphere and natural movement. Use longer holds where the image communicates, restrained color and motivated fades. Never invent a dramatic event or remove context just to hit a duration.",
  "Natural talking head":
    "Keep the speaker's meaning and authentic delivery. Trim only evidenced dead time, false starts and repetition. Preserve breaths and complete words at boundaries. Keep playback speed natural and use supporting visuals sparingly. Captions must follow timestamped speech and finish before the next phrase.",
} as const;

export const AUTOMATIC_EDIT_DIRECTION =
  "Choose the treatment from the actual footage, speech, audience and selected reference or template. Infer whether this is a tutorial, product demonstration, talking head, documentary, cinematic story, comedy, music-led montage or another form. Build a coherent finished edit with an immediately understandable opening and a satisfying ending suited to that form. Make a full editorial pass across every beat: story structure, pacing, reframing, supporting footage, editable motion design, captions, sound and color. Use measured evidence to decide and execute the useful treatment in each area. Trims and a color adjustment alone are not a complete response when the source has unaddressed opportunities for explanation or visual variety. Use purposeful visual and audio emphasis; preserve the subject's meaning, complete actions, joke timing and necessary context. Use a consistent visual language and varied, content-specific composition. A quiet cinematic hold and a fast rhythmic sequence can both be engaging: never force every source into an advertising template, maximum cut frequency, a graphic on every sentence or a sales CTA. A supplied style or reference takes precedence over this automatic choice.";

export { auditAutomatedEdit } from "@contracts/automated-edit-audit";
