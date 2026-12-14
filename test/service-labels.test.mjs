import { test } from "node:test";
import assert from "node:assert/strict";
import { discoveryServiceLabel, serviceOrganization } from "../src/services/service-labels.mjs";
import { listPiSystems } from "../src/services/pi-discovery.mjs";

const ORG = "Riihimäen seurakunta";

test("discovery labels read service (organization); Anno keeps its own name", () => {
  assert.equal(discoveryServiceLabel({ type: "print", name: "Esitteiden itsetulostus (Sipsi)", metadata: { organization: ORG } }), `Sipsi (${ORG})`);
  assert.equal(discoveryServiceLabel({ type: "signage", name: "Sissi Info screens", organization: { name: ORG } }), `Sissi (${ORG})`);
  assert.equal(discoveryServiceLabel({ type: "valopankki", name: "Valopankki", parish: ORG }), `Valopankki (${ORG})`);
  assert.equal(discoveryServiceLabel({ type: "anno", name: "Kirkkovuosi (virallinen)", metadata: { organization: ORG } }), "Kirkkovuosi (virallinen)");
});

test("a service without organization data is labelled by service name only", () => {
  assert.equal(serviceOrganization({ name: "x" }), "");
  assert.equal(discoveryServiceLabel({ type: "print", name: "x" }), "Sipsi");
});

test("church-year entries without a type are not listed as Pi systems", async () => {
  const services = [
    { id: "anno-official", name: "Kirkkovuosi (virallinen)", capabilities: ["church_year"], endpoint_url: "https://anno.example.org" },
    { id: "untyped-thing", name: "Mystery", endpoint_url: "https://mystery.example.org" },
  ];
  const fetch = async () => ({ ok: true, status: 200, json: async () => ({ services }) });
  const systems = await listPiSystems({ discoveryUrl: "https://tunnus.example.org", gatewayUrl: "https://pi.example.org", fetch });
  assert.deepEqual(systems.map((s) => s.name), [systems[0].name]);
  assert.equal(systems.length, 1);
});

test("export label is System - Description (Instance), leaving out missing parts", async () => {
  const { exportTargetLabel } = await import("../src/services/service-labels.mjs");
  assert.equal(exportTargetLabel({ system: "Sissi", description: "Infonäytöt", instance: ORG }), `Sissi - Infonäytöt (${ORG})`);
  assert.equal(exportTargetLabel({ system: "Pi", description: "AV-järjestelmä: Keskuskirkko" }), "Pi - AV-järjestelmä: Keskuskirkko");
  assert.equal(exportTargetLabel({ system: "Sipsi", instance: ORG }), `Sipsi (${ORG})`);
});

test("Pi label is Pi - description: venue (org)", async () => {
  const { piExportLabel } = await import("../src/services/service-labels.mjs");
  assert.equal(piExportLabel({ description: "AV-järjestelmä", venue: "Keskuskirkko", org: ORG }), `Pi - AV-järjestelmä: Keskuskirkko (${ORG})`);
  assert.equal(piExportLabel({ venue: "Keskuskirkko" }), "Pi: Keskuskirkko");
});
