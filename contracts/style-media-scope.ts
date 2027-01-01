import { editStyleSourceAssetIds, projectWithActiveStyle } from "./edit-style-template";
import { editSourceAssetIds } from "./media-attribution";
import type { EditProject } from "./workspace";

/** The same recording may be both a saved example and independently placed
 * target footage. Only the latter makes it available as material for this edit. */
export function styleOnlyAssets(project: EditProject) {
  const sources = editStyleSourceAssetIds(projectWithActiveStyle(project).editStyleTemplate);
  if (sources.size)
    for (const id of editSourceAssetIds(project)) sources.delete(id);
  return sources;
}

/** Check the exact asset that the server would sign, including its length
 * bound. A portrait has a separate, untruncated source field. */
export function insertsStyleAsset(
  sources: ReadonlySet<string> | undefined,
  type: unknown,
  params?: { assetId?: unknown; graphic?: unknown }
) {
  if (!sources?.size) return false;
  if (type === "graphic") {
    const graphic = params?.graphic as { native?: { photoAssetId?: unknown } } | undefined;
    const id = graphic?.native?.photoAssetId;
    return typeof id === "string" && sources.has(id);
  }
  return (type === "broll" || type === "sound" || type === "audio") &&
    typeof params?.assetId === "string" && sources.has(params.assetId.slice(0, 160));
}
