type Beat = {
  start: number;
  end: number;
  confidence?: number | null;
  audioEvidence?: string;
};

// Consider only a brief, distinct response at the end of the recording.
// A keyword alone could describe a title, a listener or a different turn.
export function closingSpeakerAction(beat: Beat, picture: string, lastWord: number, duration: number) {
  const { start, end } = beat;
  if (![start, end, lastWord, duration].every(Number.isFinite) ||
      lastWord < 0 || start < lastWord || start >= lastWord + .9 ||
      end <= start || end > start + 3 || end > duration || duration - end > .5) return;
  const actions = /^(?:the )?(?:(?:same|seated|standing|on-camera) )?(?:speaker|presenter) (.+?)\s*[.!]?$/iu
    .exec(picture?.trim())?.[1].split(/,? (?:then|and) /iu);
  if (!actions || actions.length > 2 ||
      !actions.every(a => /^(?:smiles|grins|laughs|chuckles|nods|waves)$/iu.test(a))) return;
  return actions.some(a => /^(?:laughs|chuckles)$/iu.test(a)) ? "laughter" : "gesture";
}

export function reviewedResponse(beat: Beat, picture: string, lastWord: number, duration: number) {
  const { confidence } = beat;
  if (confidence == null || !Number.isFinite(confidence) || confidence < .8 || confidence > 1) return;
  const action = closingSpeakerAction(beat, picture, lastWord, duration);
  const sound = beat.audioEvidence?.trim();
  if (!action || !sound) return;
  if (action === "laughter") {
    if (/^(?:a )?(?:(?:brief|short|quiet|soft|audible) )?(?:burst of )?(?:laughter|laugh|chuckle)[.!]?$/iu.test(sound))
      return "laughter";
  } else if (/^(?:a )?(?:(?:brief|short|quiet|soft) )?(?:breath|silence|room tone)[.!]?$/iu.test(sound))
    return "gesture";
}
