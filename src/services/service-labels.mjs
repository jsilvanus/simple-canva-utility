// Labels for discovered services in the discovery list: "Service (organization)". Pure functions, no Canva SDK imports.
// Export pickers use the discovery export target name verbatim.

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

/**
 * Export picker label built from discovery data: "<System> - <Description> (<Instance>)".
 * The system comes from the service type (Canva's mapping); description and instance come from discovery.
 * A missing part is left out. With no description, the caller uses the discovery name verbatim instead.
 */
export function exportTargetLabel({ system, description, instance } = {}) {
  const sys = String(system ?? "").trim();
  const desc = String(description ?? "").trim();
  const inst = String(instance ?? "").trim();
  const base = sys && desc ? `${sys} - ${desc}` : sys || desc;
  return inst && base ? `${base} (${inst})` : base;
}

/** Pi export label: "Pi - <description>: <venue> (<org>)", e.g. "Pi - AV-järjestelmä: Keskuskirkko (Riihimäen seurakunta)". */
export function piExportLabel({ description, venue, org } = {}) {
  const desc = String(description ?? "").trim();
  const place = String(venue ?? "").trim();
  const inst = String(org ?? "").trim();
  const head = desc ? `Pi - ${desc}` : "Pi";
  const withVenue = place ? `${head}: ${place}` : head;
  return inst ? `${withVenue} (${inst})` : withVenue;
}
