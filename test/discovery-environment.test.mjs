import { test } from "node:test";
import assert from "node:assert/strict";
import { withDiscoveryEnvironment, isInSelectedEnvironment } from "../src/services/pi-discovery.mjs";

test("production adds no environment filter", () => {
  const url = "https://tunnus.example/api/v1/discovery?type=piprogram";
  assert.equal(withDiscoveryEnvironment(url, "production"), url);
});

test("staging adds the environment filter to a URL with and without a query", () => {
  assert.equal(
    new URL(withDiscoveryEnvironment("https://tunnus.example/api/v1/discovery?type=piprogram", "staging")).searchParams.get("environment"),
    "staging",
  );
  assert.equal(
    new URL(withDiscoveryEnvironment("https://tunnus.example/api/v1/discovery", "staging")).searchParams.get("environment"),
    "staging",
  );
});

test("entries without an environment count as production", () => {
  assert.equal(isInSelectedEnvironment({ id: "a" }, "production"), true);
  assert.equal(isInSelectedEnvironment({ id: "a", environment: null }, "production"), true);
  assert.equal(isInSelectedEnvironment({ id: "a", environment: "staging" }, "production"), false);
  assert.equal(isInSelectedEnvironment({ id: "a", environment: "staging" }, "staging"), true);
  assert.equal(isInSelectedEnvironment({ id: "a" }, "staging"), false);
});
