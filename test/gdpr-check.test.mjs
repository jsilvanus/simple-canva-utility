import { test } from "node:test";
import assert from "node:assert/strict";
import {
  gdprFingerprint,
  gdprRecordAllows,
  isGdprPassedFor,
  isGdprStale,
  previewKeyFor,
  runGdprCheck,
  setGdprChecker,
} from "../src/services/gdpr-check.mjs";

test("stub checker reports every asset OK and passes", async () => {
  setGdprChecker();
  const result = await runGdprCheck({ designId: "D1", previewKey: "a|b" });
  assert.equal(result.passed, true);
  assert.deepEqual(result.assets, []);
  assert.equal(result.fingerprint, gdprFingerprint({ designId: "D1", previewKey: "a|b" }));
});

test("a real checker's per-asset results decide the outcome", async () => {
  setGdprChecker(async () => ({
    passed: true,
    assets: [
      { id: "x", name: "Photo", ok: true },
      { id: "y", name: "Logo", ok: false, reason: "no publishing right" },
    ],
  }));
  const result = await runGdprCheck({ designId: "D1" });
  assert.equal(result.passed, false, "one blocked asset fails the whole check");
  assert.equal(result.assets[1].reason, "no publishing right");
  setGdprChecker();
});

test("a throwing checker fails closed with the error text", async () => {
  setGdprChecker(async () => {
    throw new Error("service down");
  });
  const result = await runGdprCheck({ designId: "D1" });
  assert.equal(result.passed, false);
  assert.equal(result.error, "service down");
  setGdprChecker();
});

test("a result only passes for the design it was run on", async () => {
  const before = await runGdprCheck({ designId: "D1", previewKey: "a" });
  const fp = gdprFingerprint({ designId: "D1", previewKey: "a" });
  assert.equal(isGdprPassedFor(before, fp), true);
  assert.equal(isGdprPassedFor(before, gdprFingerprint({ designId: "D1", previewKey: "a|new" })), false);
  assert.equal(isGdprStale(before, gdprFingerprint({ designId: "D1", previewKey: "a|new" })), true);
  assert.equal(isGdprStale(null, fp), false);
});

test("publish gate accepts only a passed record", () => {
  assert.equal(gdprRecordAllows({ passed: true, fingerprint: "f" }), true);
  assert.equal(gdprRecordAllows({ passed: false, fingerprint: "f" }), false);
  assert.equal(gdprRecordAllows(undefined), false);
});

test("preview key follows the slide ids", () => {
  assert.equal(previewKeyFor([{ id: "p1" }, { id: "p2" }]), "p1|p2");
  assert.equal(previewKeyFor(undefined), "");
});
