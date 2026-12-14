import { test } from "node:test";
import assert from "node:assert/strict";
import { discoverAllServices, isLocalAnnoService } from "../src/services/pi-discovery.mjs";

const services = [
  {
    id: "anno-official",
    name: "Kirkkovuosi Anno",
    type: "anno-api",
    endpoint_url: "https://kehitys.riihimaenseurakunta.fi/vuosi",
    capabilities: ["church_year", "official_texts"],
    metadata: { source: "official" },
  },
  {
    id: "anno-local-relay",
    name: "Anno (paikalliset)",
    type: "anno-api",
    venue: "parish-wide",
    endpoint_url: "https://local.example.org/vuosi",
    capabilities: ["church_year", "church_year_local"],
    metadata: { source: "local", venue: "Riihimäki" },
  },
  {
    id: "other-local",
    name: "Paikallinen tekstipalvelu",
    type: "texts",
    endpoint_url: "https://texts.example.org/api",
    capabilities: ["church_year_local"],
    metadata: { source: "local", venue: "Hyvinkää" },
  },
];

const mockFetch = async () => ({ ok: true, status: 200, json: async () => ({ services }) });

test("official and local Anno providers are grouped by source", async () => {
  const catalog = await discoverAllServices({ discoveryUrl: "https://tunnus.example.org", fetch: mockFetch });
  assert.deepEqual(catalog.annoOfficialServices.map((s) => s.id), ["anno-official"]);
  assert.deepEqual(catalog.annoLocalServices.map((s) => s.id), ["anno-local-relay", "other-local"]);
  assert.equal(catalog.annoServices.length, 3);
});

test("local detection uses church_year_local, source local, and the legacy local_texts capability", () => {
  assert.equal(isLocalAnnoService({ capabilities: ["church_year_local"] }), true);
  assert.equal(isLocalAnnoService({ metadata: { source: "local" } }), true);
  assert.equal(isLocalAnnoService({ capabilities: ["church_year", "official_texts"], metadata: { source: "official" } }), false);
});
