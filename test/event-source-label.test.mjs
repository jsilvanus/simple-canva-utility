import { test } from "node:test";
import assert from "node:assert/strict";
import { eventSourceLabel } from "../src/services/event-source-label.mjs";

test("builds the Sieve source label from upstream and tenant labels", () => {
  const ev = { _sourceName: "SiEvE", source: { upstream_label: "Kirkon tapahtumat", tenant_label: "Riihimäki" } };
  assert.equal(eventSourceLabel(ev), "SiEvE (Kirkon tapahtumat: Riihimäki)");
});

test("falls back to Sieve when no service name is known", () => {
  assert.equal(eventSourceLabel({ source: { upstream_label: "Katrina", tenant_label: "Riihimäki" } }), "Sieve (Katrina: Riihimäki)");
});

test("returns nothing for events without source info", () => {
  assert.equal(eventSourceLabel({ _sourceName: "SiEvE" }), undefined);
});
