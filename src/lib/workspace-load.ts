import {
  platformApi,
  PlatformApiError,
  type UploadRequestScope,
} from "./platform-api";

export const STORED_WORKSPACE_UNREADABLE =
  "Stored workspace data could not be read. No overwrite was attempted.";

/** Only the initial workspace GET may repeat. Never replay a save, an
 * estimate or an editor command when a cold server fails to open a project.
 * The API checks the same account and brand before and after each request. */
export async function loadInitialWorkspace(
  scope: UploadRequestScope,
  isCurrent: () => boolean
) {
  if (!isCurrent()) return null;
  try {
    return await platformApi.workspace(scope);
  } catch (error) {
    if (!isCurrent()) return null;
    if (
      !(error instanceof PlatformApiError) ||
      error.message === STORED_WORKSPACE_UNREADABLE ||
      ![500, 502, 503, 504].includes(error.status) ||
      error.retryAfterSeconds
    ) {
      throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
    if (!isCurrent()) return null;
    return platformApi.workspace(scope);
  }
}
