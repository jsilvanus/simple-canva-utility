import { CONFIG } from "../config.mjs";
import { getBearerToken } from "./auth.mjs";

/**
 * @typedef {Object} SlideSnippets
 * @property {string} headline
 * @property {string} time_and_venue
 * @property {string} short_body
 * @property {string} [contact_line]
 * @property {string} full_slide_block
 */

/**
 * @typedef {Object} KatrinaTenant
 * @property {string} id
 * @property {string} name
 * @property {boolean} [is_default]
 * @property {string} [auth_mode]
 * @property {string} [public_url]
 */

/**
 * @typedef {Object} EventItem
 * @property {string} id
 * @property {string} [series_id]
 * @property {string} title
 * @property {string} start_time
 * @property {string} [end_time]
 * @property {string} date_display
 * @property {string} time_display
 * @property {string} venue
 * @property {string} [venue_address]
 * @property {string} category
 * @property {string[]} [categories]
 * @property {string} [link_url]
 * @property {string} [description_clean]
 * @property {SlideSnippets} [slide_snippets]
 * @property {string} [_sourceId]
 * @property {string} [_sourceName]
 * @property {string} [_tenantId]
 * @property {string} [_tenantName]
 */

/**
 * Resolves base URL for Katrina Tunneli API.
 */
export function getKatrinaBaseUrl(baseUrl) {
  const url = baseUrl || CONFIG.katrinaUrl || "https://events.riihimaenseurakunta.fi";
  return String(url).replace(/\/+$/, "");
}

/**
 * Fetches enabled tenants (parishes) for a Katrina Tunneli instance.
 * Calls `GET /api/v1/tenants`.
 * @param {string} [baseUrl]
 * @returns {Promise<KatrinaTenant[]>}
 */
export async function fetchKatrinaTenants(baseUrl) {
  const base = getKatrinaBaseUrl(baseUrl);
  const headers = { Accept: "application/json" };
  const token = await getBearerToken().catch(() => null);
  if (token) headers["Authorization"] = `Bearer ${token}`;

  try {
    const res = await fetch(`${base}/api/v1/tenants`, { headers });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        return data;
      }
    }
  } catch {
    // Fallback to single default tenant
  }
  return [{ id: "default", name: "Pääseurakunta", is_default: true }];
}

/**
 * Normalizes the body of `GET /api/v1/tenants/mine` into tenant objects.
 * Entries without an id are dropped.
 * @param {unknown} body
 * @returns {KatrinaTenant[]}
 */
export function normalizeMyTenants(body) {
  const list = Array.isArray(body) ? body : [];
  return list
    .filter((t) => t && typeof t === "object" && typeof t.id === "string" && t.id)
    .map((t) => ({
      id: t.id,
      name: typeof t.name === "string" && t.name ? t.name : t.id,
      is_default: Boolean(t.is_default),
      auth_mode: typeof t.auth_mode === "string" ? t.auth_mode : undefined,
      public_url: typeof t.public_url === "string" ? t.public_url : undefined,
    }));
}

/**
 * Parishes (tenants) the signed-in user's token may access, from `GET /api/v1/tenants/mine`.
 * Unlike fetchKatrinaTenants, there is no fallback: a failed call throws, so the caller shows none.
 * @param {string} [baseUrl]
 * @returns {Promise<KatrinaTenant[]>}
 */
