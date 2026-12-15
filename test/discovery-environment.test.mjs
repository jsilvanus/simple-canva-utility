import { test } from "node:test";
import assert from "node:assert/strict";
import {
  withDiscoveryEnvironment,
  isInSelectedEnvironment,
  fetchDiscoveryResponse,
} from "../src/services/pi-discovery.mjs";

test("production adds no environment filter", () => {
  const url = "https://tunnus.example/api/v1/discovery?type=piprogram";
  assert.equal(withDiscoveryEnvironment(url, "production"), url);
});

test("staging adds the environment filter to a URL with and without a query", () => {
  assert.equal(
    new URL(
      withDiscoveryEnvironment(
        "https://tunnus.example/api/v1/discovery?type=piprogram",
        "staging",
      ),
    ).searchParams.get("environment"),
    "staging",
  );
  assert.equal(
    new URL(
      withDiscoveryEnvironment(
        "https://tunnus.example/api/v1/discovery",
        "staging",
      ),
    ).searchParams.get("environment"),
    "staging",
  );
});

test("entries without an environment count as production", () => {
  assert.equal(isInSelectedEnvironment({ id: "a" }, "production"), true);
  assert.equal(
    isInSelectedEnvironment({ id: "a", environment: null }, "production"),
    true,
  );
  assert.equal(
    isInSelectedEnvironment({ id: "a", environment: "staging" }, "production"),
    false,
  );
  assert.equal(
    isInSelectedEnvironment({ id: "a", environment: "staging" }, "staging"),
    true,
  );
  assert.equal(
    isInSelectedEnvironment({ id: "a", environment: null }, "staging"),
    false,
  );
});

test("entries without the environment field (older Tunnus) are kept, not hidden", () => {
  assert.equal(isInSelectedEnvironment({ id: "a" }, "staging"), true);
  assert.equal(isInSelectedEnvironment({ id: "a" }, "production"), true);
});

test("a failed filtered request is retried without the filter", async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    return { ok: calls.length > 1 };
  };
  const res = await fetchDiscoveryResponse(
    fetchFn,
    "https://tunnus.example/api/v1/discovery",
    {},
    "staging",
  );
  assert.equal(res.ok, true);
  assert.equal(new URL(calls[0]).searchParams.get("environment"), "staging");
  assert.equal(calls[1], "https://tunnus.example/api/v1/discovery");
});
