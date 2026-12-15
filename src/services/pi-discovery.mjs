import { CONFIG, normalizeGatewayUrl } from "../config.mjs";
import { getBearerToken } from "./auth.mjs";
import { serviceOrganization } from "./service-labels.mjs";

/**
 * Environment the user picked. "production" is the default and sends no filter; any other label is
 * sent as ?environment=<label>. Entries with no environment count as production.
 */
export function selectedDiscoveryEnvironment() {
  return CONFIG.discoveryEnvironment || "production";
}

/** Adds the environment filter to a discovery URL, except for production (no filter). */
export function withDiscoveryEnvironment(
  url,
  environment = selectedDiscoveryEnvironment(),
) {
  if (!environment || environment === "production") return url;
  const parsed = new URL(url);
  parsed.searchParams.set("environment", environment);
  return parsed.toString();
}

/**
 * True when a discovery entry belongs to the selected environment. An entry with a null environment
 * counts as production. An entry without the field at all (a Tunnus that predates the environment
 * label) cannot be judged, so it is kept rather than hidden.
 */
export function isInSelectedEnvironment(
  entry,
  environment = selectedDiscoveryEnvironment(),
) {
  if (!entry || typeof entry !== "object") return false;
  if (!("environment" in entry)) return true;
  const entryEnv =
    typeof entry.environment === "string" && entry.environment
      ? entry.environment
      : "production";
  return entryEnv === environment;
}

/**
 * Fetches a discovery URL with the environment filter. If the filtered request fails (for example a
 * Tunnus that does not know the filter yet), it retries once without it, so discovery never reports
 * nothing just because of the filter.
 */
export async function fetchDiscoveryResponse(
  fetchFn,
  url,
  init,
  environment = selectedDiscoveryEnvironment(),
) {
  const filtered = withDiscoveryEnvironment(url, environment);
  const res = await fetchFn(filtered, init);
  if (res.ok || filtered === url) return res;
  return fetchFn(url, init);
}

/** Capabilities that mark an events/calendar service (e.g. Sieve), never a Pi system. */
const EVENTS_CAPABILITIES = ["events", "calendar", "canva_connector"];

/** Church-year (Anno) capabilities: never a Pi system, even when the entry has no type. */
const ANNO_CAPABILITIES = ["church_year", "church_year_local", "local_texts"];

/**
 * True when a discovery entry is an events service or otherwise not a Pi system.
 * Checks type and capabilities, because entries without a top-level type (or with
 * canva-related capabilities) would otherwise fall through to the Pi fallback.
 * @param {any} entry
 */
export function isNonPiService(entry) {
  const entryType =
    typeof entry?.type === "string" ? entry.type.toLowerCase() : "";
  if (NON_PI_SERVICE_TYPES.has(entryType)) return true;
  const caps = Array.isArray(entry?.capabilities) ? entry.capabilities : [];
  if (
    caps.some((c) => ANNO_CAPABILITIES.includes(c)) &&
    !entryType.startsWith("pi")
  )
    return true;
  return (
    caps.some((c) => EVENTS_CAPABILITIES.includes(c)) &&
    !entryType.startsWith("pi")
  );
}

/**
 * Tunnus discovery types that are never Pi systems. Sieve (events) registers
 * with type "events" and may also advertise canva_proxy or routes.canva, so it
 * must not leak into the Pi library through the special-case branches.
 */
const NON_PI_SERVICE_TYPES = new Set([
  "events",
  "katrina",
  "valopankki",
  "anno",
  "anno-api",
  "vuosi",
  "print",
  "saarnavideo",
]);

/** Capabilities that mark a Pi system (PiProgram gateway, relay, or canva proxy). */
const PI_CAPABILITIES = [
  "slides",
  "stage_display",
  "atem",
  "pi_tunnel_router",
  "canva_proxy",
];

/** @param {any} entry */
function hasPiCapability(entry) {
  const caps = Array.isArray(entry?.capabilities) ? entry.capabilities : [];
  return caps.some((c) => PI_CAPABILITIES.includes(c));
}

/**
 * @typedef {Object} ServiceAuth
 * @property {'none' | 'api_key' | 'bearer' | 'oidc'} type
 * @property {string} [client_id]
 * @property {string[]} [scopes]
 * @property {string} [audience]
 * @property {string} [header_name]
 */

