import { getUiLocale, useUiText } from "@/lib/i18n/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { StudioSelect } from "@/components/ui/studio-select";
import { editableImage, IMAGE_EDIT_MAX_BYTES } from "@contracts/image-edit";
import { imageEditSource } from "@/lib/image-edit-source";
import { motion } from "framer-motion";
import {
  AlertCircle,
  Download,
  Image as ImageIcon,
  Loader2,
  Sparkles,
} from "lucide-react";
import type { Asset, WorkspaceEvent } from "@contracts/workspace";
import { captureUploadRequestScope, PlatformApiError, platformApi, verifyUploadRequestScope } from "@/lib/platform-api";
import { workspaceLoadMessages } from "@/lib/i18n/workspace-load-issue";
import { textAttempt } from "@/lib/text-attempt";
import { useWorkspace } from "@/providers/workspace";
import { CREDIT_QUOTE_CHANGED, UNCONFIRMED_EDITORIAL_DELIVERY } from "@contracts/action-tariff";
import { PICTURE_SIZE_MISMATCH } from "@contracts/image-container";
import { quoteWorkspace } from "@/lib/quote-workspace";
import { AiProvenanceBadge } from "@/components/compliance/AiProvenanceBadge";
import { EditAssetLink } from "@/components/studio/EditAssetLink";
import posthog from "@/lib/posthog";
import { imageCreditCost, imageEditCreditCost } from "@contracts/billing";

const RATIOS = ["1:1", "4:3", "3:4", "16:9", "9:16"] as const;

function createEvent(asset: Asset): WorkspaceEvent {
  return {
    id: crypto.randomUUID(),
    type: "generation",
    label: "Image generated",
    detail: asset.name,
    createdAt: new Date().toISOString(),
  };
}

function previewRatio(ratio: (typeof RATIOS)[number]) {
  if (ratio === "9:16") return "aspect-[9/16]";
  if (ratio === "16:9") return "aspect-video";
  if (ratio === "4:3") return "aspect-[4/3]";
  if (ratio === "3:4") return "aspect-[3/4]";
  return "aspect-square";
}

export default function ImageGenerator() {
  const { workspace } = useWorkspace();
  const { ownerEmail, brandId } = quoteWorkspace(workspace.profile.email);
  return <ImageWorkspace key={JSON.stringify([ownerEmail, brandId])} />;
}

