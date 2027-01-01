import {
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link } from "react-router-dom";
import { useUiText, getUiLocale } from "@/lib/i18n/ui";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspace } from "@/providers/workspace";
import { selectedBrand } from "@/lib/workspace-scope";
import { LocalEdits, type LocalDelivery } from "@/lib/local-edit-comparison";
import {
  hasPublishedEdit,
  publishedEditOutcome,
  scopedEdit,
  type EditScope,
  type EditVerdict,
} from "@contracts/edit-outcomes";
import type { EditProject, WorkspaceDocument } from "@contracts/workspace";
import type { SocialAnalyticsResponse } from "@contracts/social-analytics";

const masked = "ph-no-capture ph-mask";
const secondary =
  "ph-no-capture rounded-lg border border-border px-3 py-2 text-start hover:bg-foreground/5 disabled:opacity-50";
type Session = NonNullable<React.ContextType<typeof LocalEdits>>;
type Props = {
  project: EditProject;
  delivery: () => LocalDelivery | undefined;
};

function signed(
  user: { email: string; id: string } | null,
  workspace: WorkspaceDocument
): EditScope | undefined {
  const ownerEmail = user?.email.toLowerCase();
  if (
    !user?.id ||
    !ownerEmail ||
    ownerEmail !== workspace.profile.email.toLowerCase()
  )
    return;
  try {
    return { ownerId: user.id, ownerEmail, brandId: selectedBrand(ownerEmail) };
  } catch {
    return;
  }
}
const letter = (i: number) => String.fromCharCode(65 + i);

export function LocalEditComparison(props: Props) {
  const session = useContext(LocalEdits);
  if (!session) return null;
  return <Compare session={session} {...props} />;
}

