// Labels for discovered services, written as "Service (organization)" in discovery lists and
// "Service - Target (organization)" in export pickers. Pure functions, no Canva SDK imports.

/** Organization shown in brackets. Read from the first field that carries a plain name. */
export function serviceOrganization(service) {
  if (!service || typeof service !== "object") return "";
  const candidates = [
    service.organization,
    service.organization?.name,
    service.metadata?.organization,
    service.metadata?.organization?.name,
    service.metadata?.parish,
    service.metadata?.parish_name,
    service.parish,
    service.parish?.name,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim();
  }
  return "";
}

/** True for services whose names already carry their own qualifier, e.g. "Kirkkovuosi (virallinen)". */
const ANNO_TYPES = new Set(["anno", "anno-api", "vuosi"]);
const ANNO_CAPS = ["church_year", "church_year_local", "local_texts"];

function caps(service) {
  return Array.isArray(service?.capabilities) ? service.capabilities : [];
}

/** Short product name for a discovery entry; falls back to the entry's own name. */
export function serviceShortName(service) {
  const type = typeof service?.type === "string" ? service.type.toLowerCase() : "";
  const c = caps(service);
  if (type === "print" || c.includes("print_leaflet")) return "Sipsi";
  if (type === "signage" || type === "webview" || c.includes("screen_push") || c.includes("playlist_management") || c.includes("embed")) return "Sissi";
  if (type === "valopankki" || c.includes("asset_library") || c.includes("media_bank")) return "Valopankki";
  if (type === "events" || type === "katrina") return "Sieve";
  if (type === "piprogram" || type === "pigateway" || type === "media-relay") return "Pi";
  return String(service?.name || service?.id || "").trim();
}

/** Anno services keep their own name ("Kirkkovuosi (virallinen)"); they are not suffixed with an organization. */
export function isAnnoService(service) {
  const type = typeof service?.type === "string" ? service.type.toLowerCase() : "";
  return ANNO_TYPES.has(type) || ANNO_CAPS.some((c) => caps(service).includes(c));
}

/** Discovery list label: "Sipsi (Riihimäen seurakunta)". Anno keeps its name. */
export function discoveryServiceLabel(service) {
  if (isAnnoService(service)) return String(service?.name || service?.id || "").trim();
  const short = serviceShortName(service);
  const org = serviceOrganization(service);
  return org ? `${short} (${org})` : short;
}

/** Sissi's two services are listed as one entry each: screens and web views. */
export const SISSI_KIND_LABELS = { screen: "Infonäytöt", view: "Verkkonäkymät" };

/** Export picker label: "Sipsi - Esitteiden itsetulostus (Riihimäen seurakunta)". */
export function exportTargetLabel({ service, targetName, kind, org } = {}) {
  const organization = org ?? serviceOrganization(service);
  const short = serviceShortName(service);
  const isSissi = serviceShortName(service) === "Sissi";
  const part = isSissi && kind && SISSI_KIND_LABELS[kind] ? SISSI_KIND_LABELS[kind] : targetName;
  const base = part ? `${short} - ${part}` : short;
  return organization ? `${base} (${organization})` : base;
}
