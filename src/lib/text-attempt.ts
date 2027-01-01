import type { UploadRequestScope } from "./platform-api";

type PendingText = { requestId: string; acceptedCredits: number };
const pending = new Map<string, PendingText>();
const prefix = "reelassati:text-attempt:";
const handoff = "reelassati:open-text:";
const windowMs = 180_000;
let sessionRevision = 0;

function read(value: string | null, shared = false): PendingText | undefined {
  try {
    const saved = JSON.parse(value ?? "null");
    if (
      shared &&
      (!Number.isSafeInteger(saved?.until) ||
        saved.until <= Date.now() ||
        saved.until > Date.now() + windowMs)
    )
      return;
    if (
      typeof saved?.requestId === "string" &&
      /^[A-Za-z0-9-]{16,80}$/.test(saved.requestId) &&
      Number.isSafeInteger(saved.acceptedCredits) &&
      saved.acceptedCredits > 0
    ) {
      return {
        requestId: saved.requestId as string,
        acceptedCredits: saved.acceptedCredits as number,
      };
    }
  } catch {
    /* Corrupt data cannot authorize a purchase or a replay. */
  }
}

function prune(storage: Storage, namespace: string, all: boolean) {
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index);
    if (
      key?.startsWith(namespace) &&
      (all || !read(storage.getItem(key), true))
    )
      storage.removeItem(key);
  }
}

export function clearTextAttempts() {
  sessionRevision++;
  pending.clear();
  try {
    prune(sessionStorage, prefix, true);
  } catch {
    /* unavailable */
  }
  try {
    prune(localStorage, handoff, true);
  } catch {
    /* unavailable */
  }
}

// Only the synchronous identity claim uses the lock. Never block another tab
// on network delivery. Without a cross-tab lock use tab-local recovery only.
async function exclusive<T>(key: string, action: (storage?: Storage) => T) {
  let entered = false;
  try {
    if (typeof navigator !== "undefined" && navigator.locks?.request) {
      return await navigator.locks.request(key, () => {
        let storage: Storage | undefined;
        try {
          storage = localStorage;
        } catch {
          /* unavailable */
        }
        entered = true;
        return action(storage);
      });
    }
  } catch (cause) {
    if (entered) throw cause;
  }
  return action();
}

/** Only an opaque ID and the original price are kept. Never persist a
 * prompt, script, account, brand, or result in the retry store. */
export async function textAttempt(
  path:
    | "/api/ai/script"
    | "/api/ai/publication-copy"
    | "/api/trends"
    | "/api/ai/transcribe"
    | "/api/ai/speech"
    | "/api/ai/image"
    | "/api/ai/image-edit",
  scope: UploadRequestScope,
  input: { acceptedCredits?: number; requestId?: string },
  price: number
) {
  const revision = sessionRevision;
  const entries = Object.entries(input)
    .filter(
      ([name, value]) =>
        name !== "acceptedCredits" &&
        name !== "requestId" &&
        value !== undefined
    )
    .sort(([a], [b]) => a.localeCompare(b));
  const content = JSON.stringify([
    path,
    scope.ownerId,
    scope.ownerEmail,
    scope.brandId,
    entries,
  ]);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(content)
  );
  const token = Array.from(new Uint8Array(digest), b =>
    b.toString(16).padStart(2, "0")
  ).join("");
  const key = prefix + token;
  const sharedKey = handoff + token;
  return exclusive(sharedKey, storage => {
    if (revision !== sessionRevision)
      throw new DOMException("Session changed", "AbortError");
    let previous = pending.get(key);
    try {
      previous ??= read(sessionStorage.getItem(key));
    } catch {
      /* same-page only */
    }
    let shared: PendingText | undefined;
    try {
      if (storage) {
        prune(storage, handoff, false);
        shared = read(storage.getItem(sharedKey), true);
      }
    } catch {
      storage = undefined;
    }
    previous ??= shared;
    const fields = previous ?? {
      requestId: crypto.randomUUID(),
      acceptedCredits: price,
    };
    pending.set(key, fields);
    let savedInTab = false;
    try {
      const serialized = JSON.stringify(fields);
      if (sessionStorage.getItem(key) !== serialized)
        sessionStorage.setItem(key, serialized);
      savedInTab = sessionStorage.getItem(key) === serialized;
    } catch {
      /* in-memory only */
    }
    // Never replace a different pending ID with an older tab's local retry.
    if (!shared && storage) {
      try {
        storage.setItem(
          sharedKey,
          JSON.stringify({ ...fields, until: Date.now() + windowMs })
        );
      } catch {
        storage = undefined;
      }
    }
    return {
      savedInTab,
      retry: Boolean(previous),
      // Another tab may have claimed this ID before sending its POST. Only
      // count a matching handoff that existed before this call, so a failed
      // delivery cannot refresh its own grace period indefinitely.
      recentHandoff: shared?.requestId === fields.requestId,
      shared: Boolean(storage),
      fields:
        fields.acceptedCredits !== price
          ? { ...fields, recoverOnly: true }
          : fields,
      finish() {
        return exclusive(sharedKey, current => {
          if (revision !== sessionRevision) return;
          if (pending.get(key)?.requestId === fields.requestId) {
            pending.delete(key);
            try {
              sessionStorage.removeItem(key);
            } catch {
              /* in-memory only */
            }
          }
          try {
            if (
              current &&
              read(current.getItem(sharedKey), true)?.requestId ===
                fields.requestId
            )
              current.removeItem(sharedKey);
          } catch {
            /* the shared record also expires */
          }
        });
      },
    };
  });
}