/**
 * @typedef {Object} DiscoveredService
 * @property {string} id
 * @property {string} name
 * @property {string} type
 * @property {string} venue
 * @property {string} url
 * @property {ServiceAuth} [auth]
 * @property {string[]} [capabilities]
 * @property {Record<string, unknown>} [metadata]
 */

/**
 * @typedef {Object} PiSystemEndpoint
 * @property {string} id
 * @property {string} name
 * @property {string} gatewayUrl
 * @property {'configured' | 'discovered'} source
 * @property {string} [venue]
 * @property {string} [location]
 * @property {boolean} [online]
 * @property {string} [type]
 * @property {ServiceAuth} [auth]
 * @property {string[]} [capabilities]
 * @property {Record<string, unknown>} [metadata]
 */

/**
 * Queries Tunnus Discovery API (`/api/v1/discovery`) for active Pi systems / PiProgram endpoints,
 * passing the user's Tunnus Bearer token for access and tenant context.
 * Always includes the primary configured gateway as the fallback entry.
 *
 * @param {Object} [options]
 * @param {string} [options.discoveryUrl]
 * @param {string} [options.gatewayUrl]
 * @param {string} [options.serviceType='piprogram']
 * @param {typeof fetch} [options.fetch]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<PiSystemEndpoint[]>}
 */
