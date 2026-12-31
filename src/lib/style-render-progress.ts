/** Forward observed renderer milestones without delaying the MP4. Keep one
 * request in flight. Report engine loaded (3), then at most one per decile,
 * then 95 and 98 for final checks.
 * Only the saved result may report completion. */
export function styleRenderProgress(callback: string, ticket: string, signal: AbortSignal) {
  let latest = 0;
  let next = 3;
  let sending = false;
  let stopped = false;
  const flush = async () => {
    if (stopped || signal.aborted || sending || latest < next) return;
    sending = true;
    const percent = latest;
    next = percent < 90 ? 10 * (Math.floor(percent / 10) + 1)
      : percent < 95 ? 95 : percent < 98 ? 98 : 100;
    try {
      await fetch(`${callback}/progress`, {
        method: "POST",
        headers: { Authorization: `Bearer ${ticket}`, "Content-Type": "application/json" },
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
        body: JSON.stringify({ percent }),
      });
    } catch {
      // Progress is optional, including when a previous server is still live.
    } finally {
      sending = false;
      if (latest >= next) void flush();
    }
  };
  return {
    report(value: number) {
      if (!Number.isFinite(value) || value <= latest || value > 98) return;
      latest = Math.floor(value);
      if (latest >= next && !sending) void flush();
    },
    stop() {
      stopped = true;
    },
  };
}
