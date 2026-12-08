import type { EditorChatAction } from "@contracts/editor-chat";
import type { EditOperation, EditProject } from "@contracts/workspace";

/** Project original plan times through this plan's committed ripple cuts, in
 * the order they were applied. A pending, failed or unrelated cut never moves a cue. */
export function projectChatRippleEdit(
  project: EditProject,
  action: Extract<EditorChatAction, { kind: "edit" }>
): EditOperation {
  const operation = action.operation;
  const plan = project.editorChat?.messages.find(message =>
    message.plan?.actions.some(step => step.id === action.id)
  )?.plan;
  if (!plan || plan.projectId !== project.id) return operation;
  // Older plans never declared their clock. Preserve an executable legacy interval.
  if (!plan.editTimeBasis && operation.end <= project.duration)
    return operation;
  const cuts = new Map(
    plan.actions.flatMap(step =>
      step.status === "completed" &&
      step.kind === "edit" &&
      step.operation.type === "silence"
        ? [[step.operation.id, step.id] as const]
        : []
    )
  );
  let current = operation;
  for (const cut of project.proposedChanges) {
    const actionId = cuts.get(cut.id);
    if (!actionId || cut.status !== "accepted" || cut.type !== "silence")
      continue;
    const projectTime = (time: number) =>
      time <= cut.start
        ? time
        : time < cut.end
          ? cut.start
          : time - (cut.end - cut.start);
    const start = projectTime(current.start);
    const end = projectTime(current.end);
    if (current.end > current.start && end <= start)
      throw new Error(
        "The time selected for this action was removed by an earlier cut."
      );
    const revisionIndex = project.revisions.findIndex(
      revision => revision.id === `chat-revision-${actionId}`
    );
    const after = project.revisions[revisionIndex];
    const before = project.revisions[revisionIndex - 1];
    const idsFor = (id: string) => {
      // Only a piece created by this exact recorded ripple may replace its owner.
      // Unrelated clips, including other occurrences of the same asset, never qualify.
      const rightId = `${id}-after-${cut.end}`;
      const piece = after?.clips.find(clip => clip.id === rightId);
      if (!piece) return [id];
      const original = before?.clips.find(clip => clip.id === id);
      if (
        !original ||
        before.clips.some(clip => clip.id === rightId) ||
        piece.assetId !== original.assetId ||
        piece.track !== original.track ||
        Math.abs(
          piece.inPoint -
            (original.inPoint +
              (cut.end - original.start) * (original.speed ?? 1))
        ) > 1e-6
      )
        throw new Error(
          "The original source segment for this action could not be verified."
        );
      if (current.start >= cut.end || !after.clips.some(clip => clip.id === id))
        return [rightId];
      if (current.end <= cut.start) return [id];
      return [
        ...(current.start < cut.start ? [id] : []),
        ...(current.end > cut.end ? [rightId] : []),
      ];
    };
    const ids = current.targetClipIds.flatMap(idsFor);
    if (
      ["trim", "move", "pacing"].includes(current.type) &&
      ids.length !== current.targetClipIds.length
    )
      throw new Error(
        "A previous cut split the target. Choose the retained clip before changing its timing."
      );
    const params = current.parameters;
    const owners = params?.sourceClipId
      ? idsFor(params.sourceClipId)
      : undefined;
    if (owners && owners.length !== 1)
      throw new Error(
        "The caption spans two retained clips. Choose one source segment."
      );
    current = {
      ...current,
      start,
      end,
      targetClipIds: ids,
      ...(params
        ? {
            parameters: {
              ...params,
              ...(owners ? { sourceClipId: owners[0] } : {}),
              ...(params.destination !== undefined
                ? { destination: projectTime(params.destination) }
                : {}),
            },
          }
        : {}),
    };
  }
  if (current !== operation && current.type === "trim") {
    for (const id of current.targetClipIds) {
      const clip = project.clips.find(candidate => candidate.id === id);
      if (!clip)
        throw new Error("The source clip for this trim is unavailable.");
      const sourceIn = current.parameters?.sourceIn ?? clip.inPoint;
      const sourceOut =
        sourceIn + (current.end - current.start) * (clip.speed ?? 1);
      if (sourceIn < clip.inPoint - 1e-6 || sourceOut > clip.outPoint + 1e-6)
        throw new Error(
          "This trim would restore source material removed by an earlier cut."
        );
    }
  }
  // The cut duration and the sum of the surviving clip lengths can differ by
  // a floating-point unit at the last frame.
  return current !== operation &&
    Math.abs(current.end - project.duration) < 1e-8
    ? { ...current, end: project.duration }
    : current;
}