export async function listPiSystems({
  discoveryUrl = CONFIG.piDiscoveryUrl || CONFIG.tunnusUrl,
  gatewayUrl = CONFIG.gatewayUrl,
  serviceType = "piprogram",
  fetch: fetchFn = globalThis.fetch,
  signal,
} = {}) {
  const normalizedGateway = normalizeGatewayUrl(gatewayUrl) || gatewayUrl;
  const systems = [
    {
      id: "primary",
      name: "Keskuskirkko (Primary Gateway)",
      gatewayUrl: normalizedGateway,
      source: "configured",
      venue: "keskuskirkko",
      online: true,
      type: "piprogram",
    },
  ];

  const normalizedDiscovery = normalizeGatewayUrl(discoveryUrl);
  if (!normalizedDiscovery || typeof fetchFn !== "function") {
    return systems;
  }

  const token = await getBearerToken().catch(() => null);
  const headers = { Accept: "application/json" };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  // Tunnus Discovery contract:
  // 1. /api/v1/discovery?type=piprogram
  // 2. /api/v1/discovery/piprogram
  // 3. /api/v1/discovery (unfiltered)
  // 4. Fallback legacy /api/v1/pi-systems and /api/v1/systems
  const candidatePaths = [
    `/api/v1/discovery?type=${encodeURIComponent(serviceType)}`,
    `/api/v1/discovery/${encodeURIComponent(serviceType)}`,
    "/api/v1/discovery",
    "/api/v1/pi-systems",
    "/api/v1/systems",
  ];

  for (const path of candidatePaths) {
    try {
      const res = await fetchDiscoveryResponse(
        fetchFn,
        `${normalizedDiscovery}${path}`,
        {
          method: "GET",
          headers,
          signal,
        },
      );
      if (!res.ok) continue;
      const body = await res.json();

      /** @type {any[]} */
      let list = [];
      if (Array.isArray(body)) {
        list = body;
      } else if (Array.isArray(body?.services)) {
        // Tunnus OpenAPI DiscoveryResponse schema: { updated_at: string, services: DiscoveredService[] }
        list = body.services;
      } else if (Array.isArray(body?.items)) {
        list = body.items;
      } else if (Array.isArray(body?.systems)) {
        list = body.systems;
      }

      if (!list.length) continue;

      const seenUrls = new Set([normalizedGateway]);
      for (const entry of list) {
        if (!entry || typeof entry !== "object") continue;
        if (isNonPiService(entry)) continue;
        if (!isInSelectedEnvironment(entry)) continue;

        // 1. Check if entry is web-radio-relay (media-relay) aggregating multiple Pi systems
        const isMediaRelay =
          entry.type === "media-relay" ||
          (Array.isArray(entry.capabilities) &&
            (entry.capabilities.includes("pi_tunnel_router") ||
              entry.capabilities.includes("canva_proxy")));

        if (
          isMediaRelay &&
          entry.metadata?.venues &&
          typeof entry.metadata.venues === "object"
        ) {
          for (const [venueKey, venueInfo] of Object.entries(
            entry.metadata.venues,
          )) {
            if (!venueInfo || typeof venueInfo !== "object") continue;
            const canvaUrl = normalizeGatewayUrl(venueInfo.canva_url);
            if (!canvaUrl || seenUrls.has(canvaUrl)) continue;
            seenUrls.add(canvaUrl);

            systems.push({
              id: venueKey,
              name: String(
                venueInfo.name || `${entry.name || "Pi System"} (${venueKey})`,
              ),
              gatewayUrl: canvaUrl,
              source: "discovered",
              venue: venueKey,
              online: venueInfo.status === "online",
              type: "piprogram",
              capabilities: ["slides", "stage_display", "atem", "canva_proxy"],
              metadata: {
                ...venueInfo,
                mediaRelayUrl: entry.endpoint_url || entry.url,
              },
            });
          }
          continue;
        }

        // 2. Direct system entry from web-radio-relay /api/v1/systems
        if (entry.routes?.canva || entry.canva) {
          const rawCanva = entry.routes?.canva || entry.canva;
          const resolvedCanva = String(rawCanva).startsWith("http")
            ? rawCanva
            : `${normalizedDiscovery.replace(/\/+$/, "")}${String(rawCanva).startsWith("/") ? "" : "/"}${rawCanva}`;
          const canvaUrl = normalizeGatewayUrl(resolvedCanva);
          if (canvaUrl && !seenUrls.has(canvaUrl)) {
            seenUrls.add(canvaUrl);
            const venueName =
              typeof entry.venue === "object" ? entry.venue?.name : entry.venue;
            systems.push({
              id: String(entry.id || canvaUrl),
              name: String(entry.name || venueName || entry.id || canvaUrl),
              gatewayUrl: canvaUrl,
              source: "discovered",
              venue:
                typeof venueName === "string" ? venueName : String(entry.id),
              online:
                entry.status === "online" || typeof entry.online === "boolean"
                  ? entry.online
                  : true,
              type: "piprogram",
              capabilities: ["slides", "stage_display", "atem"],
              metadata:
                entry.metadata && typeof entry.metadata === "object"
                  ? entry.metadata
                  : undefined,
            });
            continue;
          }
        }

        // 3. Regular discovery filtering. An untyped entry is only a Pi system when it advertises Pi capabilities.
        if (!entry.type && !hasPiCapability(entry)) continue;
        if (
          entry.type &&
          serviceType &&
          entry.type !== serviceType &&
          entry.type !== "pigateway"
        ) {
          continue;
        }

        const rawUrl =
          entry.endpoint_url ||
          entry.url ||
          entry.gatewayUrl ||
          entry.tunnelUrl;
        const url = normalizeGatewayUrl(rawUrl);
        if (!url || seenUrls.has(url)) continue;
        seenUrls.add(url);

        systems.push({
          id: String(entry.id || url),
          name: String(entry.name || entry.label || entry.title || url),
          gatewayUrl: url,
          source: "discovered",
          venue: typeof entry.venue === "string" ? entry.venue : undefined,
          location:
            typeof entry.location === "string"
              ? entry.location
              : typeof entry.venue === "string"
                ? entry.venue
                : undefined,
          online: typeof entry.online === "boolean" ? entry.online : true,
          type: typeof entry.type === "string" ? entry.type : serviceType,
          auth:
            entry.auth && typeof entry.auth === "object"
              ? entry.auth
              : undefined,
          capabilities: Array.isArray(entry.capabilities)
            ? entry.capabilities
            : undefined,
          metadata:
            entry.metadata && typeof entry.metadata === "object"
              ? entry.metadata
              : undefined,
        });
      }

      if (systems.length > 1) {
        break; // Successfully discovered additional systems
      }
    } catch {
      // Continue to next candidate
    }
  }

  return systems;
}

/**
 * Resolves the absolute upload URL for an export target based on target.ingest and parent service URL.
 * Follows the Tunnus Discovery convention:
 * 1. If target.ingest.url is absolute (https://...), use directly.
 * 2. If target.ingest.path is relative (/api/v1/...), resolve against service root.
 *
 * @param {any} target
 * @param {any} service
 * @returns {string}
 */
