import { useEffect, useMemo, useRef, useState } from "react";
import type { EditProject, WorkspaceDocument } from "@contracts/workspace";
import { activeEditorProjects } from "@/lib/editor-run-lock";
import { analyzerTextTarget, confirmAnalyzerCorrection, inspectLabel, stableLabel, type LabelSamples, previewAnalyzerCorrection } from "@/lib/analyzer-correction";
import { useUiText } from "@/lib/i18n/ui";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { effectiveTimelineClips } from "@contracts/timeline-mixer";
import { workspaceSaveError } from "@/lib/workspace-save-error";
import { TimelinePreview } from "./TimelinePreview";

export type SaveCorrection = (
  label: string,
  transform: (project: EditProject, workspace: WorkspaceDocument) => EditProject
) => Promise<WorkspaceDocument | void>;

type Props = {
  runKey: string;
  project: EditProject;
  workspace: WorkspaceDocument;
  save: SaveCorrection;
  disabled: boolean;
  onFinished: (summary: string) => void;
};

export function AnalyzerCorrection(props: Props) {
  const ui = useUiText();
  const { project, workspace } = props;
  // An optimistic workspace update can add the layer before save resolves.
  // Keep the receipt and error message above the conditional editing form.
  const [error, setError] = useState("");
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const target = useMemo(() => analyzerTextTarget(project, workspace), [project, workspace]);
  const actions = project.analyzerOptimization?.selection?.actions;
  if (!Array.isArray(actions) || actions.length !== 1 || typeof actions[0]?.label !== "string" ||
      typeof actions[0]?.action !== "string" || !Number.isFinite(actions[0]?.start) ||
      !Number.isFinite(actions[0]?.end)) return null;
  const selected = actions[0];
  return <section className="mb-4 space-y-2 rounded-xl border border-border p-3 text-xs">
    <strong><bdi>{selected.label}</bdi> · <bdi dir="ltr">{selected.start}–{selected.end}s</bdi></strong>
    <p dir="auto" className="break-words">{selected.action}</p>
    {"reason" in target ? <p>{ui(target.reason)}</p> :
      <TextCorrection key={target.binding} {...props} target={target} setError={setError}
        onFinished={label => { if (mounted.current) props.onFinished(label); }} />}
    {error && <p role="alert">{ui(error)}</p>}
  </section>;
}

type Target = Exclude<ReturnType<typeof analyzerTextTarget>, { reason: string }>;

function TextCorrection({ runKey, project, save, disabled, onFinished, target, setError }: Props & {
  target: Target;
  setError: (message: string) => void;
}) {
  const ui = useUiText();
  const [words, setWords] = useState("");
  const [open, setOpen] = useState(false);
  const [samples, setSamples] = useState<LabelSamples | null>();
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    void inspectLabel(target, signal).then(result => {
      if (!signal.aborted) setSamples(stableLabel(target, result) ? result : null);
    }).catch(() => {
      if (!signal.aborted) setSamples(null);
    });
    return () => controller.abort();
  }, [open, target]);
  const [saving, setSaving] = useState(false);
  const [previewBlocked, setPreviewBlocked] = useState(true);
  const [time, setTime] = useState((target.start + target.end) / 2);
  const [original, setOriginal] = useState(false);
  const preview = useMemo(() => words && previewAnalyzerCorrection(target, words), [target, words]);
  const card = preview && "candidate" in preview ? preview.candidate : undefined;
  const label = ui("Replace this text only · no AI credits");
  async function apply() {
    if (!samples || !card || original || previewBlocked || saving || disabled || activeEditorProjects.has(runKey)) return;
    activeEditorProjects.add(runKey);
    setSaving(true);
    setError("");
    try {
      const id = crypto.randomUUID();
      const saved = await save(label, confirmAnalyzerCorrection(target, words, id, samples));
      const receipt = saved?.projects.find(p => p.id === project.id);
      const clip = receipt && effectiveTimelineClips(receipt).find(c => c.id === id);
      const source = receipt?.clips.find(c => c.id === project.clips[0].id);
      if (!receipt || receipt.clips.length !== 2 || !source || source.assetId !== target.source.id ||
          source.start !== project.clips[0].start || source.inPoint !== project.clips[0].inPoint ||
          source.outPoint !== project.clips[0].outPoint || source.hidden ||
          (source.speed ?? 1) !== (project.clips[0].speed ?? 1) ||
          JSON.stringify(receipt.analyzerOptimization?.selection) !== JSON.stringify(project.analyzerOptimization?.selection) ||
          !clip || clip.track !== "overlay" || clip.hidden || clip.locked || clip.start !== card.start ||
          clip.duration !== card.duration || clip.inPoint !== 0 || clip.outPoint !== card.outPoint ||
          (clip.speed ?? 1) !== 1 || JSON.stringify(normalizeGraphic(clip.graphic)) !== JSON.stringify(card.graphic)) {
        setError("Your edit changed. Please try again with the current timeline.");
        return;
      }
      onFinished(label);
    } catch (cause) {
      setError(cause instanceof Error && cause.message === "Your edit changed. Please try again with the current timeline."
        ? cause.message : workspaceSaveError(cause));
    } finally {
      activeEditorProjects.delete(runKey);
      setSaving(false);
    }
  }
  return <details onToggle={event => {
    setOpen(event.currentTarget.open);
    setSamples(undefined);
  }}>
    <summary className="cursor-pointer font-medium text-primary">{label}</summary>
    {open && !samples && <p role="status">{ui(samples === null ?
      "Could not verify the text position and timing. Place the graphic manually." : "Preparing source…")}</p>}
    {open && samples && <fieldset disabled={disabled || saving} className="mt-2 space-y-2">
      <p>{ui("Original")} · <bdi dir="ltr">{target.text.start}–{target.text.end}s</bdi> · <bdi>“{target.text.text}”</bdi></p>
      <label className="block">
        {ui("New text")}
        <input dir="auto" value={words} maxLength={80} onChange={event => {
          setWords(event.target.value);
          setOriginal(false);
          setError("");
        }} className="mt-1 block w-full rounded-md border border-border bg-background p-2" />
      </label>
      {preview && "reason" in preview && <p role="status">{ui(preview.reason)}</p>}
      {card && <>
        <div className="relative h-[min(56dvh,32rem)] overflow-hidden">
          <TimelinePreview project={original ? project : { ...project, clips: [...project.clips, card] }}
            assets={[target.source]} time={time} playing={false} prepareNativeTransitions={false}
            onBufferingChange={setPreviewBlocked} />
        </div>
        <label className="block">
          {ui("Review on the timeline")} · <bdi dir="ltr">{target.start}–{target.end}s</bdi>
          <input type="range" min={target.start} max={Math.max(target.start, target.end - 0.001)}
            step="any" value={time} onChange={event => setTime(event.target.valueAsNumber)}
            className="block w-full" />
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={original} onChange={event => setOriginal(event.target.checked)} />
          {ui("Original")}
        </label>
        <button type="button" disabled={original || previewBlocked} onClick={() => void apply()}
          className="rounded-lg bg-primary px-3 py-2 text-primary-foreground disabled:opacity-40">{label}</button>
      </>}
    </fieldset>}
  </details>;
}
