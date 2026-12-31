/** Synchronous, page-local lock shared by Reel and Auto-edit. */
const waiting = new Map<string, Set<() => void>>();
export const activeEditorProjects = new class extends Set<string> {
  override delete(key: string) {
    const released = super.delete(key);
    if (released && waiting.has(key)) queueMicrotask(() => {
      // A planner can immediately hand off the same lock to its actions.
      if (this.has(key)) return;
      const listeners = waiting.get(key);
      waiting.delete(key);
      listeners?.forEach(notify => notify());
    });
    return released;
  }
};

/** Observe an in-flight turn once on remount. Never queues a new edit. */
export function whenEditorIdle(key: string, notify: () => void) {
  if (!activeEditorProjects.has(key)) return notify();
  const listeners = waiting.get(key) ?? new Set();
  waiting.set(key, listeners);
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (!listeners.size && waiting.get(key) === listeners) waiting.delete(key);
  };
}

export const editorRunKey = (owner: string, brand: string, projectId: string) =>
  JSON.stringify([owner.toLowerCase(), brand, projectId]);