export function resolveExportTargetIngestUrl(target, service) {
  if (!target?.ingest) return "";
  const rawUrl = target.ingest.url;
  if (typeof rawUrl === "string" && /^https?:\/\//i.test(rawUrl)) {
    return rawUrl;
  }
  const baseUrl =
    service?.endpoint_url || service?.gatewayUrl || service?.url || "";
  const path = target.ingest.path || "";
  if (!baseUrl) return path;

  const cleanBase = baseUrl.replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${cleanBase}${cleanPath}`;
}

/**
 * Resolves the authentication parameters for an export target, inheriting from parent service auth.
 *
 * @param {any} target
 * @param {any} service
 * @returns {ServiceAuth}
 */
export function resolveExportTargetAuth(target, service) {
  return target?.ingest?.auth || service?.auth || { type: "none" };
}

/**
 * Discovers Valopankki media library instances from Tunnus discovery or local configuration.
 * Supports multiple parish archives/libraries in the same collection.
 *
 * @param {Object} [options]
 * @param {string} [options.discoveryUrl]
 * @param {typeof fetch} [options.fetch]
 * @param {AbortSignal} [options.signal]
 */
export async function listValopankkiInstances({
  discoveryUrl = CONFIG.piDiscoveryUrl || CONFIG.tunnusUrl,
  fetch: fetchFn = globalThis.fetch,
  signal,
} = {}) {
  const defaultBank = {
    id: "primary",
    name: "Riihimäen seurakunta (Päävalopankki)",
    url:
      CONFIG.valopankkiUrl ||
      "https://kehitys.riihimaenseurakunta.fi/valopankki",
    endpoint_url:
      CONFIG.valopankkiUrl ||
      "https://kehitys.riihimaenseurakunta.fi/valopankki",
    venue: "parish-wide",
    source: "configured",
  };
  const banks = [defaultBank];
  const normalizedDiscovery = normalizeGatewayUrl(discoveryUrl);
  if (!normalizedDiscovery || typeof fetchFn !== "function") {
    return banks;
  }

  try {
    const token = await getBearerToken().catch(() => null);
    const headers = { Accept: "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await fetchDiscoveryResponse(
      fetchFn,
      `${normalizedDiscovery}/api/v1/discovery?type=valopankki`,
      {
        method: "GET",
        headers,
        signal,
      },
    );
    if (res.ok) {
      const data = await res.json();
      const allServices = Array.isArray(data?.services)
        ? data.services
        : Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data)
            ? data
            : [];
      const services = allServices.filter((s) => isInSelectedEnvironment(s));

      const seenUrls = new Set([normalizeGatewayUrl(defaultBank.url)]);
      for (const s of services) {
        if (!s || typeof s !== "object") continue;
        const serviceType =
          typeof s.type === "string" ? s.type.toLowerCase() : "";
        const caps = Array.isArray(s.capabilities) ? s.capabilities : [];
        if (serviceType && serviceType !== "valopankki") continue;
        if (
          !serviceType &&
          !caps.includes("media_bank") &&
          !caps.includes("asset_library")
        )
          continue;
        const rawUrl = s.endpoint_url || s.url;
        const norm = normalizeGatewayUrl(rawUrl);
        if (!norm || seenUrls.has(norm)) continue;
        seenUrls.add(norm);

        banks.push({
          id: String(s.id || norm),
          name: String(s.name || s.id || "Valopankki"),
          url: norm,
          endpoint_url: norm,
          venue: typeof s.venue === "string" ? s.venue : undefined,
          source: "discovered",
          auth: s.auth && typeof s.auth === "object" ? s.auth : undefined,
          metadata:
            s.metadata && typeof s.metadata === "object"
              ? s.metadata
              : undefined,
        });
      }
    }
  } catch {
    // Return configured fallback
  }

  return banks;
}

/**
 * Discovers all Katrina Tunneli event sources registered in Tunnus Discovery,
 * starting with the configured primary `CONFIG.katrinaUrl`.
 *
 * @param {Object} [options]
 * @param {string} [options.discoveryUrl]
 * @param {typeof fetch} [options.fetch]
 * @param {AbortSignal} [options.signal]
 */
export async function listKatrinaSources({
  discoveryUrl = CONFIG.piDiscoveryUrl || CONFIG.tunnusUrl,
  fetch: fetchFn = globalThis.fetch,
  signal,
} = {}) {
  const defaultSource = {
    id: "primary",
    name: "Riihimäki (Katrina)",
    url:
      normalizeGatewayUrl(CONFIG.katrinaUrl) ||
      "https://events.riihimaenseurakunta.fi",
    endpoint_url:
      normalizeGatewayUrl(CONFIG.katrinaUrl) ||
      "https://events.riihimaenseurakunta.fi",
    venue: "primary",
    source: "configured",
  };
  const sources = [defaultSource];
  const normalizedDiscovery = normalizeGatewayUrl(discoveryUrl);
  if (!normalizedDiscovery || typeof fetchFn !== "function") {
    return sources;
  }

  try {
    const token = await getBearerToken().catch(() => null);
    const headers = { Accept: "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await fetchDiscoveryResponse(
      fetchFn,
      `${normalizedDiscovery}/api/v1/discovery?type=events`,
      {
        method: "GET",
        headers,
        signal,
      },
    );
    if (res.ok) {
      const data = await res.json();
      const allServices = Array.isArray(data?.services)
        ? data.services
        : Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data)
            ? data
            : [];
      const services = allServices.filter((s) => isInSelectedEnvironment(s));

      const seenUrls = new Set([normalizeGatewayUrl(defaultSource.url)]);
      for (const s of services) {
        if (!s || typeof s !== "object") continue;
        const serviceType =
          typeof s.type === "string" ? s.type.toLowerCase() : "";
        const caps = Array.isArray(s.capabilities) ? s.capabilities : [];
        if (
          serviceType &&
          serviceType !== "events" &&
          serviceType !== "katrina"
        )
          continue;
        if (
          !serviceType &&
          !caps.includes("events") &&
          !caps.includes("calendar")
        )
          continue;
        const rawUrl = s.endpoint_url || s.url;
        const norm = normalizeGatewayUrl(rawUrl);
        if (!norm || seenUrls.has(norm)) continue;
        seenUrls.add(norm);

        sources.push({
          id: String(s.id || norm),
          name: String(s.name || s.id || "Katrina"),
          url: norm,
          endpoint_url: norm,
          venue: typeof s.venue === "string" ? s.venue : undefined,
          source: "discovered",
          auth: s.auth && typeof s.auth === "object" ? s.auth : undefined,
          metadata:
            s.metadata && typeof s.metadata === "object"
              ? s.metadata
              : undefined,
        });
      }
    }
  } catch {
    // Return configured fallback
  }

  // When Tunnus lists at least one events service, the configured primary (a legacy Katrina URL
  // that may be offline) is dropped, so its failures never mix into the event list.
  if (sources.length > 1) return sources.slice(1);
  return sources;
}

/**
 * Discovers export targets across all active parish services registered in Tunnus.
 * Parses the flattened `metadata.export_targets` list and applies URL resolution and auth inheritance.
 *
 * @param {Object} [options]
 * @param {string} [options.discoveryUrl]
 * @param {string} [options.category] Optional filter (e.g. 'slides', 'signage', 'broadcast')
 * @param {typeof fetch} [options.fetch]
 * @param {AbortSignal} [options.signal]
 */
export async function listDiscoveredExportTargets({
  discoveryUrl = CONFIG.piDiscoveryUrl || CONFIG.tunnusUrl,
  category,
  fetch: fetchFn = globalThis.fetch,
  signal,
} = {}) {
  const normalizedDiscovery = normalizeGatewayUrl(discoveryUrl);
  if (!normalizedDiscovery || typeof fetchFn !== "function") {
    return [];
  }

  const token = await getBearerToken().catch(() => null);
  const headers = { Accept: "application/json" };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  try {
    const res = await fetchDiscoveryResponse(
      fetchFn,
      `${normalizedDiscovery}/api/v1/discovery?capability=export_target`,
      {
        method: "GET",
        headers,
        signal,
      },
    );
    if (!res.ok) return [];
    const body = await res.json();
    const allServices = Array.isArray(body?.services)
      ? body.services
      : Array.isArray(body?.items)
        ? body.items
        : Array.isArray(body)
          ? body
          : [];
    const services = allServices.filter((s) => isInSelectedEnvironment(s));

    const resolvedTargets = [];
    for (const service of services) {
      if (!service || typeof service !== "object") continue;
      const targets = service.metadata?.export_targets;
      if (!Array.isArray(targets)) continue;

      for (const target of targets) {
        if (!target || typeof target !== "object") continue;
        if (category && target.category && target.category !== category)
          continue;

        resolvedTargets.push({
          targetId: target.id,
          serviceId: service.id,
          serviceName: service.name,
          serviceType:
            typeof service.type === "string"
              ? service.type.toLowerCase()
              : undefined,
          organization: serviceOrganization(service),
          description:
            typeof target.description === "string" && target.description.trim()
              ? target.description.trim()
              : undefined,
          venue: service.venue,
          name: target.name || target.id,
          category: target.category || "slides",
          aspectRatio: target.aspect_ratio || "16:9",
          resolution: target.resolution || { width: 1920, height: 1080 },
          formats: Array.isArray(target.formats) ? target.formats : ["png"],
          documentSize:
            typeof target.document_size === "string"
              ? target.document_size
              : "a4",
          multiPage: Boolean(target.multi_page),
          alphaChannel: Boolean(target.alpha_channel),
          ingestUrl: resolveExportTargetIngestUrl(target, service),
          // Sissi marks each target as a screen or a web view; older entries fall back to the -views service id.
          kind:
            target.kind === "view" || target.kind === "screen"
              ? target.kind
              : String(service.id || "").endsWith("-views")
                ? "view"
                : "screen",
          signageBaseUrl:
            String(resolveExportTargetIngestUrl(target, service) || "").replace(
              /\/api\/v1\/push\/?$/,
              "",
            ) || undefined,
          method: target.ingest?.method || "POST",
          auth: resolveExportTargetAuth(target, service),
          prefillRules: target.prefill_rules || { extract_text: false },
        });
      }
    }
    return resolvedTargets;
  } catch {
    return [];
  }
}

/**
 * @typedef {Object} DiscoveryCatalog
 * @property {DiscoveredService[]} piGateways
 * @property {DiscoveredService[]} signageServices
 * @property {DiscoveredService[]} valopankkiServices
 * @property {DiscoveredService[]} annoServices
 * @property {DiscoveredService[]} saarnavideoServices
 * @property {DiscoveredService[]} all
 */

/**
 * Discovers all active church services (Pi Gateways, Sissi/Signage, Valopankki, Anno, Saarnavideo) from Tunnus Discovery API.
 *
 * @param {Object} [options]
 * @param {string} [options.discoveryUrl]
 * @param {typeof fetch} [options.fetch]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<DiscoveryCatalog>}
 */
export function isLocalAnnoService(service) {
  const caps = Array.isArray(service?.capabilities) ? service.capabilities : [];
  return (
    caps.includes("church_year_local") ||
    caps.includes("local_texts") ||
    service?.metadata?.source === "local"
  );
}

export async function discoverAllServices({
  discoveryUrl = CONFIG.piDiscoveryUrl || CONFIG.tunnusUrl,
  environment = selectedDiscoveryEnvironment(),
  fetch: fetchFn = globalThis.fetch,
  signal,
} = {}) {
  /** @type {DiscoveryCatalog} */
  const result = {
    piGateways: [],
    signageServices: [],
    valopankkiServices: [],
    annoServices: [],
    annoOfficialServices: [],
    annoLocalServices: [],
    saarnavideoServices: [],
    printServices: [],
    eventsServices: [],
    all: [],
  };

  const normalizedDiscovery = normalizeGatewayUrl(discoveryUrl);
  if (!normalizedDiscovery || typeof fetchFn !== "function") {
    return result;
  }

  try {
    const token = await getBearerToken().catch(() => null);
    /** @type {Record<string, string>} */
    const headers = { Accept: "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await fetchDiscoveryResponse(
      fetchFn,
      `${normalizedDiscovery}/api/v1/discovery`,
      {
        method: "GET",
        headers,
        signal,
      },
    );
    if (!res.ok) return result;

    const data = await res.json();
    const list = Array.isArray(data?.services)
      ? data.services
      : Array.isArray(data?.items)
        ? data.items
        : Array.isArray(data)
          ? data
          : [];

    const selected = list.filter((s) =>
      isInSelectedEnvironment(s, environment),
    );
    result.all = selected;
    for (const service of selected) {
      if (!service || typeof service !== "object") continue;
      const type = String(service.type || "").toLowerCase();
      const caps = Array.isArray(service.capabilities)
        ? service.capabilities
        : [];
      // Events services (Sieve) are listed under events only, never as Pi, signage or print systems.
      if (type === "events" || type === "katrina") {
        result.eventsServices.push(service);
        continue;
      }

      if (
        type === "piprogram" ||
        type === "pigateway" ||
        type === "media-relay" ||
        caps.includes("slides") ||
        caps.includes("stage_display") ||
        caps.includes("pi_tunnel_router") ||
        caps.includes("canva_proxy")
      ) {
        result.piGateways.push(service);
      }
      if (
        type === "signage" ||
        type === "webview" ||
        caps.includes("screen_push") ||
        caps.includes("playlist_management") ||
        caps.includes("embed")
      ) {
        result.signageServices.push(service);
      }
      if (
        type === "valopankki" ||
        caps.includes("asset_library") ||
        caps.includes("media_bank")
      ) {
        result.valopankkiServices.push(service);
      }
      if (
        type === "anno" ||
        type === "anno-api" ||
        type === "vuosi" ||
        caps.includes("church_year") ||
        caps.includes("church_year_local")
      ) {
        result.annoServices.push(service);
        // Source decides the group: local providers (church_year_local / source "local") are kept apart from official ones.
        if (isLocalAnnoService(service)) result.annoLocalServices.push(service);
        else result.annoOfficialServices.push(service);
      }
      if (
        type === "events" ||
        type === "katrina" ||
        caps.includes("events") ||
        (caps.includes("calendar") &&
          type !== "anno" &&
          type !== "anno-api" &&
          type !== "vuosi")
      ) {
        result.eventsServices.push(service);
      }
      if (
        type === "saarnavideo" ||
        caps.includes("video_archive") ||
        caps.includes("sermon_video")
      ) {
        result.saarnavideoServices.push(service);
      }
      if (type === "print" || caps.includes("print_leaflet")) {
        result.printServices.push(service);
      }
    }
  } catch {
    // Return partial or empty catalog on network error
  }

  return result;
}

/**
 * Picks the events services (e.g. Sieve) that offer map views.
 * A service qualifies when it is an events service and advertises the `maps` capability.
 * @param {any[]} services Tunnus discovery entries
 * @returns {{ id: string; name: string; url: string; endpoint_url: string; venue?: string; source: 'discovered'; auth?: ServiceAuth; metadata?: Record<string, unknown> }[]}
 */
export function selectMapSources(services) {
  const sources = [];
  const seenUrls = new Set();
  for (const s of Array.isArray(services) ? services : []) {
    if (!s || typeof s !== "object") continue;
    const serviceType = typeof s.type === "string" ? s.type.toLowerCase() : "";
    if (serviceType !== "events" && serviceType !== "katrina") continue;
    const caps = Array.isArray(s.capabilities) ? s.capabilities : [];
    if (!caps.includes("maps")) continue;
    const norm = normalizeGatewayUrl(s.endpoint_url || s.url);
    if (!norm || seenUrls.has(norm)) continue;
    seenUrls.add(norm);
    sources.push({
      id: String(s.id || norm),
      name: String(s.name || s.id || "Sieve"),
      url: norm,
      endpoint_url: norm,
      venue: typeof s.venue === "string" ? s.venue : undefined,
      source: "discovered",
      auth: s.auth && typeof s.auth === "object" ? s.auth : undefined,
      metadata:
        s.metadata && typeof s.metadata === "object" ? s.metadata : undefined,
    });
  }
  return sources;
}

/**
 * Finds events services with map views through Tunnus discovery (`type=events`, capability `maps`).
 * Returns an empty list when discovery is unavailable; map views then simply have no source.
 * @param {Object} [options]
 * @param {string} [options.discoveryUrl]
 * @param {typeof fetch} [options.fetch]
 * @param {AbortSignal} [options.signal]
 */
export async function listMapSources({
  discoveryUrl = CONFIG.piDiscoveryUrl || CONFIG.tunnusUrl,
  fetch: fetchFn = globalThis.fetch,
  signal,
} = {}) {
  const normalizedDiscovery = normalizeGatewayUrl(discoveryUrl);
  if (!normalizedDiscovery || typeof fetchFn !== "function") return [];
  try {
    const token = await getBearerToken().catch(() => null);
    const headers = { Accept: "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const res = await fetchDiscoveryResponse(
      fetchFn,
      `${normalizedDiscovery}/api/v1/discovery?type=events`,
      { method: "GET", headers, signal },
    );
    if (!res.ok) return [];
    const data = await res.json();
    const allServices = Array.isArray(data?.services)
      ? data.services
      : Array.isArray(data?.items)
        ? data.items
        : Array.isArray(data)
          ? data
          : [];
    const services = allServices.filter((s) => isInSelectedEnvironment(s));
    return selectMapSources(services);
  } catch {
    return [];
  }
}