function Compare({ session, project, delivery }: Props & { session: Session }) {
  const { workspace, getWorkspaceSnapshot, saving, error } = useWorkspace();
  const { user } = useAuth();
  const versions = useSyncExternalStore(
    session.subscribe,
    session.read,
    session.read
  );
  const ui = useUiText();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
    },
    []
  );
  const scope = signed(user, workspace);
  if (!scope) return null;
  const same = versions.every(v => scopedEdit(scope, project.id) === v.project);
  const choices: Record<EditVerdict, string> = {
    keep: ui("Keep as is"),
    corrected: ui("I made corrections"),
    redo: ui("I would start over"),
    reject: ui("Reject"),
    unrated: ui("No verdict"),
  };
  const save = async (verdict: EditVerdict) => {
    if (!same || busy || saving || error || pending.current) return;
    const run = new AbortController();
    pending.current = run;
    setFailed(false);
    setBusy(true);
    const ok = await session.record({
      consent: true,
      project,
      verdict,
      signal: run.signal,
      delivery,
      current: () => {
        const snapshot = getWorkspaceSnapshot();
        const active = signed(user, snapshot);
        if (active && active.brandId === scope.brandId)
          return { scope: active, workspace: snapshot };
      },
    });
    if (!run.signal.aborted) {
      pending.current = null;
      setFailed(!ok);
      setBusy(false);
    }
  };
  function clear() {
    pending.current?.abort();
    pending.current = null;
    session.clear();
    setBusy(false);
    setFailed(false);
  }
  return (
    <details
      className={
        masked +
        " mt-3 rounded-xl border border-border p-3 text-xs leading-relaxed"
      }
    >
      <summary className="ph-no-capture cursor-pointer font-medium">
        {ui("Compare edits privately")}
      </summary>
      <p className="mt-2 text-foreground/75">
        {ui(
          "Choose below to keep your verdict, change counts and export ID for two edits in this tab. No upload or training. Reload to clear."
        )}
      </p>
      {same && (
        <div className="mt-2 flex flex-wrap gap-2">
          {(Object.keys(choices) as EditVerdict[]).map(choice => (
            <button
              key={choice}
              type="button"
              className={secondary}
              disabled={busy || saving || Boolean(error)}
              onClick={() => void save(choice)}
            >
              {choices[choice]}
            </button>
          ))}
        </div>
      )}
      {(failed || !same) && (
        <p role="alert" className="mt-2 text-destructive">
          {ui(
            "Check the project, footage and export. Clear the comparison to start again."
          )}
        </p>
      )}
      <div role="status" aria-live="polite">
        {busy && <p>{ui("Saving…")}</p>}
        {same &&
          versions.map((v, i) => (
            <div
              key={v.version}
              className="mt-2 rounded-lg bg-foreground/5 p-2"
            >
              <p className="font-medium">
                <bdi>{letter(i)}</bdi> · {choices[v.verdict]} ·{" "}
                {v.seconds.toLocaleString(getUiLocale(), {
                  maximumFractionDigits: 2,
                })}{" "}
                s
              </p>
              <p>
                {ui(
                  "Active {{active}} · Undone {{undone}} · Rejected {{rejected}}",
                  { active: v.active, undone: v.undone, rejected: v.rejected }
                )}
              </p>
              <p>
                {[
                  v.hasStyle && ui("Saved style"),
                  v.delivery &&
                    (v.delivery.asset
                      ? ui("Saved to Library")
                      : ui("Ready to download")),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {hasPublishedEdit(scope, workspace, v) && (
                <Link
                  className="ph-no-capture underline"
                  to="/dashboard/analytics"
                >
                  {ui("Published")} · {ui("Analytics")}
                </Link>
              )}
            </div>
          ))}
      </div>
      {(busy || versions.length > 0) && (
        <button type="button" className={secondary + " mt-2"} onClick={clear}>
          {ui("Clear comparison")}
        </button>
      )}
    </details>
  );
}

export function PublishedEditComparison({
  result,
}: {
  result: SocialAnalyticsResponse;
}) {
  const session = useContext(LocalEdits);
  if (!session || !result.connected || !result.configured || result.partial)
    return null;
  return <Published session={session} result={result} />;
}

function Published({
  session,
  result,
}: {
  session: Session;
  result: SocialAnalyticsResponse;
}) {
  const versions = useSyncExternalStore(
    session.subscribe,
    session.read,
    session.read
  );
  const { workspace, saving, error } = useWorkspace();
  const { user } = useAuth();
  const ui = useUiText();
  const [permit, setPermit] = useState<{
    workspace: WorkspaceDocument;
    result: SocialAnalyticsResponse;
    versions: typeof versions;
  }>();
  if (!versions.length || saving || error) return null;
  const scope = signed(user, workspace);
  if (!scope || !versions.some(v => hasPublishedEdit(scope, workspace, v)))
    return null;
  const granted =
    permit?.workspace === workspace &&
    permit.result === result &&
    permit.versions === versions;
  const number = (n: number | null) =>
    n === null
      ? "—"
      : n.toLocaleString(getUiLocale(), { maximumFractionDigits: 2 });
  const rows = granted
    ? versions.map(v => publishedEditOutcome(true, scope, workspace, v, result))
    : [];
  return (
    <div className={masked + " mt-3 text-sm"}>
      <button
        type="button"
        className={secondary}
        onClick={() =>
          setPermit(granted ? undefined : { workspace, result, versions })
        }
      >
        {granted ? ui("Close") : ui("Show matching post results in this tab")}
      </button>
      <button
        type="button"
        className={secondary + " ms-2"}
        onClick={() => {
          setPermit(undefined);
          session.clear();
        }}
      >
        {ui("Clear comparison")}
      </button>
      {granted && (
        <div role="status" className="mt-2 space-y-2">
          <p>
            {ui(
              "Different reporting periods can change the results. A dash means unavailable."
            )}
          </p>
          {rows.map((row, i) => (
            <div key={i} className="rounded-lg bg-foreground/5 p-3">
              <bdi>{letter(i)}</bdi> ·{" "}
              {row ? (
                <>
                  {ui("{{hours}} h after publication", {
                    hours: number(row.ageHours),
                  })}
                  <p>
                    {ui("Reach")} {number(row.reach)} · {ui("Shares")}{" "}
                    {number(row.shares)}
                  </p>
                  <p>
                    {ui("Shares per 1,000 reached")}{" "}
                    {number(row.sharesPerThousand)}
                  </p>
                  <p>
                    {ui("Imported retention at 3 s")}{" "}
                    {row.imported
                      ? number(row.imported.percent) +
                        "% (n=" +
                        number(row.imported.sample) +
                        ")"
                      : "—"}
                  </p>
                </>
              ) : (
                "—"
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
