import { getBearerToken } from "./auth.mjs";
import { getKatrinaBaseUrl } from "./katrina-api.mjs";

/**
 * @typedef {Object} MapView
 * @property {string} slug
 * @property {string} title
 * @property {number} [event_count] Events on the map's day, when Sieve reports it
 */

/**
 * @typedef {Object} MapViewList
 * @property {MapView[]} views
 * @property {{ min: string; max: string } | null} dateWindow Dates Sieve accepts, if reported
 */

/** Default zoom for map SVGs; Sieve accepts 6-17. */
export const DEFAULT_MAP_ZOOM = 14;

function tenantQuery(tenantId) {
  return tenantId && tenantId !== "default" ? `?tenant=${encodeURIComponent(tenantId)}` : "";
}

async function authHeaders(accept) {
  const headers = { Accept: accept };
  const token = await getBearerToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return headers;
}

/**
 * Normalizes the body of `GET /api/v1/maps/tenants` into `{ id, name }` pairs.
 * Anything without a usable id is dropped.
 * @param {unknown} body
 * @returns {{ id: string; name: string }[]}
 */
export function normalizeMyMapTenants(body) {
  const list = body && typeof body === "object" && Array.isArray(body.tenants) ? body.tenants : [];
  return list
    .filter((t) => t && typeof t === "object" && typeof t.id === "string" && t.id)
    .map((t) => ({ id: t.id, name: typeof t.name === "string" && t.name ? t.name : t.id }));
}

/**
 * Parishes (tenants) the signed-in user may read map views for, from `GET /api/v1/maps/tenants`.
 * The server filters by the token, so the list is never wider than the user's access.
 * @param {{ baseUrl?: string }} [options]
 * @returns {Promise<{ id: string; name: string }[]>}
 */
export async function fetchMyMapTenants({ baseUrl } = {}) {
  const base = getKatrinaBaseUrl(baseUrl);
  const res = await fetch(`${base}/api/v1/maps/tenants`, {
    headers: await authHeaders("application/json"),
  });
  if (!res.ok) throw new Error(`Maps tenants at ${base} returned HTTP ${res.status}`);
  return normalizeMyMapTenants(await res.json());
}

/**
 * Lists the saved map views of a tenant (`GET /api/v1/maps`). With `date`, each view's
 * `event_count` is the number of events on that day.
 * @param {{ baseUrl?: string; tenantId?: string; date?: string }} [options]
 * @returns {Promise<MapViewList>}
 */
export async function fetchMapViews({ baseUrl, tenantId, date } = {}) {
  const base = getKatrinaBaseUrl(baseUrl);
  const params = new URLSearchParams();
  if (tenantId && tenantId !== "default") params.set("tenant", tenantId);
  if (date) params.set("date", date);
  const query = params.toString() ? `?${params.toString()}` : "";
  const res = await fetch(`${base}/api/v1/maps${query}`, {
    headers: await authHeaders("application/json"),
  });
  if (!res.ok) throw new Error(`Maps API at ${base} returned HTTP ${res.status}`);
  const data = await res.json();
  const views = Array.isArray(data?.views) ? data.views : [];
  const win = data?.date_window;
  return {
    views: views
      .filter((v) => v && typeof v.slug === "string")
      .map((v) => ({
        slug: v.slug,
        title: typeof v.title === "string" && v.title ? v.title : v.slug,
        event_count: typeof v.event_count === "number" ? v.event_count : undefined,
      })),
    dateWindow: win && typeof win.min === "string" && typeof win.max === "string" ? { min: win.min, max: win.max } : null,
  };
}

/**
 * Fetches one map view rendered as SVG for a day (`GET /api/v1/maps/{slug}/{date}/{zoom}.svg`).
 * The request carries the user's bearer token, so Canva cannot fetch it by URL; the app
 * reads the SVG text and hands it to the design as a data URL.
 * @param {{ baseUrl?: string; tenantId?: string; slug: string; date: string; zoom?: number }} options
 * @returns {Promise<string>}
 */
export async function fetchMapSvg({ baseUrl, tenantId, slug, date, zoom = DEFAULT_MAP_ZOOM }) {
  const base = getKatrinaBaseUrl(baseUrl);
  const path = `${encodeURIComponent(slug)}/${encodeURIComponent(date)}/${Math.trunc(zoom)}.svg`;
  const res = await fetch(`${base}/api/v1/maps/${path}${tenantQuery(tenantId)}`, {
    headers: await authHeaders("image/svg+xml"),
  });
  if (!res.ok) throw new Error(`Map ${slug} returned HTTP ${res.status}`);
  return await res.text();
}

/**
 * The next `days` calendar dates starting at `from` (YYYY-MM-DD, Finnish time).
 * @param {number} [days=14]
 * @param {Date} [from=new Date()]
 * @returns {string[]}
 */
export function mapDateOptions(days = 14, from = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Helsinki", year: "numeric", month: "2-digit", day: "2-digit" });
  const out = [];
  for (let i = 0; i < days; i += 1) {
    out.push(fmt.format(new Date(from.getTime() + i * 24 * 60 * 60 * 1000)));
  }
  return out;
}

/**
 * The dates from `from` on, limited to Sieve's date window when it reports one.
 * @param {{ min: string; max: string } | null} window
 * @param {number} [days=14]
 * @param {Date} [from=new Date()]
 * @returns {string[]}
 */
export function dateOptionsInWindow(window, days = 14, from = new Date()) {
  return mapDateOptions(days, from).filter((d) => !window || (d >= window.min && d <= window.max));
}

/**
 * Encodes SVG text as a data URL that Canva's asset upload accepts.
 * @param {string} svg
 * @returns {string}
 */
export function svgToDataUrl(svg) {
  const bytes = new TextEncoder().encode(svg);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}
