import { test } from "node:test";
import assert from "node:assert/strict";
import { listDiscoveredExportTargets } from "../src/services/pi-discovery.mjs";

const services = [
  {
    id: "sissi-signage",
    name: "Sissi Info screens",
    type: "signage",
    endpoint_url: "https://kehitys.riihimaenseurakunta.fi/sissi",
    metadata: {
      export_targets: [
        { id: "screen-hameenkatu", name: "Hämeenkatu 7", category: "signage", kind: "screen", ingest: { url: "https://kehitys.riihimaenseurakunta.fi/sissi/api/v1/push", method: "POST" } },
      ],
    },
  },
  {
    id: "sissi-views",
    name: "Sissi Web views",
    type: "webview",
    endpoint_url: "https://kehitys.riihimaenseurakunta.fi/sissi",
    metadata: {
      export_targets: [
        { id: "aikuistyo-playlist", name: "Aikuistyö Playlist", category: "signage", kind: "view", ingest: { url: "https://kehitys.riihimaenseurakunta.fi/sissi/api/v1/push", method: "POST" } },
      ],
    },
  },
];

const mockFetch = async () => ({ ok: true, status: 200, json: async () => ({ services }) });

test("Sissi export targets keep their screen or view kind and instance base URL", async () => {
  const targets = await listDiscoveredExportTargets({ discoveryUrl: "https://tunnus.example.org", fetch: mockFetch });
  const byId = Object.fromEntries(targets.map((t) => [t.targetId, t]));
  assert.equal(byId["screen-hameenkatu"].kind, "screen");
  assert.equal(byId["aikuistyo-playlist"].kind, "view");
  assert.equal(byId["aikuistyo-playlist"].signageBaseUrl, "https://kehitys.riihimaenseurakunta.fi/sissi");
});
