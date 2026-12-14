import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchMyValopankkiParishes } from "../src/services/valopankki-api.mjs";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

test("lists the parishes from /api/v1/parishes/mine on the server root", async () => {
  let requested;
  const fetchFn = async (url) => {
    requested = url;
    return json({
      parishes: [{ slug: "riihimaki", name: "Riihimäen seurakunta" }],
    });
  };
  const list = await fetchMyValopankkiParishes({
    valopankkiUrl: "https://example.test/valopankki/api/canva/v1",
    fetch: fetchFn,
  });
  assert.equal(
    requested,
    "https://example.test/valopankki/api/v1/parishes/mine",
  );
  assert.deepEqual(list, [{ slug: "riihimaki", name: "Riihimäen seurakunta" }]);
});

test("fails closed: an error status gives no parishes", async () => {
  const list = await fetchMyValopankkiParishes({
    valopankkiUrl: "https://example.test",
    fetch: async () => json({ code: "AUTH_REQUIRED" }, 401),
  });
  assert.deepEqual(list, []);
});

test("fails closed: a network error or a malformed body gives no parishes", async () => {
  const down = await fetchMyValopankkiParishes({
    valopankkiUrl: "https://example.test",
    fetch: async () => {
      throw new Error("offline");
    },
  });
  assert.deepEqual(down, []);

  const malformed = await fetchMyValopankkiParishes({
    valopankkiUrl: "https://example.test",
    fetch: async () => json({ parishes: "riihimaki" }),
  });
  assert.deepEqual(malformed, []);
});
