import { test } from "node:test";
import assert from "node:assert/strict";
import { selectMapSources } from "../src/services/pi-discovery.mjs";
import { mapDateOptions, svgToDataUrl } from "../src/services/maps-api.mjs";

test("only events services with the maps capability are map sources", () => {
  const services = [
    { id: "sieve", name: "SiEvE", type: "events", url: "https://sieve.example/", capabilities: ["events", "maps", "canva_connector"] },
    { id: "plain", name: "Plain events", type: "events", url: "https://plain.example/", capabilities: ["events"] },
    { id: "pi", name: "Pi", type: "piprogram", url: "https://pi.example/", capabilities: ["maps"] },
  ];
  const sources = selectMapSources(services);
  assert.deepEqual(
    sources.map((s) => s.id),
    ["sieve"],
  );
  assert.equal(sources[0].endpoint_url, "https://sieve.example");
});

test("duplicate map sources are listed once", () => {
  const entry = { type: "events", capabilities: ["maps"], url: "https://sieve.example" };
  assert.equal(selectMapSources([entry, { ...entry, id: "again" }]).length, 1);
});

test("non-object entries are ignored", () => {
  assert.deepEqual(selectMapSources([null, "x", 3]), []);
});

test("date options start at the given day and are ISO dates", () => {
  const dates = mapDateOptions(3, new Date("2026-12-14T12:00:00Z"));
  assert.deepEqual(dates, ["2026-12-14", "2026-12-15", "2026-12-16"]);
});

test("SVG becomes a base64 data URL", () => {
  const url = svgToDataUrl("<svg>ä</svg>");
  assert.match(url, /^data:image\/svg\+xml;base64,/);
  const decoded = Buffer.from(url.split(",")[1], "base64").toString("utf8");
  assert.equal(decoded, "<svg>ä</svg>");
});

test("my-tenants body keeps only entries with an id", async () => {
  const { normalizeMyMapTenants } = await import("../src/services/maps-api.mjs");
  assert.deepEqual(normalizeMyMapTenants({ tenants: [{ id: "a", name: "Alpha" }, { name: "no id" }, null, { id: "b" }] }), [
    { id: "a", name: "Alpha" },
    { id: "b", name: "b" },
  ]);
  assert.deepEqual(normalizeMyMapTenants({}), []);
});

test("tenants/mine body becomes tenant objects, dropping entries without an id", async () => {
  const { normalizeMyTenants } = await import("../src/services/katrina-api.mjs");
  assert.deepEqual(
    normalizeMyTenants([
      { id: "riihimaki", name: "Riihimäki", is_default: true, parish: "riihimaki" },
      { name: "no id" },
      { id: "x" },
    ]),
    [
      { id: "riihimaki", name: "Riihimäki", is_default: true, auth_mode: undefined, public_url: undefined },
      { id: "x", name: "x", is_default: false, auth_mode: undefined, public_url: undefined },
    ],
  );
  assert.deepEqual(normalizeMyTenants({ tenants: [] }), []);
});

test("sources body becomes collections with live and default flags", async () => {
  const { normalizeSourceCollections } = await import("../src/services/katrina-api.mjs");
  const out = normalizeSourceCollections([
    { id: "kirkon", type: "katrina", label: "Kirkon tapahtumat", default: true, enabled: true, live: true, event_count: 12, horizon: {} },
    { id: "old", type: "ics", enabled: false, live: false },
    { type: "ics" },
  ]);
  assert.deepEqual(out, [
    { id: "kirkon", type: "katrina", label: "Kirkon tapahtumat", default: true, enabled: true, live: true, event_count: 12 },
    { id: "old", type: "ics", label: "old", default: false, enabled: false, live: false, event_count: 0 },
  ]);
  assert.deepEqual(normalizeSourceCollections({}), []);
});
