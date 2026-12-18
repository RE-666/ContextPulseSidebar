export interface TitleFetchOptions {
  lsAddress?: string;
  csrfToken?: string;
  timeoutMs?: number;
}

export interface TitleMapOptions extends TitleFetchOptions {
  targetConvId?: string;
  cacheTtlMs?: number;
  forceRefresh?: boolean;
}

interface SingleTitleCacheEntry {
  title?: string;
  fetchedAtMs: number;
}

let cachedMap: Record<string, string> = {};
let cachedAtMs = 0;
let inFlightListPromise: Promise<Record<string, string>> | null = null;
const singleCache = new Map<string, SingleTitleCacheEntry>();

function normalizeTitleText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

export function extractTitleFromConversationRecord(conv: unknown): string | undefined {
  if (!conv || typeof conv !== "object") return undefined;
  const rec = conv as {
    annotations?: { title?: unknown };
    state?: { summary?: unknown };
  };

  const annTitle = rec.annotations?.title;
  if (typeof annTitle === "string") {
    const clean = normalizeTitleText(annTitle);
    if (clean) return clean;
  }

  const summary = rec.state?.summary;
  if (typeof summary === "string") {
    const clean = normalizeTitleText(summary);
    if (!clean) return undefined;
    if (clean.startsWith("# 上下文压缩接力摘要")) {
      return undefined;
    }
    return clean.length > 80 ? clean.slice(0, 77) + "..." : clean;
  }

  return undefined;
}

function resolveLsCredentials(opts?: TitleFetchOptions): { addr: string; token: string } | null {
  const addr = (opts?.lsAddress ?? process.env.ANTIGRAVITY_LS_ADDRESS ?? "").trim();
  const token = (opts?.csrfToken ?? process.env.ANTIGRAVITY_CSRF_TOKEN ?? "").trim();
  if (!addr || !token) return null;
  return { addr, token };
}

export async function fetchConversationTitle(
  convId: string,
  opts?: TitleFetchOptions,
): Promise<string | undefined> {
  if (!convId || !convId.trim()) return undefined;
  const creds = resolveLsCredentials(opts);
  if (!creds) return undefined;

  try {
    const res = await fetch(
      `http://${creds.addr}/product.v1.ConversationService/GetConversation`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "x-antigravity-csrf-token": creds.token,
        },
        body: JSON.stringify({ conversationId: convId }),
        signal: AbortSignal.timeout(opts?.timeoutMs ?? 700),
      },
    );
    if (!res.ok) return undefined;
    const data = (await res.json()) as unknown;
    return extractTitleFromConversationRecord(data);
  } catch {
    return undefined;
  }
}

export async function fetchConversationTitleMap(
  opts?: TitleMapOptions,
): Promise<Record<string, string>> {
  const creds = resolveLsCredentials(opts);
  if (!creds) return {};

  const ttlMs = opts?.cacheTtlMs ?? 4000;
  const now = Date.now();
  const isStale = Boolean(opts?.forceRefresh) || cachedAtMs === 0 || now - cachedAtMs > ttlMs;

  if (isStale) {
    if (!inFlightListPromise) {
      inFlightListPromise = (async () => {
        try {
          const res = await fetch(
            `http://${creds.addr}/product.v1.ConversationService/ListConversations`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Connect-Protocol-Version": "1",
                "x-antigravity-csrf-token": creds.token,
              },
              body: JSON.stringify({ pageSize: 100, includeArchived: true }),
              signal: AbortSignal.timeout(opts?.timeoutMs ?? 800),
            },
          );
          if (res.ok) {
            const data = (await res.json()) as { conversations?: unknown[] };
            const nextMap: Record<string, string> = {};
            if (Array.isArray(data?.conversations)) {
              for (const item of data.conversations) {
                if (!item || typeof item !== "object") continue;
                const id = (item as { id?: unknown }).id;
                if (typeof id !== "string" || !id.trim()) continue;
                const title = extractTitleFromConversationRecord(item);
                if (title) {
                  nextMap[id.trim().toLowerCase()] = title;
                }
              }
            }
            cachedMap = nextMap;
            cachedAtMs = Date.now();
          }
        } catch {
          // Retain previous cachedMap on transient error
        } finally {
          inFlightListPromise = null;
        }
        return cachedMap;
      })();
    }
    await inFlightListPromise;
  }

  const result: Record<string, string> = { ...cachedMap };

  const targetId = opts?.targetConvId?.trim();
  if (targetId) {
    const targetLower = targetId.toLowerCase();
    if (!result[targetLower]) {
      const cachedSingle = singleCache.get(targetLower);
      const singleFresh = cachedSingle && Date.now() - cachedSingle.fetchedAtMs <= ttlMs;
      let title = singleFresh ? cachedSingle.title : undefined;
      if (!singleFresh) {
        title = await fetchConversationTitle(targetId, opts);
        singleCache.set(targetLower, { title, fetchedAtMs: Date.now() });
      }
      if (title) {
        result[targetLower] = title;
      }
    }
  }

  return result;
}

export function clearTitleCache(): void {
  cachedMap = {};
  cachedAtMs = 0;
  inFlightListPromise = null;
  singleCache.clear();
}
