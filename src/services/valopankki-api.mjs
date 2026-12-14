import { CONFIG, normalizeGatewayUrl } from "../config.mjs";
import { getBearerToken, SignInRequiredError } from "./auth.mjs";
import { isRunningInCanva } from "./canva-sdk.mjs";

const DEFAULT_VALOPANKKI_BASE = "https://kehitys.riihimaenseurakunta.fi/valopankki";
const DESIGN_ASSETS_PREFIX = "canva-pieco-app.design-assets.";
const DESIGN_ASSETS_DETAILED_PREFIX = "canva-pieco-app.design-assets-detailed.";

const memoryDesignAssets = new Map();
const memoryDetailedAssets = new Map();

/**
 * Records an asset as being used in the current Canva design.
 * Accepts either an asset ID string or a full asset object with metadata.
 */
export function recordAssetUsedInDesign(designId, assetOrId) {
  if (!designId || !assetOrId) return;
  const assetId = typeof assetOrId === "object" ? String(assetOrId.id) : String(assetOrId);
  if (!assetId) return;

  // 1. Update basic ID list for backward compatibility
  const idList = memoryDesignAssets.get(designId) || [];
  if (!idList.includes(assetId)) idList.push(assetId);
  memoryDesignAssets.set(designId, idList);

  // 2. Update detailed item list
  const detailedList = memoryDetailedAssets.get(designId) || [];
  const existingIdx = detailedList.findIndex((item) => item.id === assetId);
  const detail = typeof assetOrId === "object"
    ? {
        id: assetId,
        title: assetOrId.title || assetId,
        kind: assetOrId.kind || "asset",
        format: assetOrId.format || "png",
        thumbnailUrl: assetOrId.thumbnailUrl || "",
        insertedAt: new Date().toISOString(),
      }
    : {
        id: assetId,
        title: assetId,
        kind: "asset",
        format: "png",
        thumbnailUrl: "",
        insertedAt: new Date().toISOString(),
      };

  if (existingIdx >= 0) {
    detailedList[existingIdx] = { ...detailedList[existingIdx], ...detail };
  } else {
    detailedList.push(detail);
  }
  memoryDetailedAssets.set(designId, detailedList);

  try {
    const key = `${DESIGN_ASSETS_PREFIX}${designId}`;
    globalThis.localStorage?.setItem(key, JSON.stringify(idList));
    const detailedKey = `${DESIGN_ASSETS_DETAILED_PREFIX}${designId}`;
    globalThis.localStorage?.setItem(detailedKey, JSON.stringify(detailedList));
  } catch {
    // ignore
  }
}

/**
 * Returns string list of asset IDs used in the given Canva design.
 */
