import { discoverAllServices, listDiscoveredExportTargets, listPiSystems } from "./pi-discovery.mjs";
import { getGatewayStatus } from "./gateway-api.mjs";

/**
 * Fetches live connection counts for Design Intent and Publishing Intent indicators.
 * In dev mode, optional `globalThis.__CANVA_DEV_MOCK_CATALOG__` can override discovery.
 */
export async function loadConnectionSummary({ intent = "design" } = {}) {
  const devMock = globalThis.__CANVA_DEV_MOCK_CATALOG__;
  if (devMock) {
    return intent === "publish" ? devMock.publish : devMock.design;
  }

  const [catalog, exportTargets, piSystems, gwStatus] = await Promise.all([
    discoverAllServices().catch(() => ({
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
    })),
    listDiscoveredExportTargets().catch(() => []),
    listPiSystems().catch(() => []),
    getGatewayStatus("pipgm1").catch(() => ({ online: false })),
  ]);

function extractNames(items) {
  const seen = new Set();
  const out = [];
  for (const item of items ?? []) {
    const label = String(item?.name || item?.venue || item?.id || "").trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    out.push(label);
  }
  return out;
}

  const discoveredPiSystems = piSystems.filter((s) => s.source === "discovered");
  const discoveredPiCount = discoveredPiSystems.length;
  const piCount =
    discoveredPiCount > 0
      ? discoveredPiCount
      : catalog.piGateways.length > 0
        ? catalog.piGateways.length
        : gwStatus?.online
          ? 1
          : 0;
  const piNames =
    discoveredPiSystems.length > 0
      ? extractNames(discoveredPiSystems)
      : catalog.piGateways.length > 0
        ? extractNames(catalog.piGateways)
        : gwStatus?.online
          ? extractNames(piSystems)
          : [];

  if (intent === "publish") {
    const infoScreens = exportTargets.filter((t) => t.category === "signage" && t.serviceId !== "sissi-views");
    const webViews = exportTargets.filter((t) => t.serviceId === "sissi-views" || t.category === "web");
    const printTargets = exportTargets.filter((t) => t.category === "print");
    const printCount = printTargets.length > 0 ? printTargets.length : catalog.printServices.length;
    const printNames = printTargets.length > 0 ? extractNames(printTargets) : extractNames(catalog.printServices);

    return [
      { key: "pi", symbol: "🖥", label: "Pi Library", count: piCount, connected: piCount > 0, names: piNames },
      { key: "screens", symbol: "📺", label: "Info screens (Sissi)", count: infoScreens.length, connected: infoScreens.length > 0, names: extractNames(infoScreens) },
      { key: "views", symbol: "🌐", label: "Web views (Sissi)", count: webViews.length, connected: webViews.length > 0, names: extractNames(webViews) },
      { key: "print", symbol: "🖨", label: "Print service (SiPSi)", count: printCount, connected: printCount > 0, names: printNames },
    ];
  }

  const eventsCount = catalog.eventsServices?.length || 0;
  const annoOfficial = catalog.annoOfficialServices || [];
  const annoLocal = catalog.annoLocalServices || [];
  const valopankkiCount = catalog.valopankkiServices?.length || 0;

  return [
    { key: "pi", symbol: "🖥", label: "Pi Library", count: piCount, connected: piCount > 0, names: piNames },
    { key: "events", symbol: "📅", label: "Events (Katrina)", count: eventsCount, connected: eventsCount > 0, names: extractNames(catalog.eventsServices) },
    { key: "anno", symbol: "⛪", label: "Church Year (official)", count: annoOfficial.length, connected: annoOfficial.length > 0, names: extractNames(annoOfficial) },
    ...(annoLocal.length > 0
      ? annoLocal.map((s, i) => ({
          key: `anno-local-${s.id || i}`,
          symbol: "⛪",
          label: "Church Year (local)",
          count: 1,
          connected: true,
          names: extractNames([s]),
        }))
      : [{ key: "anno-local", symbol: "⛪", label: "Church Year (local)", count: 0, connected: false, names: [] }]),
    { key: "valopankki", symbol: "🖼", label: "Valopankki", count: valopankkiCount, connected: valopankkiCount > 0, names: extractNames(catalog.valopankkiServices) },
  ];
}
