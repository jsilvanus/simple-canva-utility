import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rightsFingerprint,
  rightsRecordAllows,
  isRightsPassedFor,
  isRightsStale,
  previewKeyFor,
  runRightsCheck,
  setRightsChecker,
} from "../src/services/rights-check.mjs";

test("stub checker reports every asset OK and passes", async () => {
  setRightsChecker();
  const result = await runRightsCheck({ designId: "D1", previewKey: "a|b" });
  assert.equal(result.passed, true);
  assert.deepEqual(result.assets, []);
  assert.equal(result.fingerprint, rightsFingerprint({ designId: "D1", previewKey: "a|b" }));
});

test("a real checker's per-asset results decide the outcome", async () => {
  setRightsChecker(async () => ({
    passed: true,
    assets: [
      { id: "x", name: "Photo", ok: true },
      { id: "y", name: "Logo", ok: false, reason: "no publishing right" },
    ],
  }));
  const result = await runRightsCheck({ designId: "D1" });
  assert.equal(result.passed, false, "one blocked asset fails the whole check");
  assert.equal(result.assets[1].reason, "no publishing right");
  setRightsChecker();
});

test("a throwing checker fails closed with the error text", async () => {
  setRightsChecker(async () => {
    throw new Error("service down");
  });
  const result = await runRightsCheck({ designId: "D1" });
  assert.equal(result.passed, false);
  assert.equal(result.error, "service down");
  setRightsChecker();
});

test("a result only passes for the design it was run on", async () => {
  const before = await runRightsCheck({ designId: "D1", previewKey: "a" });
  const fp = rightsFingerprint({ designId: "D1", previewKey: "a" });
  assert.equal(isRightsPassedFor(before, fp), true);
  assert.equal(isRightsPassedFor(before, rightsFingerprint({ designId: "D1", previewKey: "a|new" })), false);
  assert.equal(isRightsStale(before, rightsFingerprint({ designId: "D1", previewKey: "a|new" })), true);
  assert.equal(isRightsStale(null, fp), false);
});

test("publish gate accepts only a passed record", () => {
  assert.equal(rightsRecordAllows({ passed: true, fingerprint: "f" }), true);
  assert.equal(rightsRecordAllows({ passed: false, fingerprint: "f" }), false);
  assert.equal(rightsRecordAllows(undefined), false);
});

test("preview key follows the slide ids", () => {
  assert.equal(previewKeyFor([{ id: "p1" }, { id: "p2" }]), "p1|p2");
  assert.equal(previewKeyFor(undefined), "");
});

test("requireRightsCheck throws RightsCheckError with the blocked asset when the check fails", async () => {
  const { requireRightsCheck, RightsCheckError, setRightsChecker, resetRightsChecker } = await import("../src/services/rights-check.mjs");
  setRightsChecker(async () => ({ passed: false, assets: [{ id: "a1", name: "Choir.jpg", ok: false, reason: "no consent" }] }));
  try {
    await assert.rejects(() => requireRightsCheck({ designId: "D1", previewKey: "k" }), (err) => {
      assert.ok(err instanceof RightsCheckError);
      assert.equal(err.code, "rights_check_failed");
      assert.match(err.message, /Choir\.jpg: no consent/);
      return true;
    });
  } finally {
    setRightsChecker();
  }
});

test("requireRightsCheck resolves with the result when the check passes", async () => {
  const { requireRightsCheck, setRightsChecker } = await import("../src/services/rights-check.mjs");
  setRightsChecker(async () => ({ passed: true, assets: [] }));
  try {
    const result = await requireRightsCheck({ designId: "D1", previewKey: "k" });
    assert.equal(result.passed, true);
  } finally {
    setRightsChecker();
  }
});