export async function fetchMyTenants(baseUrl) {
  const base = getKatrinaBaseUrl(baseUrl);
  const token = await getBearerToken().catch(() => null);
  const headers = { Accept: "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${base}/api/v1/tenants/mine`, { headers });
  if (!res.ok) throw new Error(`Tenants at ${base} returned HTTP ${res.status}`);
  return normalizeMyTenants(await res.json());
}

/** Query string for tenant-scoped, optionally collection-scoped, endpoints. */
function collectionQuery(tenantId, source) {
  const params = new URLSearchParams();
  if (tenantId && tenantId !== "default") params.set("tenant", tenantId);
  if (source) params.set("source", source);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

/**
 * @typedef {Object} SourceCollection
 * @property {string} id
 * @property {string} type
 * @property {string} label
 * @property {boolean} default
 * @property {boolean} enabled
 * @property {boolean} live
 * @property {number} event_count
 */

/**
 * Normalizes the body of `GET /api/v1/sources` into collections.
 * @param {unknown} body
 * @returns {SourceCollection[]}
 */
export function normalizeSourceCollections(body) {
  const list = Array.isArray(body) ? body : [];
  return list
    .filter((c) => c && typeof c === "object" && typeof c.id === "string" && c.id)
    .map((c) => ({
      id: c.id,
      type: typeof c.type === "string" ? c.type : "",
      label: typeof c.label === "string" && c.label ? c.label : c.id,
      default: Boolean(c.default),
      enabled: c.enabled !== false,
      live: c.live === true,
      event_count: typeof c.event_count === "number" ? c.event_count : 0,
    }));
}

/**
 * Event collections of one tenant (`GET /api/v1/sources?tenant=`). Throws on failure, so the caller
 * offers no collections for that tenant.
 * @param {{ baseUrl?: string; tenantId?: string }} [options]
 * @returns {Promise<SourceCollection[]>}
 */
export async function fetchSourceCollections({ baseUrl, tenantId } = {}) {
  const base = getKatrinaBaseUrl(baseUrl);
  const headers = { Accept: "application/json" };
  const token = await getBearerToken().catch(() => null);
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${base}/api/v1/sources${collectionQuery(tenantId)}`, { headers });
  if (!res.ok) throw new Error(`Sources at ${base} returned HTTP ${res.status}`);
  return normalizeSourceCollections(await res.json());
}

/**
 * Fetches events list from Katrina Tunneli API.
 * @param {Object} [params]
 * @param {string} [params.baseUrl]
 * @param {string} [params.tenantId]
 * @param {string} [params.startDate] YYYY-MM-DD
 * @param {string} [params.endDate] YYYY-MM-DD
 * @param {string} [params.category]
 * @param {string} [params.venue]
 * @param {string} [params.q]
 * @param {number} [params.page=1]
 * @param {number} [params.limit=20]
 * @param {string} [params.source] Event collection id (see fetchSourceCollections); omitted = the default collection
 * @returns {Promise<{ total: number; items: EventItem[] }>}
 */
export async function fetchEvents({
  baseUrl,
  tenantId,
  startDate,
  endDate,
  category,
  venue,
  q,
  page = 1,
  limit = 20,
  source,
} = {}) {
  const base = getKatrinaBaseUrl(baseUrl);
  const searchParams = new URLSearchParams();
  if (tenantId && tenantId !== "default") searchParams.set("tenant", tenantId);
  if (startDate) searchParams.set("start_date", startDate);
  if (endDate) searchParams.set("end_date", endDate);
  if (category && category !== "kaikki") searchParams.set("category", category);
  if (venue && venue !== "kaikki") searchParams.set("venue", venue);
  if (q) searchParams.set("q", q);
  searchParams.set("page", String(page));
  searchParams.set("limit", String(limit));
  if (source) searchParams.set("source", source);

  const url = `${base}/api/v1/events?${searchParams.toString()}`;
  const headers = { Accept: "application/json" };
  const token = await getBearerToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  // No fallback data here: invented events must never reach a slide or a signage screen.
  // Callers see the error and show it for this source only.
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`Events API at ${base} returned HTTP ${res.status}`);
  }
  return await res.json();
}

/**
 * Fetches details for a single event.
 * @param {string} id
 * @param {{ baseUrl?: string; tenantId?: string }} [options]
 * @returns {Promise<EventItem>}
 */
export async function fetchEvent(id, { baseUrl, tenantId } = {}) {
  const base = getKatrinaBaseUrl(baseUrl);
  const query = tenantId && tenantId !== "default" ? `?tenant=${encodeURIComponent(tenantId)}` : "";
  const url = `${base}/api/v1/events/${encodeURIComponent(id)}${query}`;
  const headers = { Accept: "application/json" };
  const token = await getBearerToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Event ${id} not found`);
  return await res.json();
}

/**
 * Fetches unique categories and main groups.
 * @param {{ baseUrl?: string; tenantId?: string }} [options]
 * @returns {Promise<{ categories: string[]; main_groups: { id: string; name: string }[] }>}
 */
export async function fetchCategories({ baseUrl, tenantId, source } = {}) {
  const base = getKatrinaBaseUrl(baseUrl);
  const query = collectionQuery(tenantId, source);
  try {
    const res = await fetch(`${base}/api/v1/categories${query}`);
    if (res.ok) return await res.json();
  } catch {}
  return {
    categories: ["Jumalanpalvelukset", "Lapset ja perheet", "Musiikki ja konsertit", "Nuoret ja rippikoulu", "Yleinen"],
    main_groups: [],
  };
}

/**
 * Fetches unique venues.
 * @param {{ baseUrl?: string; tenantId?: string }} [options]
 * @returns {Promise<{ venues: { id: string; name: string; address?: string }[] }>}
 */
export async function fetchVenues({ baseUrl, tenantId, source } = {}) {
  const base = getKatrinaBaseUrl(baseUrl);
  const query = collectionQuery(tenantId, source);
  try {
    const res = await fetch(`${base}/api/v1/venues${query}`);
    if (res.ok) return await res.json();
  } catch {}
  return {
    venues: [
      { id: "1", name: "Keskuskirkko", address: "Hämeenkatu 5, 11100 Riihimäki" },
      { id: "2", name: "Pääskypolun seurakuntakoti", address: "Pääskypolku 1, 11130 Riihimäki" },
    ],
  };
}

