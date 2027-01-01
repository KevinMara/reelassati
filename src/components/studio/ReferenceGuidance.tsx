import { useTranslation } from "react-i18next";
import { decodeReferenceBrief } from "@contracts/reference-brief";
import {
  EDIT_REFERENCE_ASPECTS,
  SCRIPT_REFERENCE_ASPECTS,
  referenceMomentLimit,
  type ReferenceEvidence,
} from "@/lib/reference-evidence";

type Ui = (label: string) => string;

export function referenceAspectLabel(aspect: string, ui: Ui) {
  switch (aspect) {
    case "Cut pacing": return ui("Pacing");
    case "Framing and color": return ui("Framing") + " · " + ui("Color");
    case "Caption treatment": return ui("Captions");
    case "Transitions and graphics": return ui("Transitions") + " · " + ui("Graphics");
    case "Music mood and sound placement": return ui("Sound");
    default: return ui(aspect);
  }
}

// A display projection only. Neither this text nor its translations go to the planner.
const aspectGroups: readonly (readonly string[])[] = [EDIT_REFERENCE_ASPECTS, SCRIPT_REFERENCE_ASPECTS];
const defaults = new Set([
  "No reference summary was established.",
  "Caption visibility was not established.",
  "Audio was not assessed.",
]);

function prose(value: unknown, id?: string) {
  if (typeof value !== "string") return "";
  const text = value.trim();
  if (!text || defaults.has(text) || (id && text.includes(id)) ||
      /reference evidence|reference timestamps describe|(?:source)?assetId|technicalParameters|selectedAspects|\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b|[{}]|^\s*\[\s*"/i.test(text))
    return "";
  return text;
}

type Evidence = ReferenceEvidence & {
  audio: { reviewPresence?: unknown; measured?: { basis?: unknown } };
};

function read(brief: string) {
  const data = decodeReferenceBrief(brief) as Evidence | undefined;
  if (!data) return prose(brief);
  if (data.version !== 1 || data.source?.clock !== "source" ||
      typeof data.source.assetId !== "string" || !data.source.assetId.trim() ||
      !Number.isFinite(data.source.duration) || data.source.duration <= 0 ||
      !Array.isArray(data.selectedAspects) || !data.selectedAspects.length ||
      !aspectGroups.some(group => data.selectedAspects.length <= group.length &&
        data.selectedAspects.every(a => group.includes(a))) ||
      new Set(data.selectedAspects).size !== data.selectedAspects.length ||
      !Array.isArray(data.observations)) return "";
  return data;
}

function Note({ text, ui }: { text: string; ui: Ui }) {
  if (!text) return null;
  const body = <p dir="auto" className="whitespace-pre-wrap">{text}</p>;
  if (text.length <= 280) return body;
  return (
    <details className="group/note">
      <summary className="cursor-pointer">
        <bdi className="group-open/note:hidden">{Array.from(text).slice(0, 220).join("")}… </bdi>
        <span className="underline">{ui("Show details")}</span>
      </summary>
      {body}
    </details>
  );
}

export function ReferenceGuidance({ brief, summaryOnly = false }: {
  brief: string; summaryOnly?: boolean;
}) {
  const { t: ui, i18n } = useTranslation("ui");
  const data = read(typeof brief === "string" ? brief.trim() : "");
  const layout = "mt-2 min-w-0 space-y-2 whitespace-normal text-xs leading-relaxed [overflow-wrap:anywhere]";
  if (typeof data === "string")
    return <div className={layout}><Note text={data || ui("Preview unavailable")} ui={ui} /></div>;

  const { source, captions, audio, selectedAspects } = data;
  const time = new Intl.NumberFormat(i18n.resolvedLanguage || i18n.language || "en", {
    style: "unit", unit: "second", maximumFractionDigits: 3,
  });
  const clean = (text: unknown) => prose(text, source.assetId);
  const summary = clean(data.summary);
  const reviewLimits = (
    <p className="text-foreground/70">
      {data.observationSource !== "insights" && <>{ui("Editorial estimates")} · </>}
      {ui("No measured audience response implied")}
    </p>
  );
  if (summaryOnly)
    return summary ? <div className={layout}><Note text={summary} ui={ui} />{reviewLimits}</div> : null;

  const shots = selectedAspects.includes("Cut pacing") &&
    data.observationSource === "insights" && data.pacingGuidance?.basis === "review-estimate" &&
    data.pacingGuidance.shotSeconds;
  const state = (value: unknown) =>
    value === "present" ? ui("Present") : value === "absent" ? ui("Absent") : ui("Unknown");
  const measured = audio?.measured?.basis === "local-decoded-channels-v1";
  const moments = data.observations.slice(0, referenceMomentLimit(data))
    .filter(row => row?.sourceAssetId === source.assetId &&
      Number.isFinite(row.start) && Number.isFinite(row.end) &&
      row.start >= 0 && row.start < row.end && row.end <= source.duration &&
      clean(row.note))
    .sort((a, b) => a.start - b.start)
    .map(({ start, end, note }, index) => (
      <li key={index}>
        <bdi className="tabular-nums text-foreground/70">
          {time.format(start)} – {time.format(end)}
        </bdi>
        <Note text={note.trim()} ui={ui} />
      </li>
    ));
  return (
    <div className={layout}>
      <div>
        <strong>{ui("Reference video")} · <bdi>{time.format(source.duration)}</bdi></strong>
        <p className="text-foreground/70">{ui("Selected")} · {selectedAspects.map(a => referenceAspectLabel(a, ui)).join(" · ")}</p>
      </div>
      <Note text={summary} ui={ui} />
      {reviewLimits}
      {shots && [shots.short, shots.typical, shots.long].every(Number.isFinite) &&
        shots.short >= 0.1 && shots.short <= shots.typical && shots.typical <= shots.long &&
        shots.long <= Math.min(180, source.duration) && (
          <div>
            <strong>{ui("Pacing")}</strong> · {ui("Editorial estimates")}
            <p>{ui("Short shot")} <bdi>{time.format(shots.short)}</bdi> · {" "}
              {ui("Typical shot")} <bdi>{time.format(shots.typical)}</bdi> · {" "}
              {ui("Long shot")} <bdi>{time.format(shots.long)}</bdi></p>
          </div>
      )}
      {selectedAspects.includes("Caption treatment") && (
        <div>
          <strong>{ui("Captions")}</strong> · {state(captions?.presence)}
          <Note text={clean(captions?.note)} ui={ui} />
        </div>
      )}
      {selectedAspects.includes("Music mood and sound placement") && (
        <div>
          <strong>{ui("Sound")}</strong> · {state(audio?.presence)}
          {measured && <p>{ui("Audio evidence")} · {state(audio.reviewPresence)}</p>}
          <Note text={clean(audio?.note)} ui={ui} />
        </div>
      )}
      {moments.length > 0 && (
        <div>
          <strong>{ui("Source time")}</strong>
          {Number.isSafeInteger(data.sampledFrom) && data.sampledFrom! > moments.length && (
            <bdi className="ms-2 tabular-nums text-foreground/70">{moments.length} / {data.sampledFrom}</bdi>
          )}
          <ol className="mt-1 space-y-2">{moments.slice(0, 2)}</ol>
          {moments.length > 2 && (
            <details className="mt-2">
              <summary className="cursor-pointer">{ui("Show all moments")}</summary>
              <ol className="mt-1 space-y-2" start={3}>{moments.slice(2)}</ol>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
