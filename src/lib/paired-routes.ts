/** Fetch only the small companion module alongside its primary view.
 * Keep a successful import in this document across deploys. Never mount
 * the other view, block this one or retain a rejected speculative request. */
export function pairedRoutes<A, B>(
  primary: () => Promise<A>,
  companion: () => Promise<B>
) {
  let ready: Promise<B> | undefined;
  function loadCompanion() {
    return (ready ??= companion().catch(error => {
      ready = undefined;
      throw error;
    }));
  }
  function loadPrimary() {
    const page = primary();
    void loadCompanion().catch(() => undefined);
    return page;
  }
  return { loadPrimary, loadCompanion };
}
