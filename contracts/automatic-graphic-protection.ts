import { sideCaptionBounds, sideCaptionLayout } from "./caption-side";
import { automaticCueSource, cueTranscript, reliableWordRuns } from "./planning-speech";
import { provisionalSpeechWords } from "./editorial-evidence";
import type {
  Asset,
  EditProject,
  TimelineClip,
  TranscriptSegment,
} from "./workspace";
import { canAuthorizeGraphics } from "./automatic-direction";
import { visualFrame } from "./clip-visual";
import { requestedEditorialCueCopy } from "./editorial-cue-labels";
import {
  graphicFrame,
  normalizeGraphic,
  type MotionGraphic,
} from "./motion-graphics";
import { graphicShapes, graphicShapePixels } from "./graphic-layout";
import { nativeSlidePaint } from "./native-slide-paint";
import { graphicSelectionBounds } from "./graphic-selection";
import { effectiveTimelineClips, timelineTrackGain } from "./timeline-mixer";
import { normalizeSourceVisualEvidence } from "./source-visual-evidence";
import { sourcePointToCanvas } from "./source-canvas-point";
import {
  captionLineWidth,
  getCaptionPreset,
  type CaptionPreset,
} from "./editor-presets";
import { captionMotion, captionRuns } from "./caption-runs";
import { captionMotionFrame } from "./caption-motion";
import { normalizeTranscriptWords } from "./transcript-timing";
import { projectDisplayCaptions } from "./speech-cut-boundaries";
import { graphicReadabilityProblems, roleBadgeContrastWarning } from "./graphic-readability";
import {
  nativeGraphicTemplate,
  nativeGraphicExtraCopy,
} from "./native-graphics";

export type AutomaticGraphicIntent =
  "automatic" | "source-design" | "editorial-cue" | "requested" | "replace" | "withheld";
export type AutomaticGraphicPolicy =
  AutomaticGraphicIntent | { request: string };
export type GraphicProtectionReason =
  | "source-overlap"
  | "unknown-source-layout"
  | "overlay-check-failed"
  | "repeated-source-text"
  | "competing-text"
  | "reading-time"
  | "text-readability"
  | "role-badge-contrast"
  | "unsupported-source-copy"
  | "unverified-style-source";
export interface GraphicProtectionIssue {
  reason: GraphicProtectionReason;
  detail: string;
  uncertain?: boolean;
}
type Rect = { x: number; y: number; width: number; height: number };
type Point = [number, number];
type PaintArea = Rect & { polygon?: Point[] };
const intersection = (a: Rect, b: Rect): Rect | undefined => {
  const x = Math.max(a.x, b.x),
    y = Math.max(a.y, b.y),
    right = Math.min(a.x + a.width, b.x + b.width),
    bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x + 0.00001 && bottom > y + 0.00001
    ? { x, y, width: right - x, height: bottom - y }
    : undefined;
};
const corners = (rect: Rect): Point[] => [
  [rect.x, rect.y],
  [rect.x + rect.width, rect.y],
  [rect.x + rect.width, rect.y + rect.height],
  [rect.x, rect.y + rect.height],
];
/** Broad bounds reject distant shapes; actual polygon edges preserve the empty
 * interior of rotated outlines. Text retains its conservative layout envelope. */
function paintIntersects(a: PaintArea, b: PaintArea): boolean {
  if (!intersection(a, b)) return false;
  if (!a.polygon && !b.polygon) return true;
  const first = a.polygon ?? corners(a),
    second = b.polygon ?? corners(b);
  const cross = (a: Point, b: Point, c: Point) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const onSegment = (a: Point, b: Point, p: Point) =>
    Math.abs(cross(a, b, p)) <= 1e-7 &&
    p[0] >= Math.min(a[0], b[0]) - 1e-7 &&
    p[0] <= Math.max(a[0], b[0]) + 1e-7 &&
    p[1] >= Math.min(a[1], b[1]) - 1e-7 &&
    p[1] <= Math.max(a[1], b[1]) + 1e-7;
  const inside = (point: Point, polygon: Point[]) => {
    let contained = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[i],
        b = polygon[j];
      if (onSegment(a, b, point)) return true;
      if (
        a[1] > point[1] !== b[1] > point[1] &&
        point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]
      )
        contained = !contained;
    }
    return contained;
  };
  if (first.some(p => inside(p, second)) || second.some(p => inside(p, first)))
    return true;
  return first.some((a, i) => {
    const b = first[(i + 1) % first.length];
    return second.some((c, j) => {
      const d = second[(j + 1) % second.length];
      const abC = cross(a, b, c),
        abD = cross(a, b, d),
        cdA = cross(c, d, a),
        cdB = cross(c, d, b);
      return (
        (abC * abD < 0 && cdA * cdB < 0) ||
        onSegment(a, b, c) ||
        onSegment(a, b, d) ||
        onSegment(c, d, a) ||
        onSegment(c, d, b)
      );
    });
  });
}
const copyTokens = /[\p{L}\p{M}]+|\p{N}+(?:[.,]\p{N}+)*|[%+-]/gu;
const normalizeCopy = (text: string) =>
  text.normalize("NFKC").toLocaleLowerCase("en").replace(/[–—−]/gu, "-");
const copyKey = (text: string) =>
  (normalizeCopy(text).match(copyTokens) ?? []).join(" ");

type CopyEvidence = { text: string; before: string };