function ImageWorkspace() {
  const ui = useUiText();
  const { workspace, capabilities, loading, updateWorkspace, saveConflict, canSubmitForWorkspace } = useWorkspace();
  const purchasesPaused = loading || saveConflict;
  const quotedFor = quoteWorkspace(workspace.profile.email);
  const [assetName, setAssetName] = useState("Untitled image");
  const [prompt, setPrompt] = useState("");
  const [aspectRatio, setAspectRatio] =
    useState<(typeof RATIOS)[number]>("1:1");
  const [resolution, setResolution] = useState<"1K" | "2K">("1K");
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [containsRealPerson, setContainsRealPerson] = useState(false);
  const [realPersonConsentConfirmed, setRealPersonConsentConfirmed] =
    useState(false);
  const [generating, setGenerating] = useState(false);
  const [resultAsset, setResultAsset] = useState<Asset | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recentImages = useMemo(
    () => workspace.assets.filter(asset => asset.kind === "image").slice(0, 6),
    [workspace.assets]
  );
  const sources = useMemo(() => workspace.assets.filter(editableImage), [workspace.assets]);
  const [sourceId, setSourceId] = useState("");
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof imageEditSource>>>();
  const [editConfirmed, setEditConfirmed] = useState(false);
  const preparation = useRef<AbortController | null>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      preparation.current?.abort();
    };
  }, []);
  const editing = Boolean(sourceId);
  const selected = sources.find(item => item.id === sourceId);
  const current = preview && selected?.id === preview.id && selected.size === preview.size &&
    selected.createdAt === preview.createdAt ? preview : undefined;
  const ready = editing ? capabilities.imageEditing : capabilities.imageGeneration;
  const imageCost = editing ? imageEditCreditCost(resolution) :
    imageCreditCost(resolution, capabilities.specialistModels);
  const needsSource = editing && (!current || !editConfirmed);

  const invalidateAttestation = () => {
    setEditConfirmed(false);
    setRightsConfirmed(false);
    setRealPersonConsentConfirmed(false);
  };

  const chooseSource = async (id: string) => {
    preparation.current?.abort();
    invalidateAttestation();
    setSourceId(id);
    setPreview(undefined);
    setResultAsset(null);
    setError(null);
    const asset = sources.find(candidate => candidate.id === id);
    if (!asset || !capabilities.imageEditing) return;
    const controller = new AbortController();
    preparation.current = controller;
    try {
      const loaded = await imageEditSource(asset, quotedFor, controller.signal);
      if (!controller.signal.aborted) setPreview(loaded);
    } catch {
      if (!controller.signal.aborted) {
        controller.abort();
        setError(ui("Choose a PNG or JPEG up to 8 MB from this Library."));
      }
    }
  };

  const generate = async () => {
    if (
      purchasesPaused || !ready || !imageCost || needsSource ||
      !assetName.trim() ||
      !prompt.trim() ||
      !rightsConfirmed ||
      (containsRealPerson && !realPersonConsentConfirmed) ||
      generating || pending.current
    ) {
      return;
    }
    pending.current = true;
    setGenerating(true);
    setResultAsset(null);
    setError(null);
    let attempt: Awaited<ReturnType<typeof textAttempt>> | undefined;
    let received = false;
    try {
      const terms = {
        acceptedCredits: imageCost,
        prompt: prompt.trim(),
        assetName: assetName.trim(),
        aspectRatio,
        resolution,
        rightsConfirmed: true as const,
        referenceContainsRealPerson: containsRealPerson,
        realPersonConsentConfirmed,
      };
      if (editing && (!current || !editConfirmed)) return;
      const source = editing && current ? {
        editConfirmed: true as const, sourceAssetId: current.id, sourceSha256: current.sourceSha256,
      } : undefined;
      const signal = editing ? preparation.current?.signal : undefined;
      const scope = await captureUploadRequestScope();
      if (!mounted.current || signal?.aborted) return;
      if (!canSubmitForWorkspace(scope) ||
          scope.ownerEmail !== quotedFor.ownerEmail || scope.brandId !== quotedFor.brandId ||
          (current && (scope.ownerId !== current.scope.ownerId ||
            scope.ownerEmail !== current.scope.ownerEmail || scope.brandId !== current.scope.brandId))) {
        setError(ui(workspaceLoadMessages.scope));
        return;
      }
      // Retire the opaque purchase only after the Library save. Reopening an
      // unchanged order after a disconnect must not buy another image.
      attempt = await textAttempt(source ? "/api/ai/image-edit" : "/api/ai/image",
        scope, { ...terms, ...source }, imageCost);
      // A slow cross-tab handoff may outlive the displayed workspace.
      if (!mounted.current || signal?.aborted || !canSubmitForWorkspace(scope)) {
        if (!attempt.retry) await attempt.finish();
        if (mounted.current && !signal?.aborted) setError(ui(workspaceLoadMessages.scope));
        return;
      }
      const purchase = {
        ...terms, requestId: attempt.fields.requestId, acceptedCredits: attempt.fields.acceptedCredits,
        ...(attempt.retry ? { recoverOnly: true as const } : {}),
      };
      const asset = source
        ? await platformApi.editImage({ ...purchase, ...source }, { quotedFor, scope, signal })
        : await platformApi.generateImage(purchase, { quotedFor, scope });
      received = true;
      await verifyUploadRequestScope(scope);
      if (!mounted.current || signal?.aborted) return;
      await updateWorkspace(current => ({
        ...current,
        ...(current.assets.some(candidate => candidate.id === asset.id) ? {} : {
          assets: [asset, ...current.assets],
          activity: [createEvent(asset), ...current.activity].slice(0, 100),
        }),
      }));
      await attempt.finish();
      if (!mounted.current || signal?.aborted) return;
      if (editing) invalidateAttestation();
      setResultAsset(asset);
      posthog?.capture("image_generation_completed", {
        aspect_ratio: aspectRatio,
        resolution,
      });
    } catch (cause) {
      // Keep the ID on an ambiguous disconnect. A confirmed rejection
      // permits another edit only after fresh consent.
      // A recovery probe can reach the Worker before the original POST.
      // During the handoff the missing row is not a definitive rejection.
      const awaitingClaim = attempt?.recentHandoff && cause instanceof PlatformApiError &&
        cause.status === 409 && cause.message === CREDIT_QUOTE_CHANGED;
      const rejected = !received && !awaitingClaim && cause instanceof PlatformApiError && cause.generationRejected;
      if (rejected) await attempt?.finish();
      if (!mounted.current) return;
      if (editing && rejected) invalidateAttestation();
      setError(
        received || awaitingClaim || (attempt && !rejected && (cause instanceof TypeError ||
          (cause instanceof PlatformApiError && (cause.status >= 500 || cause.pendingGeneration || cause.status === 200))))
          ? ui(UNCONFIRMED_EDITORIAL_DELIVERY)
          : cause instanceof Error
          ? cause.message
          : "The image could not be generated."
      );
    } finally {
      pending.current = false;
      if (mounted.current) setGenerating(false);
    }
  };

  return (
    <div className="creation-workspace mx-auto max-w-6xl">
      <div className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight">
          {ui("Image Generator")}
        </h1>
        <p className="mt-1.5 max-w-3xl text-sm text-foreground/60">
          {ui(
            "Create images for your content. Every result is saved to your media library."
          )}
        </p>
      </div>

      {!loading && !ready ? (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
          <div>
            <p className="text-sm font-medium">
              {ui("Image generation is temporarily unavailable")}
            </p>
            <p className="mt-1 text-xs text-foreground/70">
              {ui(
                "Your saved images and uploads remain available in the Library and Edit."
              )}
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="rounded-xl border border-border bg-surface p-5">
          {capabilities.imageEditing || editing ? (
            <div className="mb-5">
              <label className="block text-sm font-medium" htmlFor="edit-source">
                {ui("Source image")} · <bdi dir="ltr">{"PNG / JPEG ≤ "}{new Intl.NumberFormat(getUiLocale(), {
                  style: "unit", unit: "megabyte", unitDisplay: "short",
                }).format(IMAGE_EDIT_MAX_BYTES / (1024 * 1024))}</bdi>
              </label>
              <StudioSelect
                id="edit-source"
                className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                value={sourceId}
                disabled={generating}
                onChange={event => void chooseSource(event.target.value)}
              >
                <option value="">{ui("New image")}</option>
                {sources.map(item => (
                  <option value={item.id} key={item.id}>{item.name}</option>
                ))}
              </StudioSelect>
              {!sources.length ? (
                <Link to="/dashboard/library" className="mt-2 inline-flex text-sm text-primary">
                  {ui("Open Library")}
                </Link>
              ) : null}
              {editing && current ? (
                <img
                  src={current.url} alt={selected?.name ?? ui("Source image")}
                  className="mt-3 max-h-40 w-full rounded-lg bg-background object-contain"
                />
              ) : editing && (!selected || preview) ? (
                <p role="status">{ui("Choose a PNG or JPEG up to 8 MB from this Library.")}</p>
              ) : editing && !error ? (
                <Loader2 className="mt-3 h-4 w-4 animate-spin" aria-label={ui("Source image")} />
              ) : null}
            </div>
          ) : null}
          <label className="block text-sm font-medium" htmlFor="image-prompt">
            {ui("Describe the image")}
          </label>
          <textarea
            id="image-prompt"
            value={prompt}
            disabled={editing && generating}
            maxLength={4000}
            rows={6}
            onChange={event => {
              setPrompt(event.target.value);
              invalidateAttestation();
            }}
            placeholder={ui("A high-contrast editorial product shot with...")}
            className="mt-2 w-full resize-y rounded-lg border border-border bg-background px-3 py-3 text-sm leading-relaxed"
          />
          <p className="mt-1 text-right text-xs text-foreground/70">
            {prompt.length}/4000
          </p>

          <label
            className="mt-4 block text-xs font-medium"
            htmlFor="image-name"
          >
            {ui("Image name")}
          </label>
          <input
            id="image-name"
            value={assetName}
            disabled={editing && generating}
            maxLength={110}
            onChange={event => {
              setAssetName(event.target.value);
              if (editing) invalidateAttestation();
            }}
            placeholder={ui("Summer launch — hero image")}
            className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
          />

          <fieldset disabled={editing && generating} className="mt-5">
            <legend className="mb-2 text-xs font-medium">
              {ui("Aspect ratio")}
            </legend>
            <div className="grid grid-cols-5 gap-2">
              {RATIOS.map(ratio => (
                <button
                  key={ratio}
                  type="button"
                  aria-pressed={aspectRatio === ratio}
                  onClick={() => {
                    setAspectRatio(ratio);
                    if (editing && aspectRatio !== ratio) invalidateAttestation();
                  }}
                  className={`rounded-lg border px-2 py-2 text-xs font-medium ${
                    aspectRatio === ratio
                      ? "border-primary bg-primary/5 text-primary"
                      : "border-border bg-background"
                  }`}
                >
                  {ratio}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset disabled={editing && generating} className="mt-4">
            <legend className="mb-2 text-xs font-medium">
              {ui("Resolution")}
            </legend>
            <div className="grid grid-cols-2 gap-2">
              {(["1K", "2K"] as const).map(value => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={resolution === value}
                  onClick={() => {
                    setResolution(value);
                    if (editing && resolution !== value) invalidateAttestation();
                  }}
                  className={`rounded-lg border py-2 text-xs font-medium ${
                    resolution === value
                      ? "border-primary bg-primary/5 text-primary"
                      : "border-border bg-background"
                  }`}
                >
                  {value}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="mt-5 space-y-2 rounded-lg border border-border bg-background p-3 text-xs leading-relaxed">
            <label className="flex items-start gap-2 text-foreground/65">
              <input
                type="checkbox"
                disabled={editing && generating}
                checked={rightsConfirmed}
                onChange={event => setRightsConfirmed(event.target.checked)}
                className="mt-0.5 accent-primary"
              />
              <span>
                {ui("I may use this prompt, its brands, and its likenesses.")}
              </span>
            </label>
            <label className="flex items-start gap-2 text-foreground/65">
              <input
                type="checkbox"
                disabled={editing && generating}
                checked={containsRealPerson}
                onChange={event => {
                  setContainsRealPerson(event.target.checked);
                  invalidateAttestation();
                }}
                className="mt-0.5 accent-primary"
              />
              <span>
                {editing ? ui("The prompt or a reference depicts an identifiable real person or imitates their voice.") :
                  ui("The image will depict an identifiable real person.")}
              </span>
            </label>
            {editing ? (
              <label className="flex items-start gap-2 text-foreground/65">
                <input
                  type="checkbox" checked={editConfirmed} disabled={!current || generating}
                  onChange={event => setEditConfirmed(event.target.checked)}
                  className="mt-0.5 accent-primary"
                />
                <span>{ui("I allow the image provider to edit a copy of this image. My original stays in the Library.")}</span>
              </label>
            ) : null}
            {containsRealPerson ? (
              <label className="flex items-start gap-2 text-foreground/65">
                <input
                  type="checkbox"
                  disabled={editing && generating}
                  checked={realPersonConsentConfirmed}
                  onChange={event =>
                    setRealPersonConsentConfirmed(event.target.checked)
                  }
                  className="mt-0.5 accent-primary"
                />
                <span>
                  {ui(
                    "I hold documented consent or another verified legal basis."
                  )}
                </span>
              </label>
            ) : null}
          </div>

          {!purchasesPaused && editing && error ? (
            <p className="mt-3 text-sm text-red-500" role="alert">
              {error === CREDIT_QUOTE_CHANGED || error === PICTURE_SIZE_MISMATCH ? ui(error) : error}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => void generate()}
            disabled={
              purchasesPaused || !ready || !imageCost || needsSource ||
              !assetName.trim() ||
              !prompt.trim() ||
              !rightsConfirmed ||
              (containsRealPerson && !realPersonConsentConfirmed) ||
              generating
            }
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-primary py-2.5 text-sm font-medium text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            {generating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />{" "}
                {ui("Generating image")}
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" /> {editing ? ui("Edit a copy ·") : ui("Generate image ·")}{" "}
                {imageCost} {ui("credits")}
              </>
            )}
          </button>
          <p className="mt-2 text-center text-xs text-foreground/65">
            {ui("Credits are returned automatically if generation fails.")}
          </p>
        </section>

        <div className="space-y-4">
          <section className="rounded-xl border border-border bg-surface p-5">
            {resultAsset ? (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">{resultAsset.name}</p>
                    <p className="mt-0.5 text-xs text-foreground/65">
                      {ui("Saved to your image library")}
                    </p>
                  </div>
                  <AiProvenanceBadge provenance={resultAsset.provenance} />
                </div>
                <div
                  className={`mx-auto max-h-[620px] overflow-hidden rounded-lg bg-black ${previewRatio(aspectRatio)}`}
                >
                  <img
                    src={resultAsset.url}
                    alt={resultAsset.name}
                    className="h-full w-full object-contain"
                  />
                </div>
                <EditAssetLink
                  assetId={resultAsset.id}
                  label={ui("Add image to Edit")}
                  className="mt-4"
                />
                <a
                  href={resultAsset.url}
                  download={resultAsset.name}
                  className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-border bg-background py-2 text-sm font-medium hover:border-primary/45"
                >
                  <Download className="h-4 w-4" /> {ui("Download image")}
                </a>
              </motion.div>
            ) : (
              <div className="flex min-h-[320px] flex-col items-center justify-center text-center">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10">
                  <ImageIcon className="h-5 w-5 text-primary" />
                </span>
                <p className="mt-4 text-sm font-medium">
                  {ui("Your generated image will appear here")}
                </p>
                <p className="mt-1 max-w-sm text-xs leading-relaxed text-foreground/65">
                  {ui(
                    "Name it, describe it, choose its format, and generate. The saved result is immediately available inside Edit."
                  )}
                </p>
              </div>
            )}
          </section>

          {recentImages.length ? (
            <section className="rounded-xl border border-border bg-surface p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-medium">{ui("Recent images")}</h2>
                <span className="text-xs text-foreground/60">
                  {ui("Connected library")}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {recentImages.map(asset => (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => setResultAsset(asset)}
                    className="overflow-hidden rounded-lg border border-border bg-background text-left hover:border-primary/40"
                    title={asset.name}
                  >
                    <img
                      src={asset.url}
                      alt=""
                      loading="lazy"
                      className="aspect-square w-full object-cover"
                    />
                    <span className="block truncate px-2 py-1.5 text-xs">
                      {asset.name}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {!purchasesPaused && !editing && error ? (
            <div className="flex items-start gap-2 rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-500">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error === CREDIT_QUOTE_CHANGED || error === PICTURE_SIZE_MISMATCH ? ui(error) : error}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
