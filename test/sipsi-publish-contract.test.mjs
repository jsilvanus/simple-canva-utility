import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { setOauthClient, resetOauthClient } from "../src/services/auth.mjs";
import { publishLeafletToSipsi, resolveLeafletsUrl } from "../src/services/sipsi-api.mjs";

/** A stand-in for the SiPSi leaflet API with the request shapes the real server expects. */
function startFakeSipsi() {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, type: req.headers["content-type"], body });
    res.setHeader("content-type", "application/json");
    if (req.url === "/sipsi/api/v1/leaflets" && req.method === "POST") {
      res.statusCode = 201;
      return res.end(JSON.stringify({ id: "L1", title: JSON.parse(body).title, hasPdf: false }));
    }
    if (req.url === "/sipsi/api/v1/leaflets/L1/pdf" && req.method === "PUT") {
      return res.end(JSON.stringify({ id: "L1", hasPdf: true, pageCount: 1 }));
    }
    if (req.url === "/canva-export.pdf") {
      res.setHeader("content-type", "application/pdf");
      return res.end("%PDF-1.4 test");
    }
    res.statusCode = 404;
    res.end("{}");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, seen, port: server.address().port })));
}

test("publishLeafletToSipsi creates the leaflet, then uploads the exported PDF as multipart field 'file'", async () => {
  const { server, seen, port } = await startFakeSipsi();
  setOauthClient({ getAccessToken: async () => ({ token: "tunnus-token" }) });
  try {
    const result = await publishLeafletToSipsi({
      baseUrl: `http://127.0.0.1:${port}/sipsi`,
      title: "Adventin käsiohjelma",
      sides: "two-sided-long-edge",
      tags: ["Messu"],
      designId: "DAF_abc",
      pdfUrl: `http://127.0.0.1:${port}/canva-export.pdf`,
    });
    assert.equal(result.leafletId, "L1");
    const create = seen.find((s) => s.method === "POST");
    assert.equal(create.auth, "Bearer tunnus-token");
    assert.deepEqual(JSON.parse(create.body).tags, ["Messu"]);
    const upload = seen.find((s) => s.method === "PUT");
    assert.match(upload.type, /^multipart\/form-data/);
    assert.match(upload.body.toString("latin1"), /name="file"; filename="leaflet\.pdf"/);
    assert.match(upload.body.toString("latin1"), /%PDF-1\.4 test/);
  } finally {
    resetOauthClient();
    server.close();
  }
});

test("resolveLeafletsUrl accepts the base, the /api/v1 and the full leaflets URL", () => {
  for (const base of ["https://h/sipsi", "https://h/sipsi/", "https://h/sipsi/api/v1", "https://h/sipsi/api/v1/leaflets"]) {
    assert.equal(resolveLeafletsUrl(base), "https://h/sipsi/api/v1/leaflets");
  }
});
