import { test } from "node:test";
import assert from "node:assert/strict";
import { isNonPiService } from "../src/services/pi-discovery.mjs";

test("Sieve-style events registration is not a Pi system", () => {
  assert.equal(isNonPiService({ name: "SiEvE", type: "events", capabilities: ["events", "calendar", "canva_connector"] }), true);
});

test("registration without a type but with events capabilities is not a Pi system", () => {
  assert.equal(isNonPiService({ capabilities: ["calendar", "canva_connector"] }), true);
});

test("piprogram and media-relay entries stay Pi systems", () => {
  assert.equal(isNonPiService({ type: "piprogram", capabilities: ["slides", "canva_proxy"] }), false);
  assert.equal(isNonPiService({ type: "media-relay", capabilities: ["pi_tunnel_router"] }), false);
});