export function getAssetsUsedInDesign(designId) {
  if (!designId) return [];
  try {
    const key = `${DESIGN_ASSETS_PREFIX}${designId}`;
    const raw = globalThis.localStorage?.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  return memoryDesignAssets.get(designId) || [];
}

/**
 * Returns detailed metadata for all assets tracked in the given Canva design.
 */
export function getTrackedDesignAssets(designId) {
  if (!designId) return [];
  try {
    const key = `${DESIGN_ASSETS_DETAILED_PREFIX}${designId}`;
    const raw = globalThis.localStorage?.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  const inMemory = memoryDetailedAssets.get(designId);
  if (inMemory && inMemory.length > 0) return inMemory;

  // Fallback from raw IDs if detailed record is absent
  const ids = getAssetsUsedInDesign(designId);
  return ids.map((id) => ({
    id,
    title: id,
    kind: "asset",
    format: "png",
    thumbnailUrl: "",
    insertedAt: "",
  }));
}

/**
 * Removes a specific asset from the design's tracking list (e.g. if deleted from canvas).
 */
export function removeAssetFromDesign(designId, assetId) {
  if (!designId || !assetId) return;
  const strId = String(assetId);

  const ids = (memoryDesignAssets.get(designId) || []).filter((id) => id !== strId);
  memoryDesignAssets.set(designId, ids);

  const detailed = (memoryDetailedAssets.get(designId) || []).filter((item) => item.id !== strId);
  memoryDetailedAssets.set(designId, detailed);

  try {
    const key = `${DESIGN_ASSETS_PREFIX}${designId}`;
    globalThis.localStorage?.setItem(key, JSON.stringify(ids));
    const detailedKey = `${DESIGN_ASSETS_DETAILED_PREFIX}${designId}`;
    globalThis.localStorage?.setItem(detailedKey, JSON.stringify(detailed));
  } catch {
    // ignore
  }
}

/**
 * Clears all asset associations for the given Canva design.
 */
export function clearAssetsUsedInDesign(designId) {
  if (!designId) return;
  const key = `${DESIGN_ASSETS_PREFIX}${designId}`;
  const detailedKey = `${DESIGN_ASSETS_DETAILED_PREFIX}${designId}`;
  try {
    globalThis.localStorage?.removeItem(key);
    globalThis.localStorage?.removeItem(detailedKey);
  } catch {
    // ignore
  }
  memoryDesignAssets.delete(designId);
  memoryDetailedAssets.delete(designId);
}

function resolveApiBase(customUrl) {
  const base = normalizeGatewayUrl(customUrl) || normalizeGatewayUrl(CONFIG.valopankkiUrl) || DEFAULT_VALOPANKKI_BASE;
  // Ensure we don't duplicate /api/canva/v1
  const clean = base.replace(/\/api\/canva\/v1\/?$/, "").replace(/\/+$/, "");
  return `${clean}/api/canva/v1`;
}

/**
 * Valopankki server root (without `/api/canva/v1`), for endpoints outside the Canva API.
 */
function resolveRootBase(customUrl) {
  return resolveApiBase(customUrl).replace(/\/api\/canva\/v1$/, "");
}

/**
 * Parishes the signed-in user has rights in on one Valopankki server, from
 * `GET /api/v1/parishes/mine`. Fails closed: any error or an unexpected shape
 * returns an empty list, so the caller shows nothing for that server.
 * @returns {Promise<{ slug: string, name: string }[]>}
 */
export async function fetchMyValopankkiParishes({
  valopankkiUrl,
  fetch: fetchFn = globalThis.fetch,
  signal,
} = {}) {
  try {
    const headers = await buildHeaders();
    const res = await fetchFn(`${resolveRootBase(valopankkiUrl)}/api/v1/parishes/mine`, {
      method: "GET",
      headers,
      signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data?.parishes)) return [];
    return data.parishes
      .filter((p) => p && typeof p.slug === "string" && p.slug.trim())
      .map((p) => ({ slug: p.slug.trim(), name: typeof p.name === "string" && p.name ? p.name : p.slug.trim() }));
  } catch (err) {
    if (signal?.aborted) throw err;
    return [];
  }
}

async function buildHeaders(parishSlug) {
  const headers = {
    Accept: "application/json",
  };
  const token = await getBearerToken().catch(() => null);
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  if (parishSlug) {
    headers["X-Parish-Slug"] = parishSlug;
  }
  return headers;
}

/**
 * Retrieves the active brand kit from Valopankki.
 */
export async function getValopankkiBrandKit({
  valopankkiUrl,
  parishSlug,
  fetch: fetchFn = globalThis.fetch,
  signal,
} = {}) {
  const apiBase = resolveApiBase(valopankkiUrl);
  const headers = await buildHeaders(parishSlug);

  try {
    const res = await fetchFn(`${apiBase}/brand-kit`, {
      method: "GET",
      headers,
      signal,
    });
    if (!res.ok) {
      if (res.status === 404 || res.status === 401) return null;
      throw new Error(`Valopankki brand-kit error: ${res.status} ${res.statusText}`);
    }
    return await res.json();
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  }
}

/**
 * Lists thematic collections from Valopankki.
 */
export async function listValopankkiCollections({
  type = "all",
  valopankkiUrl,
  parishSlug,
  fetch: fetchFn = globalThis.fetch,
  signal,
} = {}) {
  const apiBase = resolveApiBase(valopankkiUrl);
  const headers = await buildHeaders(parishSlug);
  const params = new URLSearchParams();
  if (type && type !== "all") {
    params.set("type", type);
  }

  const query = params.toString() ? `?${params.toString()}` : "";
  const res = await fetchFn(`${apiBase}/collections${query}`, {
    method: "GET",
    headers,
    signal,
  });

  if (!res.ok) {
    throw new Error(`Failed to list collections: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  return Array.isArray(data?.collections) ? data.collections : [];
}

/**
 * Creates a collection (`POST /api/canva/v1/collections`, body `{ name, description, isPrivate }`). Shared (`isPrivate` false)
 * needs editor right; private is owned by the caller and needs viewer right.
 * A duplicate name (409 COLLECTION_NAME_TAKEN) returns the existing collection, so the picker can select it.
 * A blank name is rejected before any request is made.
 */
/**
 * Headers for a write that needs the person's own token. Throws SignInRequiredError when there is none,
 * instead of sending the request anonymously (a 401 then hides the real cause).
 */
async function requireHeaders(parishSlug) {
  const token = await getBearerToken().catch(() => null);
  if (!token) throw new SignInRequiredError("Sign in with Tunnus to create a Valopankki collection.");
  const headers = { Accept: "application/json", Authorization: `Bearer ${token}` };
  if (parishSlug) headers["X-Parish-Slug"] = parishSlug;
  return headers;
}

export async function createValopankkiCollection({
  name,
  description = "",
  isPrivate = false,
  valopankkiUrl,
  parishSlug,
  fetch: fetchFn = globalThis.fetch,
  signal,
} = {}) {
  const trimmed = String(name ?? "").trim();
  if (!trimmed) throw new Error("Collection name is required");
  const apiBase = resolveApiBase(valopankkiUrl);
  const headers = { ...(await requireHeaders(parishSlug)), "Content-Type": "application/json" };
  const res = await fetchFn(`${apiBase}/collections`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name: trimmed, description, isPrivate: Boolean(isPrivate) }),
    signal,
  });
  const data = await res.json().catch(() => null);
  if (res.status === 409 && data?.collection?.id) return data.collection;
  if (!res.ok) {
    const detail = data?.error || data?.message || `${res.status} ${res.statusText}`.trim();
    throw new Error(`Valopankki: ${detail} (HTTP ${res.status})`);
  }
  const collection = data?.collection ?? data;
  if (!collection || typeof collection.id !== "string") {
    throw new Error("Valopankki did not return the new collection");
  }
  return collection;
}

/**
 * Searches and lists assets from Valopankki for the media grid.
 */
export async function searchValopankkiAssets({
  search = "",
  kind,
  format,
  collectionId,
  brandKitOnly,
  page = 1,
  limit = 20,
  valopankkiUrl,
  parishSlug,
  fetch: fetchFn = globalThis.fetch,
  signal,
} = {}) {
  const apiBase = resolveApiBase(valopankkiUrl);
  const headers = await buildHeaders(parishSlug);
  const params = new URLSearchParams();

  if (search.trim()) params.set("search", search.trim());
  if (kind && kind !== "all") params.set("kind", kind);
  if (format && format !== "all") params.set("format", format);
  if (collectionId) params.set("collectionId", collectionId);
  if (brandKitOnly) params.set("brandKitOnly", "true");
  if (page > 1) params.set("page", String(page));
  if (limit) params.set("limit", String(Math.min(limit, 50)));

  const query = params.toString() ? `?${params.toString()}` : "";
  const res = await fetchFn(`${apiBase}/assets${query}`, {
    method: "GET",
    headers,
    signal,
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch Valopankki assets: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  return {
    items: Array.isArray(data?.items) ? data.items : [],
    pagination: data?.pagination || { page, limit, totalItems: data?.items?.length || 0, totalPages: 1 },
  };
}

/**
 * Records usage in Valopankki and retrieves the high-resolution asset download URL.
 * Supports action: 'inserted' (when adding to canvas) or 'exported' (when design is published).
 */
export async function useValopankkiAsset(
  assetIdOrUrl,
  usageData = {},
  {
    valopankkiUrl,
    parishSlug,
    fetch: fetchFn = globalThis.fetch,
    signal,
  } = {}
) {
  const apiBase = resolveApiBase(valopankkiUrl);
  const headers = await buildHeaders(parishSlug);
  headers["Content-Type"] = "application/json";

  const url = String(assetIdOrUrl).startsWith("http")
    ? assetIdOrUrl
    : `${apiBase}/assets/${encodeURIComponent(assetIdOrUrl)}/use`;

  const payload = {
    canvaDesignId: usageData.canvaDesignId,
    canvaDesignTitle: usageData.canvaDesignTitle,
    channel: usageData.channel || "canva",
    action: usageData.action || "inserted",
    exportTarget: usageData.exportTarget,
  };

  const res = await fetchFn(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    throw new Error(`Failed to record Valopankki asset use: ${res.status} ${res.statusText}`);
  }
  return await res.json();
}

/**
 * Exports a rendered Canva design (image or video URL + Canva design ID link) into Valopankki.
 * Calls `POST /api/canva/v1/assets`.
 */
export async function exportDesignToValopankki(
  {
    title,
    fileUrl,
    mediaType = "image",
    canvaDesignId,
    collectionId,
    isPrivate = false,
    usageChannels = [],
    designerName,
    usesPhotos = false,
    photographerName,
    usedAssetIds = [],
    tags = [],
    createdAt,
  },
  {
    valopankkiUrl,
    parishSlug,
    fetch: fetchFn = globalThis.fetch,
    signal,
  } = {}
) {
  const apiBase = resolveApiBase(valopankkiUrl);
  const headers = await buildHeaders(parishSlug);
  headers["Content-Type"] = "application/json";

  const res = await fetchFn(`${apiBase}/assets`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      title,
      fileUrl,
      mediaType,
      canvaDesignId,
      collectionId,
      isPrivate,
      usageChannels,
      ...(designerName ? { designerName } : {}),
      usesPhotos: Boolean(usesPhotos),
      ...(usesPhotos && photographerName ? { photographerName } : {}),
      ...(Array.isArray(usedAssetIds) && usedAssetIds.length > 0 ? { usedAssetIds } : {}),
      ...(Array.isArray(tags) && tags.length > 0 ? { tags } : {}),
      ...(createdAt ? { createdAt } : {}),
    }),
    signal,
  });

  if (!res.ok) {
    throw new Error(`Failed to export design to Valopankki: ${res.status} ${res.statusText}`);
  }
  return await res.json();
}

/**
 * Checks whether intended usage is allowed for the given Valopankki asset IDs,
 * including withdrawn-consent and downstream source asset checks.
 * Calls `POST /api/canva/v1/assets/check-usage`.
 */
export async function checkValopankkiUsageAllowed(
  {
    assetIds = [],
    intendedUsage,
    canvaDesignId,
  },
  {
    valopankkiUrl,
    parishSlug,
    fetch: fetchFn = globalThis.fetch,
    signal,
  } = {}
) {
  const apiBase = resolveApiBase(valopankkiUrl);
  const headers = await buildHeaders(parishSlug);
  headers["Content-Type"] = "application/json";

  const res = await fetchFn(`${apiBase}/assets/check-usage`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      assetIds,
      intendedUsage,
      ...(canvaDesignId ? { canvaDesignId } : {}),
    }),
    signal,
  });

  if (!res.ok) {
    throw new Error(`Failed to check Valopankki usage permission: ${res.status} ${res.statusText}`);
  }
  return await res.json();
}

/**
 * Reports when a Canva design containing Valopankki assets is exported or published.
 * Calls `POST /api/canva/v1/audit/export` with fallback to individual `/use` calls.
 */
export async function reportValopankkiExport(
  {
    canvaDesignId,
    canvaDesignTitle,
    exportTarget,
    assetIds,
    exportedAt = new Date().toISOString(),
  },
  {
    valopankkiUrl,
    parishSlug,
    fetch: fetchFn = globalThis.fetch,
    signal,
  } = {}
) {
  if (!canvaDesignId) return { recorded: 0, success: false };

  const knownAssetIds = assetIds && assetIds.length > 0 ? assetIds : getAssetsUsedInDesign(canvaDesignId);
  const apiBase = resolveApiBase(valopankkiUrl);
  const headers = await buildHeaders(parishSlug);
  headers["Content-Type"] = "application/json";

  try {
    // 1. Try dedicated batch export report endpoint
    const res = await fetchFn(`${apiBase}/audit/export`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        canvaDesignId,
        canvaDesignTitle,
        channel: "canva",
        exportTarget,
        assetIds: knownAssetIds,
        exportedAt,
      }),
      signal,
    });

    if (res.ok) {
      const data = await res.json();
      return { recorded: data?.recorded ?? knownAssetIds.length, success: true };
    }

    // 2. Fallback to individual asset usage calls if audit endpoint returns 404
    if (res.status === 404 && knownAssetIds.length > 0) {
      let recorded = 0;
      for (const assetId of knownAssetIds) {
        try {
          await useValopankkiAsset(assetId, {
            canvaDesignId,
            canvaDesignTitle,
            channel: "canva",
            action: "exported",
            exportTarget,
          }, { valopankkiUrl, parishSlug, fetch: fetchFn, signal });
          recorded++;
        } catch {
          // continue
        }
      }
      return { recorded, success: recorded > 0 };
    }
  } catch {
    // Network failure or offline - do not break export
  }

  return { recorded: 0, success: false };
}

/**
 * Full workflow: logs insertion usage to Valopankki, uploads into Canva via `@canva/asset`,
 * records asset-to-design association, and places the element on the user's canvas.
 */
export async function insertValopankkiAssetIntoDesign(
  asset,
  designContext = {},
  options = {}
) {
  const assetId = asset.id || (typeof asset.useUrl === "string" ? asset.useUrl.split("/").pop() : "asset");
  if (designContext.designId && assetId) {
    recordAssetUsedInDesign(designContext.designId, { ...asset, id: assetId });
  }

  if (!isRunningInCanva()) {
    return { status: "simulated", usageId: "simulated-usage-id" };
  }

  // 1. Notify Valopankki & get high-res download URL
  const targetIdOrUrl = asset.useUrl || asset.id;
  const usageResult = await useValopankkiAsset(targetIdOrUrl, {
    canvaDesignId: designContext.designId,
    canvaDesignTitle: designContext.title,
    channel: "canva",
    action: "inserted",
  }, options);

  const downloadUrl = usageResult?.asset?.downloadUrl || asset.useUrl || asset.thumbnailUrl;
  const mimeType = usageResult?.asset?.mimeType || asset.mimeType || "image/png";

  // 2. Upload into Canva session
  const [{ upload }, { addElementAtCursor, addElementAtPoint }, { features }] = await Promise.all([
    import("@canva/asset"),
    import("@canva/design"),
    import("@canva/platform"),
  ]);

  const imageRef = await upload({
    type: "image",
    mimeType: mimeType === "image/svg+xml" ? "image/svg+xml" : mimeType === "image/jpeg" ? "image/jpeg" : "image/png",
    url: downloadUrl,
    thumbnailUrl: asset.thumbnailUrl || downloadUrl,
  });

  // 3. Place on the user's canvas
  if (features.isSupported(addElementAtCursor)) {
    await addElementAtCursor({
      type: "image",
      ref: imageRef.ref,
    });
    return { status: "completed", usageId: usageResult.usageId };
  }

  if (features.isSupported(addElementAtPoint)) {
    await addElementAtPoint({
      type: "image",
      ref: imageRef.ref,
    });
    return { status: "completed", usageId: usageResult.usageId };
  }

  return { status: "unsupported", usageId: usageResult.usageId };
}
