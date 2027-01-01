import { useEffect, useRef, useState } from "react";
import { useUiText } from "@/lib/i18n/ui";
import {
  captureUploadRequestScope,
  platformApi,
  verifyUploadRequestScope,
  type UploadRequestScope,
} from "@/lib/platform-api";
import { useWorkspace } from "@/providers/workspace";

type CostFile = { body: Blob; name: string; scope: UploadRequestScope };

/** No permanent href to private data. Recheck the original identity even when
 * saving a second copy, before React learns of a login or workspace change. */
export function OwnerCostExport() {
  const ui = useUiText();
  const { canSubmitForWorkspace } = useWorkspace();
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [file, setFile] = useState<CostFile>();
  useEffect(() => () => pending.current?.abort(), []);

  async function download(saved?: CostFile) {
    if (pending.current) return;
    const run = new AbortController();
    pending.current = run;
    setBusy(true);
    setFailed(false);
    setFile(undefined);
    try {
      const scope = saved?.scope ?? (await captureUploadRequestScope());
      run.signal.throwIfAborted();
      if (!canSubmitForWorkspace(scope)) throw new Error();
      const next = saved ?? (await readReport(scope, run.signal));
      await verifyUploadRequestScope(scope);
      run.signal.throwIfAborted();
      if (!canSubmitForWorkspace(scope)) throw new Error();
      setFile(next);
      const link = document.createElement("a");
      const url = URL.createObjectURL(next.body);
      link.download = next.name;
      link.href = url;
      link.hidden = true;
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        // Let asynchronous browser downloads acquire the Blob before revocation.
        window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      }
    } catch {
      if (!run.signal.aborted) setFailed(true);
    } finally {
      if (!run.signal.aborted) setBusy(false);
      pending.current = null;
    }
  }

  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-4">
      <button
        type="button"
        onClick={() => void download()}
        disabled={busy}
        aria-busy={busy}
        className="max-w-full whitespace-normal rounded-lg border border-border px-3 py-2 text-start text-sm font-medium hover:bg-surface-raised disabled:opacity-50"
      >
        {ui("Download AI costs · 7 days")}
      </button>
      {file && (
        <button
          type="button"
          disabled={busy}
          className="text-sm text-primary underline underline-offset-4"
          onClick={() => void download(file)}
        >
          {ui("Download")}
        </button>
      )}
      <p className="basis-full text-xs leading-relaxed text-foreground/70">
        {ui(
          "Your account only. Up to 2,000 recent calls. Missing costs are unknown."
        )}
      </p>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {ui("Operations could not load.")}
        </p>
      )}
    </div>
  );
}

async function readReport(
  scope: UploadRequestScope,
  signal: AbortSignal
): Promise<CostFile> {
  const report = await platformApi.myAiCosts(scope, signal);
  if (
    report.format !== "reel-operator-costs-v1" ||
    !Array.isArray(report.calls) ||
    !Array.isArray(report.receipts)
  )
    throw new Error();
  return {
    scope,
    name: "reelassati-ai-" + new Date().toISOString().slice(0, 10) + ".json",
    body: new Blob([JSON.stringify(report, null, 2)], {
      type: "application/json",
    }),
  };
}
