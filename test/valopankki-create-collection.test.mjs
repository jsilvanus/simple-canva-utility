import { test } from "node:test";
import assert from "node:assert/strict";
import { createValopankkiCollection } from "../src/services/valopankki-api.mjs";

test("creating a collection without a sign-in is refused before any request is sent", async () => {
  let called = false;
  const fetch = async () => {
    called = true;
    return { ok: true, status: 201, json: async () => ({}) };
  };
  await assert.rejects(
    createValopankkiCollection({ name: "Test", valopankkiUrl: "https://valopankki.example.org", fetch }),
    (err) => err.name === "SignInRequiredError",
  );
  assert.equal(called, false);
});

test("an empty collection name is rejected", async () => {
  await assert.rejects(createValopankkiCollection({ name: "  ", fetch: async () => ({}) }), /name is required/);
});
