import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { platformApi, PlatformApiError } from "./platform-api";
import {
  loadInitialWorkspace,
  STORED_WORKSPACE_UNREADABLE,
} from "./workspace-load";

const scope = {
  ownerId: "owner",
  ownerEmail: "owner@example.com",
  brandId: "film",
};
const active = () => true;
const loaded = { workspace: { revision: 14 } } as Awaited<
  ReturnType<typeof platformApi.workspace>
>;

describe("initial workspace read recovery", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("returns an ordinary load immediately", async () => {
    const read = vi.spyOn(platformApi, "workspace").mockResolvedValue(loaded);
    await expect(loadInitialWorkspace(scope, active)).resolves.toBe(loaded);
    expect(read).toHaveBeenCalledExactlyOnceWith(scope);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([500, 502, 503, 504])(
    "recovers a %i using the original scope",
    async status => {
      const read = vi
        .spyOn(platformApi, "workspace")
        .mockRejectedValueOnce(new PlatformApiError("Unavailable", status))
        .mockResolvedValueOnce(loaded);
      const result = loadInitialWorkspace(scope, active);
      await vi.advanceTimersByTimeAsync(999);
      expect(read).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(await result).toBe(loaded);
      expect(read.mock.calls).toEqual([[scope], [scope]]);
    }
  );

  it("stops after the second failure without accepting a placeholder", async () => {
    const error = new PlatformApiError("Still unavailable", 503);
    const read = vi.spyOn(platformApi, "workspace").mockRejectedValue(error);
    const result = expect(loadInitialWorkspace(scope, active)).rejects.toBe(
      error
    );
    await vi.runAllTimersAsync();
    await result;
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("cancels the delayed read when the project context is replaced", async () => {
    let current = true;
    const read = vi
      .spyOn(platformApi, "workspace")
      .mockRejectedValueOnce(new PlatformApiError("Unavailable", 500));
    const result = loadInitialWorkspace(scope, () => current);
    await vi.advanceTimersByTimeAsync(500);
    current = false;
    await vi.runAllTimersAsync();
    expect(await result).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403, 404, 409, 422, 429])(
    "preserves %i for the provider",
    async status => {
      const error = new PlatformApiError("Request rejected", status);
      const read = vi.spyOn(platformApi, "workspace").mockRejectedValue(error);
      await expect(loadInitialWorkspace(scope, active)).rejects.toBe(error);
      expect(read).toHaveBeenCalledTimes(1);
    }
  );

  it("does not retry a stored document that failed to decode", async () => {
    const error = new PlatformApiError(STORED_WORKSPACE_UNREADABLE, 500);
    const read = vi.spyOn(platformApi, "workspace").mockRejectedValue(error);
    await expect(loadInitialWorkspace(scope, active)).rejects.toBe(error);
    expect(read).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("respects an explicit retry delay and never retries unknown errors", async () => {
    const wait = new PlatformApiError(
      "Temporarily unavailable",
      503,
      [],
      undefined,
      undefined,
      60
    );
    const invalid = new TypeError("Bad data");
    const read = vi
      .spyOn(platformApi, "workspace")
      .mockRejectedValueOnce(wait)
      .mockRejectedValueOnce(invalid);
    await expect(loadInitialWorkspace(scope, active)).rejects.toBe(wait);
    await expect(loadInitialWorkspace(scope, active)).rejects.toBe(invalid);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
