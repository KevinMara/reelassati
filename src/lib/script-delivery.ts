import { useRef, useState } from "react";
import type { ScriptDraft, WorkspaceDocument } from "@contracts/workspace";
import { useWorkspace } from "@/providers/workspace";
import { useAuth } from "@/hooks/useAuth";
import { selectedBrand } from "./workspace-scope";
import { sameScriptSelection } from "./script-visual-plan";
import {
  verifyUploadRequestScope,
  type UploadRequestScope,
} from "./platform-api";

type Origin = "Interview script generated" | "Voice note turned into script";

export function useScriptOwner() {
  const { user } = useAuth();
  const { workspace } = useWorkspace();
  const email = user?.email.toLowerCase();
  if (!email || email !== workspace.profile.email.toLowerCase()) return;
  return JSON.stringify([user?.id, email, selectedBrand(email)]);
}

/** Retrying an ambiguous save must not append another activity or replace
 * edits that arrived while the original request was in flight. */
export function addDeliveredScript(
  current: WorkspaceDocument,
  script: ScriptDraft,
  owner: UploadRequestScope,
  origin: Origin
): WorkspaceDocument {
  if (
    current.profile.email.toLowerCase() !== owner.ownerEmail ||
    selectedBrand(owner.ownerEmail) !== owner.brandId
  )
    throw new Error(
      "The destination workspace changed before saving this script."
    );
  const found = current.scripts.find(item => item.id === script.id);
  if (found) {
    if (!sameScriptSelection(script, found)) throw new Error("Save failed");
    return current;
  }
  return {
    ...current,
    scripts: [script, ...current.scripts],
    activity: [
      {
        id: crypto.randomUUID(),
        type: "script" as const,
        label: origin,
        detail:
          origin === "Interview script generated"
            ? script.title
            : script.title + " · " + script.platform,
        createdAt: new Date().toISOString(),
      },
      ...current.activity,
    ].slice(0, 100),
  };
}

export function useScriptDelivery(origin: Origin) {
  const { updateWorkspace } = useWorkspace();
  const busy = useRef(false);
  const [delivery, setDelivery] = useState<{
    id: string;
    scope: UploadRequestScope;
    state: "saving" | "failed" | "saved";
  }>();
  async function save(script: ScriptDraft, scope: UploadRequestScope) {
    if (busy.current) return;
    busy.current = true;
    const entry = { id: script.id, scope };
    setDelivery({ ...entry, state: "saving" });
    try {
      await verifyUploadRequestScope(scope);
      const workspace = await updateWorkspace(current =>
        addDeliveredScript(current, script, scope, origin)
      );
      await verifyUploadRequestScope(scope);
      const saved = workspace.scripts.find(item => item.id === script.id);
      if (
        workspace.profile.email.toLowerCase() !== scope.ownerEmail ||
        !sameScriptSelection(script, saved)
      )
        throw new Error("Save failed");
      setDelivery({ ...entry, state: "saved" });
    } catch {
      setDelivery({ ...entry, state: "failed" });
    } finally {
      busy.current = false;
    }
  }
  return {
    save,
    state: (script: ScriptDraft) =>
      delivery?.id === script.id ? delivery.state : "saving",
    retry: (script: ScriptDraft) => {
      if (delivery?.id === script.id && delivery.state === "failed")
        return save(script, delivery.scope);
    },
  };
}
