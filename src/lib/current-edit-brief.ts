import type { EditProject } from "@contracts/workspace";

type Response = { filename: string; brief: Record<string, unknown> };

// Only decisions included by createAuthoritativeEditBrief. The server owns
// transcript markers and provenance. Never rebuild a download from local data.
const fields = [
  "id",
  "title",
  "platform",
  "aspectRatio",
  "duration",
  "frameRate",
  "trackSettings",
  "captionStyle",
  "captionAppearance",
  "clips",
  "transcript",
  "acceptedChanges",
  "pendingChanges",
  "sourceReviews",
  "sourceSpeech",
] as const;

function key(record: Record<string, unknown>) {
  return JSON.stringify(
    fields.map(field => record[field]),
    (_key, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map(k => [k, value[k]])
          )
        : value
  );
}

function decisions(project: EditProject) {
  return key({
    ...project,
    acceptedChanges: project.proposedChanges.filter(
      c => c.status === "accepted"
    ),
    pendingChanges: project.proposedChanges.filter(
      c => c.status === "proposed"
    ),
    sourceReviews: project.sourceReviews ?? [],
    sourceSpeech: project.sourceSpeech ?? [],
  });
}

/** A save may finish while an older read is in flight. Permit one more
 * read for that project only. Never hand off a stale or cross-project file. */
export async function currentEditBrief(
  project: EditProject,
  current: () => EditProject | undefined,
  read: () => Promise<Response>,
  signal: AbortSignal
) {
  const expected = decisions(project);
  const unchanged = () => {
    signal.throwIfAborted();
    const latest = current();
    return latest && decisions(latest) === expected;
  };
  if (!unchanged()) return;
  for (let attempt = 0; attempt < 2; attempt++) {
    const payload = await read();
    if (!unchanged() || payload.brief?.schema !== "reelassati-edit-brief/v3")
      return;
    const saved = payload.brief.project as Record<string, unknown> | undefined;
    if (saved?.id !== project.id) return;
    if (key(saved) === expected) return payload;
  }
}