// A token match alone can turn "not yet approved" into "Approved". Only check
// an immediate negator and short auxiliaries. A clause boundary, different
// speaker, or a later independent positive mention is a separate witness.
const negatedPrefix =
  /(?:^|[\s,;:])(?:no|not|never|cannot|[a-z]+n['’]t|without|non|mai|senza|pas|jamais|sans|nunca|sin|nicht|kein(?:e|en|er|es)?|não|sem|niet)(?:\s+(?:yet|even|been|be|being|get|got|currently|necessarily|fully|è|più|ancora|mai|stato|stata|sono|ha|ya|es|está|est|été|encore|mehr|bereits|foi)){0,3}\s+$/u;
// A source label can also lose an immediately negated origin ("not from
// platform three"). Keep this local to each occurrence and its clause.
const negatedOrigin =
  /(?:^|[\s,;:])(?:non\s+(?:(?:dal|dalla|dallo|dai|dagli|dalle)\s+|dall['’]\s*)|not\s+from(?:\s+the)?\s+)$/u;
function supportsCopy({ text, before }: CopyEvidence, part: string) {
  const raw = normalizeCopy(text);
  const tokens = [...raw.matchAll(copyTokens)];
  const wanted = part.split(" ");
  return tokens.some((token, i) => {
    if (!wanted.every((word, j) => tokens[i + j]?.[0] === word)) return false;
    const prefix = (normalizeCopy(before) + " " + raw.slice(0, token.index)).slice(-100);
    return !negatedPrefix.test(prefix) && !negatedOrigin.test(prefix);
  });
}

function timedSpeechPhrases(
  segments: readonly TranscriptSegment[],
  start: number,
  end: number,
  retained: { start: number; end: number },
  guardWords = false,
  provisional?: ReadonlyMap<number, string>
): CopyEvidence[] {
  const phrases: (CopyEvidence & { end: number; speaker?: string; sourceClipId?: string })[] = [];
  const nearby = segments
    .filter(segment => segment.start < end && segment.end >= start - 0.35)
    .sort((a, b) => a.start - b.start);
  for (const [index, segment] of nearby.entries()) {
    if (segment.end <= start) continue;
    const retainedWords = normalizeTranscriptWords(segment.text, segment.words)
      ?.filter(word => word.start >= retained.start - 0.000001 && word.end <= retained.end + 0.000001);
    // The title window does not trim audio. Overlapping measured words can
    // support exact copy, but words outside a source trim never qualify.
    const selected = retainedWords?.filter(
      word => word.start < end - 0.000001 && word.end > start + 0.000001
    );
    const runs = selected && (guardWords || provisional?.size)
      ? reliableWordRuns(selected, guardWords, provisional) : [selected];
    for (const words of runs) {
      if (words ? !words.length : segment.start < start - 0.000001 || segment.end > end + 0.000001)
        continue;
      const first = words?.[0]?.start ?? segment.start;
      const last = words?.at(-1)?.end ?? segment.end;
      const text = words ? words.map(word => word.text).join(" ") : segment.text;
      const sameVoice = (other: { speaker?: string; sourceClipId?: string }) =>
        other.speaker === segment.speaker && other.sourceClipId === segment.sourceClipId;
      const previous = phrases.at(-1);
      if (previous && sameVoice(previous) && first >= previous.end - 0.000001 && first - previous.end <= 0.15 &&
          !Array.from(provisional?.keys() ?? []).some(t => t >= previous.end && t < first)) {
        previous.text += " " + text;
        previous.end = last;
        continue;
      }
      // A title entering one frame after "not" still needs its context. This
      // lead-in may veto a match but can never supply an out-of-window word.
      const prior = nearby[index - 1];
      const head = prior && sameVoice(prior) && prior.start >= retained.start &&
        prior.end <= segment.start && segment.start - prior.end <= 0.35
        ? prior.text : "";
      const lead = retainedWords?.filter(word => word.end <= (guardWords || provisional?.size ? first : start) + 0.000001 && word.end >= first - 1)
        .map(word => word.text).join(" ") ?? "";
      phrases.push({
        text, end: last, speaker: segment.speaker, sourceClipId: segment.sourceClipId,
        before: (head + " " + lead).trim(),
      });
    }
  }
  return phrases;
}

/** Two consecutive burned-in lines may repeat one proposed label. Require
 * the same measured utterance across the break, the same observed text band
 * and a visible label during both lines. Never join separate title fields. */
function repeatsCaptionPair(
  key: string, lines: ReturnType<typeof normalizeSourceVisualEvidence>,
  speech: NonNullable<EditProject["sourceSpeech"]>[number], clip: TimelineClip,
  start: number, end: number, shown: (start: number, end: number) => boolean,
  provisional?: ReadonlyMap<number, string>
) {
  const tokens = key.split(" ");
  if (tokens.length < 3 || tokens.length > 32 || clip.muted || clip.audioMix ||
      (clip.volume ?? 1) <= 0 || clip.visual || clip.fit === "cover") return false;
  const rows = lines.observedText.filter(t =>
    t.regionId && t.start < end && t.end > start
  ).sort((a, b) => a.start - b.start);
  for (const [i, left] of rows.entries()) {
    const right = rows[i + 1];
    if (!right || left.regionId !== right.regionId || left.confidence < .85 ||
        right.confidence < .85 || right.start < left.end || right.start - left.end > .08 ||
        !lines.regions.some(r => r.kind === "text" && r.id === left.regionId &&
          r.start <= left.start && r.end >= right.end && r.confidence >= .8)) continue;
    const a = copyKey(left.text), b = copyKey(right.text);
    const phrase = " " + key + " ";
    if (!(" " + a + " " + b + " ").includes(phrase) ||
        (" " + a + " ").includes(phrase) || (" " + b + " ").includes(phrase)) continue;
    const from = Math.max(left.start, start), to = Math.min(right.end, end);
    const spoken = speech.segments.some(s => {
      if (s.start >= left.end || s.end <= right.start) return false;
      const measured = normalizeTranscriptWords(s.text, s.words);
      if (!measured || measured.some(w => w.start < s.start - .001 || w.end > s.end + .001))
        return false;
      return reliableWordRuns(measured, automaticCueSource(speech), provisional).some(run => {
        const words = run.flatMap(w => copyKey(w.text).split(" ").map(token => ({ ...w, token })));
        return words.some((word, first) => word.start >= from && word.start < left.end &&
          words[first + tokens.length - 1]?.end > right.start &&
          words[first + tokens.length - 1].end <= to &&
          tokens.every((t, j) => words[first + j]?.token === t));
      });
    });
    if (spoken && shown(from, left.end) && shown(right.start, to)) return true;
  }
  return false;
}

/** Scope prohibitions to their own command. Keep punctuation, command words
 * and chat references inside a quoted title out of the instruction parser. */
function graphicCopyClauses(text: string) {
  const quotes: string[] = [];
  const marked = text.replace(/[\uE000\uE001]/gu, "").replace(
    /["“«]([^"”»]+)["”»]|‘([^’]+)’|(?<!\S)'([^']+)'/gu,
    (match: string) => {
      quotes.push(match);
      return " \uE000" + (quotes.length - 1) + "\uE001 ";
    }
  );
  // A list of quoted fields stays together. A fresh command in either order
  // starts a new clause, including "don't show A, use the title B".
  const separator =
    /[!?;\n]|\.(?=\s|$)|(?:,|\b(?:and|but|then|instead|e|ma|poi|invece)\b)\s*(?=(?:(?:and|but|then|instead|e|ma|poi|invece|please|per favore)\s+)*(?:add|insert|put|place|create|make|design|use|show|write|replace|keep|leave|do not|don['’]t|not|never|avoid|aggiungi|inserisci|metti|posiziona|crea|usa|realizza|mostra|scrivi|sostituisci|tieni|lascia|non|evita)\b)/u;
  return marked.split(separator).map(part => {
    const copy: string[] = [];
    const body = part.replace(/\uE000(\d+)\uE001/gu, (_, index) => {
      const quote = quotes[Number(index)];
      copy.push(copyKey(quote.slice(1, -1)));
      return quote;
    });
    const instruction = part.replace(/\uE000\d+\uE001/gu, "\uE000").replace(/\s+/gu, " ");
    // "We picked this in chat" gives context. "Keep this in chat" gives a
    // destination. An explicit "chat only" also works without a verb.
    const chatOnly =
      /\b(?:chat[- ]only|only in (?:the )?chat|solo (?:in |nella )?chat|(?:private notes?|note private)\s*:)/u.test(instruction) ||
      /\b(?:keep|leave|tieni|lascia)\b.*\uE000 (?:private|privat[oa]|in (?:the )?chat|nella chat|in (?:my |our )?private notes?|out of (?:the )?(?:video|title|picture))\b/u.test(instruction);
    const denied =
      /\b(?:do not|don['’]t|never|avoid|non|evita di) (?:add(?:ing)?|include|display|show|use|write|insert|put|place|render|including|showing|using|writing|mostrare|aggiungere|inserire|usare|mettere|scrivere|visualizzare)\b.*\uE000/u.test(instruction) ||
      /\b(?:not|non|without|senza) \uE000/u.test(instruction);
    return { body, instruction, copy, withheld: chatOnly || denied };
  });
}

/** Only the human's actual request belongs here, never the generated planner
 * command, source text, prior analyzer suggestions or a generic reference style.
 * Unsupported language remains automatic; the UI can pass an explicit intent. */
export function automaticGraphicIntent(
  request: string,
  candidate?: MotionGraphic
): AutomaticGraphicIntent {
  const text = request
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("en");
  const names: Partial<Record<MotionGraphic["kind"], RegExp>> = {
    arrow:
      /\b(?:arrow|arrows|frecci[ae]|fleche|fleches|flecha|flechas|pfeil|pfeile)\b/u,
    highlight:
      /\b(?:highlight|outline|evidenziazione|riquadro|surlignage|resaltado|marco|hervorhebung)\b/u,
    rectangle:
      /\b(?:rectangle|rectangular|rettangolo|riquadro|rectangulo|rechteck|outline|frame)\b/u,
    ellipse: /\b(?:circle|ellipse|cerchio|ellisse|cercle|circulo|kreis)\b/u,
    star: /\b(?:star|stella|etoile|estrella|stern)\b/u,
    line: /\b(?:line|linea|ligne|linie)\b/u,
    counter: /\b(?:counter|count|contatore|compteur|contador|zahler)\b/u,
    countdown:
      /\b(?:countdown|count down|conto alla rovescia|compte a rebours|cuenta atras)\b/u,
    callout:
      /\b(?:title|titles|text|label|labels|callout|titolo|titoli|testo|etichett[ae]|titre|titres|texte|etiquette|titulo|titulos|texto|etiqueta|titel|beschriftung)\b/u,
    text: /\b(?:title|titles|text|titolo|titoli|testo|titre|titres|texte|titulo|titulos|texto|titel)\b/u,
  };
  const general =
    /\b(?:overlay|graphic|graphics|grafic[aohe]+|graphique|grafico|grafik)\b/u;
  const graphic = candidate
    ? (names[candidate.kind === "spatial-title" ? "text" : candidate.kind] ??
      /(?!)/u)
    : new RegExp(
        `${Object.values(names)
          .map(pattern => pattern.source)
          .join("|")}`,
        "u"
      );
  const actions =
    /\b(?:add|insert|put|place|create|make|design|use|show|write|replace|cover|hide|aggiungi|inserisci|metti|posiziona|crea|usa|realizza|mostra|scrivi|sostituisci|copri|nascondi|ajoute|ajoutez|insere|cree|utilise|ecris|remplace|anade|agrega|inserta|pon|crea|usa|escribe|reemplaza|fuge|hinzufugen|erstelle|gestalte|verwende|schreibe|ersetze|adicione|insira)\b/u;
  const native = nativeGraphicTemplate(candidate?.native?.id);
  const namesTemplate = (part: string) =>
    !!native && ` ${copyKey(part)} `.includes(` ${copyKey(native.name)} `);
  const clauses = graphicCopyClauses(text);
  const sentences = clauses
    .filter(({ body, instruction, withheld }) =>
      !withheld &&
      actions.test(instruction) &&
      (graphic.test(body) || general.test(body) || namesTemplate(body)) &&
      !/\b(?:no|not|never|without|avoid|don['’]t|non|senza|evita|nessun[ao]|pas|sans|sin|nunca|kein|keine|ohne|nao)\b/u.test(instruction))
    .map(clause => clause.body);
  const withheld = candidate && clauses.some(clause =>
    clause.withheld && [
      candidate.text, candidate.secondaryText ?? "", ...nativeGraphicExtraCopy(candidate),
    ].some(field => field.trim() && clause.copy.includes(copyKey(field)))
  );
  // Social templates use a handle, not a spoken title. Accept only an exact
  // handle supplied in an affirmative request for that platform/template.
  // This grants copy permission only; source-overlap checks still apply.
  if (candidate && native?.category === "social") {
    const socialParts = request
      .normalize("NFKC")
      .toLocaleLowerCase("en")
      .split(/[!?;\n]|\.(?=\s|$)/u);
    const supplied = socialParts
      .filter(
        part =>
          actions.test(part) &&
          /\b(?:handle|username|account|profile|profil|profilo|nome utente|usuario|compte)\b/u.test(
            part
          ) &&
          (!native.platform ||
            part.includes(native.platform.toLocaleLowerCase("en")))
      )
      .flatMap(part =>
        [...part.matchAll(/@[\p{L}\p{N}_]+(?:[._][\p{L}\p{N}_]+)*/gu)]
          .filter(
            match =>
              !/\b(?:no|not|never|without|avoid|non|senza|evita|nessun[ao]|pas|sans|sin|nunca|kein|keine|ohne|nao)\b|\bdon['’]t\b/u.test(
                part.slice(0, match.index)
              )
          )
          .map(match => match[0])
      );
    const displayed = [
      candidate.text,
      candidate.secondaryText ?? "",
      ...nativeGraphicExtraCopy(candidate),
    ]
      .map(part => part.normalize("NFKC").toLocaleLowerCase("en").trim())
      .filter(Boolean);
    const handles = displayed.filter(part =>
      /^@[\p{L}\p{N}_]+(?:[._][\p{L}\p{N}_]+)*$/u.test(part)
    );
    const otherCopy = displayed.filter(part => !handles.includes(part));
    const quoted = socialParts.flatMap(part =>
      [...part.matchAll(/["“«]([^"”»]+)["”»]|(?:^|\s)'([^']+)'/gu)]
        .filter(
          match =>
            !/\b(?:no|not|never|avoid|non|evita|pas|nunca|kein|nao)\b|\bdon['’]t\b/u.test(
              part.slice(0, match.index)
            )
        )
        .map(match => (match[1] ?? match[2]).trim())
    );
    if (
      handles.length === 1 &&
      supplied.includes(handles[0]) &&
      otherCopy.every(copy => quoted.includes(copy))
    )
      return withheld ? "withheld" : "requested";
    return "automatic";
  }
  if (withheld) return "withheld";
  if (candidate && ["text", "callout"].includes(candidate.kind) &&
      !candidate.secondaryText?.trim() && !nativeGraphicExtraCopy(candidate).some(copy => copy.trim())) {
    const role = copyKey(candidate.text);
    const choices = [...requestedEditorialCueCopy(request).values()];
    if (role && choices.some(([label, event]) => copyKey(label) === role ||
        (native?.presentation === "lower-third" && event && copyKey(event) === role)))
      return "editorial-cue";
  }
  if (!sentences.length) return "automatic";
  if (candidate) {
    const suppliedCopy = clauses.flatMap(clause => clause.copy);
    const textKinds = [
      "text",
      "callout",
      "spatial-title",
      "counter",
      "countdown",
    ];
    const displayed = [
      textKinds.includes(candidate.kind) ? candidate.text : "",
      candidate.secondaryText ?? "",
      ...nativeGraphicExtraCopy(candidate),
    ]
      .map(copyKey)
      .filter(Boolean);
    // A request for a title leaves ordinary creative titles available.
    // Unrequested annotations about missing footage still need a witness.
    if (!suppliedCopy.length && displayed.some(part =>
      !sentences.some(sentence => (" " + copyKey(sentence) + " ").includes(" " + part + " ")) &&
      /^(?:editor(?: s)? note|nota (?:di montaggio|editoriale)|(?:nota|note) (?:manc\w*|missing|absent|unverified)|(?:intervallo|parte|range|section) (?:non mostrat\w*|not shown))\b/u.test(part)
    )) return "source-design";
    if (sentences.some(namesTemplate) && displayed.length && !suppliedCopy.length)
      return "source-design";
    // Exact human-supplied wording scopes the exception. Asking for the title
    // “Workshop” cannot authorize a different same-kind claim or extra subtitle.
    if (
      suppliedCopy.length &&
      displayed.some(copy => !suppliedCopy.includes(copy))
    )
      return "automatic";
  }
  // An explicit replacement/cover instruction is materially different from
  // merely asking for a title, or supplying a style containing overlays.
  if (
    sentences.some(
      part =>
        /\b(?:replace|cover|hide|sostituisci|copri|nascondi|remplace|reemplaza|ersetze)\b/u.test(
          part
        ) &&
        /\b(?:original|existing|source|originale|originali|esistente|esistenti|sorgente|existant|existente|vorhandene)\b/u.test(
          part
        )
    )
  )
    return "replace";
  // A broad request to design graphics authorizes repeating grounded source
  // wording as part of the design, not inventing copy or assuming empty space.
  // Keep specific human titles/arrows and explicit replacement scoped above.
  return sentences.some(part => graphic.test(part) || namesTemplate(part))
    ? "requested"
    : "source-design";
}

/** Raw requests scope exceptions per kind; requesting an arrow cannot authorize
 * unrelated commentary. Named source text scopes a replacement to its region. */
export function graphicRequestScope(
  project: EditProject,
  graphic: MotionGraphic,
  policy: AutomaticGraphicPolicy
) {
  const intent =
    typeof policy === "string"
      ? policy
      : canAuthorizeGraphics(project, policy.request)
        ? automaticGraphicIntent(policy.request, graphic)
        : "automatic";
  const replacementRegions =
    typeof policy !== "string" && intent === "replace"
      ? new Set(
          project.sourceReviews?.flatMap(review =>
            (review.visualProtection?.observedText ?? [])
              .filter(
                text =>
                  text.regionId &&
                  ` ${copyKey(policy.request)} `.includes(
                    ` ${copyKey(text.text)} `
                  )
              )
              .map(text => `${review.assetId}:${text.regionId}`)
          ) ?? []
        )
      : undefined;
  return { intent, replacementRegions };
}

export function graphicPaintBounds(
  clip: TimelineClip,
  time: number,
  canvas: { width: number; height: number },
  includeSlides = false
): PaintArea[] {
  const g = normalizeGraphic(clip.graphic)!;
  const whole = graphicSelectionBounds(clip, time, canvas.width, canvas.height);
  if (!whole) return [];
  if (includeSlides && g.native) {
    const elapsed = clip.inPoint + (time - clip.start) * (clip.speed ?? 1);
    const duration = clip.graphicDuration ?? clip.outPoint ?? clip.duration;
    return [whole, ...nativeSlidePaint(g, elapsed, duration, canvas)];
  }
  if (
    g.secondaryText ||
    !["rectangle", "highlight", "line", "ellipse", "star"].includes(g.kind)
  )
    return [whole];
  const elapsed = clip.inPoint + (time - clip.start) * (clip.speed ?? 1);
  const duration = clip.graphicDuration ?? clip.outPoint;
  const frame = graphicFrame(g, elapsed, duration);
  const shapes = graphicShapes(
    g,
    elapsed,
    duration,
    canvas.height / canvas.width
  ).map(shape => shape.points);
  return shapes.map(shape => {
    const points = graphicShapePixels(
      shape,
      frame,
      canvas.width,
      canvas.height
    );
    const x = Math.min(...points.map(point => point[0])),
      y = Math.min(...points.map(point => point[1]));
    return {
      x,
      y,
      width: Math.max(...points.map(point => point[0])) - x,
      height: Math.max(...points.map(point => point[1])) - y,
      polygon: points,
    };
  });
}

/** Test the authored graphic at its actual media clock in the output canvas. */
export function visibleGraphicAt(
  clip: TimelineClip,
  at: number,
  canvas: { width: number; height: number }
) {
  const graphic = normalizeGraphic(clip.graphic);
  if (!graphic || clip.hidden || at < clip.start || at >= clip.start + clip.duration) return;
  const elapsed = clip.inPoint + (at - clip.start) * (clip.speed ?? 1);
  const pose = graphicFrame(graphic, elapsed, clip.graphicDuration ?? clip.outPoint);
  if (pose.opacity <= 0.001) return;
  return graphicPaintBounds(clip, at, canvas).some(area =>
    paintIntersects(area, { x: 0, y: 0, ...canvas })
  ) ? pose : undefined;
}

/** Match CaptionLayer's stacked blocks and the same per-unit motion frame used
 * by ASS. Blur/glow expand the envelope, rather than inventing clear space. */
export function motionCaptionBounds(
  segments: readonly TranscriptSegment[],
  preset: CaptionPreset,
  time: number,
  frameRate: number,
  canvas: { width: number; height: number }
): Rect[] {
  const blocks = segments.map(segment => {
    const frame = captionMotionFrame(segment, preset, time, frameRate);
    const lines = captionRuns(segment, preset, time)
      .map(run => run.text)
      .join("")
      .split("\n");
    return {
      frame,
      lines,
      height:
        frame?.height ??
        lines.length * preset.size * 1.2 +
          (preset.background ? 2 * preset.outline : 0),
    };
  });
  const unit = canvas.width / 100;
  const totalHeight = blocks.reduce((sum, b) => sum + b.height * unit, 0);
  const vertical =
    preset.motion?.verticalAnchor && preset.motion.verticalAnchor !== "auto"
      ? preset.motion.verticalAnchor
      : preset.position;
  const anchor = preset.motion?.anchor ?? "center";
  const x =
    canvas.width * (anchor === "left" ? 0.08 : anchor === "right" ? 0.92 : 0.5);
  let top =
    vertical === "center"
      ? (canvas.height - totalHeight) / 2
      : vertical === "top"
        ? (canvas.height * preset.margin) / 100
        : canvas.height * (1 - preset.margin / 100) - totalHeight;
  return blocks.flatMap(block => {
    const blockTop = top;
    top += block.height * unit;
    if (block.frame)
      return block.frame.units
        .filter(part => part.opacity > 0.05)
        .map(part => {
          const fringe =
            (preset.outline * part.scale + part.blur * 3 + part.glow * 2) *
            unit;
          const height = preset.size * 1.2 * part.scale * unit;
          return {
            x: x + part.x * unit - fringe,
            y: blockTop + part.y * unit - height / 2 - fringe,
            width: part.width * part.scale * unit + 2 * fringe,
            height: height + 2 * fringe,
          };
        });
    const width =
      (Math.max(...block.lines.map(line => captionLineWidth(line, preset))) +
        2 * preset.outline) *
      unit;
    return [
      {
        x: x - (anchor === "left" ? 0 : anchor === "right" ? width : width / 2),
        y: blockTop - preset.outline * unit,
        width,
        height: block.height * unit + 2 * preset.outline * unit,
      },
    ];
  });
}

/** Conservative visible envelope. Crop is in the fitted canvas BEFORE the
 * shared pose; transition reveal is in canvas coordinates AFTER the pose.
 * Nonrectangular masks retain their bounding envelope: they can cause cautious
 * omissions, never an invented clear area. Returned units are canvas pixels. */
export function protectedSourceBounds(
  clip: TimelineClip,
  time: number,
  rect: Rect,
  sourceSize: { width: number; height: number },
  canvas: { width: number; height: number }
): Rect | undefined {
  const frame = visualFrame(clip, time);
  const elapsed = time - clip.start;
  const opacity =
    Math.min(
      1,
      clip.fadeIn ? elapsed / clip.fadeIn : 1,
      clip.fadeOut ? (clip.duration - elapsed) / clip.fadeOut : 1
    ) * frame.opacity;
  if (clip.hidden || opacity <= 0.001) return undefined;
  const ratio = (clip.fit === "cover" ? Math.max : Math.min)(
    canvas.width / sourceSize.width,
    canvas.height / sourceSize.height
  );
  const fitWidth = sourceSize.width * ratio,
    fitHeight = sourceSize.height * ratio,
    offsetX = (canvas.width - fitWidth) / 2,
    offsetY = (canvas.height - fitHeight) / 2;
  const crop = frame.visual.crop;
  const fitted = intersection(
    {
      x: offsetX + rect.x * fitWidth,
      y: offsetY + rect.y * fitHeight,
      width: rect.width * fitWidth,
      height: rect.height * fitHeight,
    },
    {
      x: (canvas.width * crop.left) / 100,
      y: (canvas.height * crop.top) / 100,
      width: canvas.width * (1 - (crop.left + crop.right) / 100),
      height: canvas.height * (1 - (crop.top + crop.bottom) / 100),
    }
  );
  if (!fitted) return undefined;
  const corners = [
    [fitted.x, fitted.y],
    [fitted.x + fitted.width, fitted.y],
    [fitted.x + fitted.width, fitted.y + fitted.height],
    [fitted.x, fitted.y + fitted.height],
  ].map(([x, y]) => {
    const point = sourcePointToCanvas(
      clip,
      time,
      { x: (x - offsetX) / fitWidth, y: (y - offsetY) / fitHeight },
      sourceSize,
      canvas
    );
    return {
      x: (point.x * canvas.width) / 100,
      y: (point.y * canvas.height) / 100,
    };
  });
  const x = Math.min(...corners.map(p => p.x)),
    y = Math.min(...corners.map(p => p.y));
  return intersection(
    {
      x,
      y,
      width: Math.max(...corners.map(p => p.x)) - x,
      height: Math.max(...corners.map(p => p.y)) - y,
    },
    {
      x: (canvas.width * frame.reveal.left) / 100,
      y: (canvas.height * frame.reveal.top) / 100,
      width:
        canvas.width * (1 - (frame.reveal.left + frame.reveal.right) / 100),
      height:
        canvas.height * (1 - (frame.reveal.top + frame.reveal.bottom) / 100),
    }
  );
}

function covered(
  ranges: Array<{ start: number; end: number }>,
  start: number,
  end: number
) {
  let cursor = start;
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    if (range.end <= cursor) continue;
    if (range.start > cursor + 0.000001) return false;
    cursor = Math.max(cursor, range.end);
    if (cursor >= end - 0.000001) return true;
  }
  return false;
}

/** Exact delivery-frame times plus each 30 Hz graphic source-clock state. This
 * includes entrance/hold/exit, retained animation clocks, speed and trims.
 * A bounded scan that exceeds its budget reports uncertainty, never success. */
function graphicSampleTimes(clip: TimelineClip, frameRate: number) {
  const start = clip.start,
    end = clip.start + clip.duration,
    speed = clip.speed ?? 1;
  const estimated = clip.duration * (frameRate + 30 * speed);
  if (estimated > 36_000) return undefined;
  const times = new Set([start, Math.max(start, end - 0.000001)]);
  for (let n = Math.ceil(start * frameRate); n / frameRate < end; n++)
    times.add(n / frameRate);
  for (
    let n = Math.ceil(clip.inPoint * 30);
    n / 30 < clip.inPoint + clip.duration * speed;
    n++
  ) {
    const time = start + (n / 30 - clip.inPoint) / speed;
    if (time >= start && time < end)
      times.add(time + Math.min(0.000001, (end - time) / 2));
  }
  return [...times].sort((a, b) => a - b);
}

/** Evidence-backed placement checks for a NEW automatic graphic. Existing
 * manual graphics are never passed here. No network, OCR or inference calls. */
export function automaticGraphicProblems(
  project: EditProject,
  graphicClip: TimelineClip,
  assets: Asset[],
  intent: AutomaticGraphicIntent = "automatic",
  checkpoint: () => void = () => undefined,
  replacementRegions?: ReadonlySet<string>
): GraphicProtectionIssue[] {
  const graphic = normalizeGraphic(graphicClip.graphic);
  if (!graphic || graphicClip.hidden) return [];
  if (intent === "withheld")
    return [{
      reason: "unsupported-source-copy",
      detail: "The request withheld this wording from the picture.",
    }];
  const canvas = {
    width: 1000,
    height:
      project.aspectRatio === "16:9"
        ? 562.5
        : project.aspectRatio === "1:1"
          ? 1000
          : 16000 / 9,
  };
  const times = graphicSampleTimes(graphicClip, project.frameRate ?? 30);
  const unknown = (detail: string): GraphicProtectionIssue => ({
    reason: "unknown-source-layout",
    detail,
    uncertain: true,
  });
  if (!times)
    return [
      unknown(
        "The graphic's complete motion exceeds the local placement-check limit."
      ),
    ];
  const effective = effectiveTimelineClips(project);
  if (
    effective.some(c => {
      const native = c.shotTransition?.native;
      return (
        native &&
        !c.hidden &&
        c.start - native.duration / 2 <
          graphicClip.start + graphicClip.duration &&
        c.start + native.duration / 2 > graphicClip.start
      );
    })
  )
    return [
      unknown(
        "Place the graphic outside the shot transition; source layout moves during this whole-frame effect."
      ),
    ];
  const sources = effective
    .filter(
      clip =>
        !clip.hidden &&
        !clip.graphic &&
        clip.track !== "audio" &&
        clip.track !== "captions" &&
        clip.start < graphicClip.start + graphicClip.duration &&
        clip.start + clip.duration > graphicClip.start
    )
    .map(clip => {
      const asset = assets.find(a => a.id === clip.assetId);
      const review = project.sourceReviews?.find(r => r.assetId === clip.assetId);
      const evidence = normalizeSourceVisualEvidence(
        review?.visualProtection,
        asset?.duration
      );
      const start = Math.max(clip.start, graphicClip.start),
        end = Math.min(
          clip.start + clip.duration,
          graphicClip.start + graphicClip.duration
        ),
        speed = clip.speed ?? 1;
      return {
        clip,
        asset,
        evidence,
        review,
        covered:
          evidence.coverage !== "unknown" &&
          covered(
            evidence.reviewedRanges,
            clip.inPoint + (start - clip.start) * speed,
            Math.min(clip.outPoint, clip.inPoint + (end - clip.start) * speed)
          ),
      };
    });
  const problems = new Map<GraphicProtectionReason, GraphicProtectionIssue>();
  const record = (issue: GraphicProtectionIssue) => {
    if (!problems.has(issue.reason)) problems.set(issue.reason, issue);
  };
  const readability = graphicReadabilityProblems(
    graphicClip,
    project.aspectRatio
  );
  if (readability.includes(roleBadgeContrastWarning))
    record({ reason: "role-badge-contrast", detail: roleBadgeContrastWarning });
  const otherReadability = readability.filter(issue => issue !== roleBadgeContrastWarning);
  if (otherReadability.length)
    record({ reason: "text-readability", detail: otherReadability.join("; ") });
  if (intent === "automatic" || intent === "source-design") {
    let checkQuestion = false;
    const sourceCopy = timedSpeechPhrases(
      intent === "automatic" ? cueTranscript(project) : project.transcript,
      graphicClip.start,
      graphicClip.start + graphicClip.duration,
      { start: 0, end: project.duration }
    );
    const captionCount = sourceCopy.length;
    for (const { clip, evidence, review, covered: reviewed } of sources) {
      const speed = clip.speed ?? 1;
      const start =
        clip.inPoint + Math.max(0, graphicClip.start - clip.start) * speed;
      const end = Math.min(
        clip.outPoint,
        clip.inPoint +
          (Math.min(
            clip.start + clip.duration,
            graphicClip.start + graphicClip.duration
          ) -
            clip.start) *
            speed
      );
      sourceCopy.push(
        ...evidence.observedText
          .filter(text => text.start < end && text.end > start)
          .map(text => ({ text: text.text, before: "" }))
      );
      const speech = project.sourceSpeech?.find(s => s.assetId === clip.assetId);
      const provisional = intent === "automatic" ? provisionalSpeechWords(project, clip, speech, assets) : undefined;
      if (intent === "automatic" && reviewed && sources.length === 1 && timelineTrackGain(project, clip) > 0 &&
          review?.captions === "present" && review.audio === "present" &&
          speech && speech.provenance?.humanReview?.status !== "rejected" &&
          (graphic.kind === "text" || graphic.kind === "callout")) {
        const key = copyKey(graphic.text);
        const shown = (from: number, to: number) => times.some(time => {
          const at = clip.inPoint + (time - clip.start) * speed;
          if (at < from || at >= to) return false;
          const frame = visibleGraphicAt(graphicClip, time, canvas);
          return frame && frame.opacity >= .75 && copyKey(frame.text) === key;
        });
        if (repeatsCaptionPair(key, evidence, speech, clip, start, end, shown, provisional))
          record({
            reason: "repeated-source-text",
            detail: "The graphic repeats the same spoken words across two visible source captions.",
          });
      }
      if (provisional?.size && Array.from(provisional).some(([at, reason]) =>
        reason === "question" && at >= start && at < end)) checkQuestion = true;
      sourceCopy.push(
        ...timedSpeechPhrases(
          speech?.segments ?? [],
          start,
          end,
          {
            start: clip.inPoint,
            end: Math.min(clip.outPoint, clip.inPoint + clip.duration * speed),
          },
          intent === "automatic" && automaticCueSource(speech),
          provisional
        )
      );
    }

    const primaryIsVisible = ![
      "arrow",
      "highlight",
      "rectangle",
      "ellipse",
      "star",
      "line",
      "spatial-cube",
      "spatial-orbit",
    ].includes(graphic.kind);
    const primaryCopy =
      primaryIsVisible && graphic.kind === "countdown"
        ? [
            ...new Set(
              times
                .map(time =>
                  graphicFrame(
                    graphic,
                    graphicClip.inPoint +
                      (time - graphicClip.start) * (graphicClip.speed ?? 1),
                    graphicClip.graphicDuration ?? graphicClip.outPoint
                  )
                )
                .filter(frame => frame.opacity > 0.05)
                .map(frame => frame.text)
            ),
          ]
        : [
            primaryIsVisible
              ? graphic.kind === "counter"
                ? graphicFrame(
                    graphic,
                    graphicClip.graphicDuration ?? graphicClip.outPoint,
                    graphicClip.graphicDuration ?? graphicClip.outPoint
                  ).text
                : graphic.text
              : "",
          ];
    const parts = [
      ...primaryCopy,
      graphic.secondaryText ?? "",
      ...nativeGraphicExtraCopy(graphic),
    ];
    if (parts.some(text => {
      const part = copyKey(text);
      return part && !sourceCopy.some((witness, index) => {
        // Punctuation folding must not turn a quoted tag question into a claim.
        const tag = checkQuestion && index < captionCount && !text.includes("?") &&
          /[,،]\s*¿([^¿?]+)\?\s*$/u.exec(witness.text);
        if (tag && (" " + part).endsWith(" " + copyKey(tag[1])))
          return supportsCopy({ ...witness, text: witness.text.slice(0, tag.index) }, part);
        return supportsCopy(witness, part);
      });
    }))
      record({
        reason: "unsupported-source-copy",
        detail:
          "Timed source text or speech did not support the automatic graphic wording in context.",
      });
  }
  const displayCaptions = projectDisplayCaptions(project);
  let visibleTime = 0;
  for (let index = 0; index < times.length; index++) {
    if (index % 120 === 0) checkpoint();
    const time = times[index];
    const elapsed =
      graphicClip.inPoint +
      (time - graphicClip.start) * (graphicClip.speed ?? 1);
    const frame = graphicFrame(
      graphic,
      elapsed,
      graphicClip.graphicDuration ??
        graphicClip.outPoint ??
        graphicClip.duration
    );
    if (frame.opacity <= 0.05) continue;
    const bounds = graphicSelectionBounds(
      graphicClip,
      time,
      canvas.width,
      canvas.height
    );
    if (!bounds) continue;
    const painted = graphicPaintBounds(graphicClip, time, canvas, true);
    if (frame.opacity >= 0.75) visibleTime += (times[index + 1] ?? time) - time;
    for (const { clip, asset, evidence, covered: hasCoverage } of sources) {
      if (time < clip.start || time >= clip.start + clip.duration) continue;
      const sourceTime = clip.inPoint + (time - clip.start) * (clip.speed ?? 1);
      const sourceSize =
        asset &&
        Number.isFinite(asset.width) &&
        Number.isFinite(asset.height) &&
        asset.width! > 0 &&
        asset.height! > 0
          ? { width: asset.width!, height: asset.height! }
          : undefined;
      if (!sourceSize) {
        record(unknown(`Source dimensions are unavailable for ${clip.label}.`));
        continue;
      }
      const sourceBounds = protectedSourceBounds(
        clip,
        time,
        { x: 0, y: 0, width: 1, height: 1 },
        sourceSize,
        canvas
      );
      if (
        !sourceBounds ||
        (!intersection(bounds, sourceBounds) &&
          !painted.some(area => intersection(area, sourceBounds)))
      ) continue;
      if (!hasCoverage)
        record(
          unknown(
            `Spatial evidence does not cover the complete graphic interval on ${clip.label}.`
          )
        );
      for (const region of evidence.regions) {
        if (sourceTime < region.start || sourceTime >= region.end) continue;
        const protectedBounds = protectedSourceBounds(
          clip,
          time,
          region.rect,
          sourceSize,
          canvas
        );
        // A requested text replacement may cover existing text. It is not
        // blanket permission to cover faces, demonstrations or other graphics.
        if (
          protectedBounds &&
          painted.some(area => paintIntersects(area, protectedBounds)) &&
          !(
            intent === "replace" &&
            region.kind === "text" &&
            (replacementRegions === undefined ||
              replacementRegions.has(`${clip.assetId}:${region.id}`))
          )
        )
          record({
            reason: "source-overlap",
            detail: `The graphic can cover observed ${region.kind} in ${clip.label}.`,
          });
      }
      if ((intent === "automatic" || intent === "editorial-cue") && graphic.text.trim()) {
        // OCR often includes the entire caption line ("queste 30 domande")
        // while the added label repeats only its subject ("30 domande").
        // Compare complete tokens, not whole lines or raw substrings: 4 is
        // not 40, and "risk" is not "brisk". Only currently visible source
        // text is relevant; speech alone does not imply a visible duplicate.
        const key = copyKey(frame.text);
        if (
          key &&
          evidence.observedText.some(
            text =>
              sourceTime >= text.start &&
              sourceTime < text.end &&
              ` ${copyKey(text.text)} `.includes(` ${key} `)
          )
        )
          record({
            reason: "repeated-source-text",
            detail: "The graphic repeats text already visible in the source.",
          });
      }
    }
    for (const peer of effective) {
      if (peer.id === graphicClip.id || !peer.graphic || peer.hidden) continue;
      const peerBounds = graphicSelectionBounds(
        peer,
        time,
        canvas.width,
        canvas.height
      );
      const peerGraphic = normalizeGraphic(peer.graphic);
      if (!peerBounds || !peerGraphic) continue;
      const peerFrame = graphicFrame(
        peerGraphic,
        peer.inPoint + (time - peer.start) * (peer.speed ?? 1),
        peer.graphicDuration ?? peer.outPoint ?? peer.duration
      );
      if (peerFrame.opacity <= 0.05) continue;
      const peerAreas = graphicPaintBounds(peer, time, canvas, true);
      if (painted.some(area => peerAreas.some(peerArea => paintIntersects(area, peerArea))))
        record({
          reason: "competing-text",
          detail: "The graphic overlaps another visible graphic.",
        });
    }
    const preset = getCaptionPreset(
      project.captionStyle,
      project.captionAppearance
    );
    const captions = displayCaptions.filter(
      segment =>
        segment.start <= time && segment.end > time && segment.text.trim()
    );
    if (preset.animation === "motion") {
      const captionsPaint = motionCaptionBounds(
        captions,
        preset,
        time,
        project.frameRate ?? 30,
        canvas
      );
      if (
        painted.some(area =>
          captionsPaint.some(caption => paintIntersects(area, caption))
        )
      )
        record({
          reason: "competing-text",
          detail: "The graphic overlaps the editable caption layer.",
        });
      continue;
    }
    let captionWidth = 0,
      captionHeight = 0,
      captionShift = 0;
    for (const segment of captions) {
      const layout = sideCaptionLayout(segment, preset, displayCaptions);
      if (layout) {
        const bounds = sideCaptionBounds(layout, preset, canvas);
        if (painted.some(area => paintIntersects(area, bounds))) record({
          reason: "competing-text",
          detail: "The graphic overlaps the editable caption layer.",
        });
        continue;
      }
      const runs = captionRuns(segment, preset, time);
      const motion = captionMotion(
        segment,
        preset,
        time,
        project.frameRate ?? 30
      );
      if (!runs.length || motion.opacity <= 0.05) continue;
      const lines = runs
        .map(run => run.text)
        .join("")
        .split("\n");
      captionWidth = Math.max(
        captionWidth,
        (((Math.max(...lines.map(line => captionLineWidth(line, preset))) +
          2 * preset.outline) *
          canvas.width) /
          100) *
          motion.scale
      );
      captionHeight +=
        (((lines.length * preset.size * 1.2 + 2 * preset.outline) *
          canvas.width) /
          100) *
        Math.max(1, motion.scale);
      captionShift = Math.max(
        captionShift,
        (Math.abs(motion.y) * canvas.width) / 100
      );
    }
    if (captionWidth && captionHeight) {
      const captionBounds = {
        x: (canvas.width - captionWidth) / 2,
        y:
          (preset.position === "top"
            ? (canvas.height * preset.margin) / 100
            : canvas.height * (1 - preset.margin / 100) - captionHeight) -
          captionShift,
        width: captionWidth,
        height: captionHeight + 2 * captionShift,
      };
      if (painted.some(area => paintIntersects(area, captionBounds)))
        record({
          reason: "competing-text",
          detail: "The graphic overlaps the editable caption layer.",
        });
    }
  }
  if (
    (intent === "automatic" || intent === "source-design" || intent === "editorial-cue") &&
    ["text", "callout"].includes(graphic.kind)
  ) {
    const words = [
      graphic.text,
      graphic.secondaryText ?? "",
      ...nativeGraphicExtraCopy(graphic),
    ]
      .join(" ")
      .trim()
      .split(/\s+/u)
      .filter(Boolean).length;
    if (visibleTime + 1 / 30 < Math.max(0.6, words / 4))
      record({
        reason: "reading-time",
        detail: "The graphic has too little settled reading time for its copy.",
      });
  }
  return [...problems.values()];
}
