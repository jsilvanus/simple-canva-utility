import { test, beforeEach, afterEach } from "node:test";
import { setOauthClient, resetOauthClient } from "../src/services/auth.mjs";
import assert from "node:assert/strict";
import { CONFIG } from "../src/config.mjs";
import { isRunningInCanva, exportDesignPages } from "../src/services/canva-sdk.mjs";
import {
  pushContent,
  parseUseAt,
  waitForTask,
  describeTask,
  setupPresentation,
  buildGoLiveSteps,
  createGoLiveList,
  controlSlide,
  toggleFtb,
  setProjectorPicMute,
  getGatewayStatus,
  pushCanvaGraphic,
  setCanvaGraphicOffAir,
  setFetchImpl,
  resetFetchImpl,
} from "../src/services/gateway-api.mjs";

beforeEach(() => {
  // Publishing needs a Tunnus sign-in; the tests sign in as a fixed person.
  setOauthClient({ getAccessToken: async () => ({ token: "tunnus-token" }) });
  // Use instant mock fetch during unit tests to avoid network timeouts
  setFetchImpl(async (url, init = {}) => {
    const rawPath = new URL(url).pathname;
    const path = rawPath.replace(/^\/canva/, "");
    const body = init.body ? JSON.parse(init.body) : {};

    if (path === "/api/v1/canva/push") {
      return new Response(
        JSON.stringify({
          taskId: "ctask_mock",
          presentationId: "pres_mock123",
          title: body.title,
          state: "queued",
          progress: 0,
          pageCount: body.pages?.length || 0,
          downloaded: { done: 0, total: body.pages?.length || 0 },
          pictures: { done: 0, total: 0 },
          saved: false,
          ready: false,
          error: null,
        }),
        { status: 202, headers: { "Content-Type": "application/json" } }
      );
    }

    if (path === "/api/v1/canva/setup") {
      return new Response(
        JSON.stringify({
          success: true,
          pipelineId: body.pipelineId,
          matrixRoute: body.matrixRoute,
          picMute: body.unblankProjectors ? false : true,
          currentSlide: body.cueSlide || 1,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (path === "/api/v1/canva/control") {
      let currentPage = 1;
      let ftb = false;
      let muted = undefined;
      if (body.action === "gotoPage") currentPage = body.page;
      if (body.action === "ftb") ftb = body.enabled;
      if (body.action === "picMute") muted = body.muted;
      return new Response(
        JSON.stringify({ success: true, currentPage, ftb, muted }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (path === "/api/v1/canva/status") {
      return new Response(
        JSON.stringify({
          online: true,
          pipelineId: "pipgm1",
          matrixRoute: "both_projectors",
          currentSlide: 1,
          totalSlides: 4,
          ftb: false,
          picMute: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (path === "/api/v1/graphics/canva/push") {
      return new Response(
        JSON.stringify({
          ok: true,
          title: body.title,
          slot: body.slot || 7,
          mediaPlayer: body.mediaPlayer || 1,
          movement: body.movement || "fly-left",
          keyer: body.keyer || "usk",
          autoHideMs: body.autoHideMs,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (path === "/api/v1/graphics/canva/off-air") {
      return new Response(
        JSON.stringify({
          ok: true,
          offAir: true,
          keyer: body.keyer || "usk",
          index: body.index || 1,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({ error: "Not Found" }), { status: 404 });
  });
});

afterEach(() => {
  resetOauthClient();
  resetFetchImpl();
});

test("CONFIG initializes with defaults or environment values", () => {
  assert.ok(CONFIG.appName, "appName must be present");
  assert.ok(CONFIG.gatewayUrl, "gatewayUrl must be present");
  assert.strictEqual(CONFIG.gatewayUrl.endsWith("/"), false, "gatewayUrl must not end with a slash");
});

test("canva-sdk detects environment and provides simulated export when outside Canva iframe", async () => {
  const inCanva = isRunningInCanva();
  assert.strictEqual(typeof inCanva, "boolean");

  const exportResult = await exportDesignPages();
  assert.strictEqual(exportResult.status, "completed");
  assert.ok(Array.isArray(exportResult.exportBlobs));
  assert.ok(exportResult.exportBlobs.length > 0);
  assert.ok(exportResult.exportBlobs[0].url);
  assert.strictEqual(exportResult.exportBlobs[0].pageNumber, 1);
});

test("gateway-api executes Step 1 (pushContent) successfully", async () => {
  const pages = [
    { pageNumber: 1, url: "https://export.canva.com/slide-1.png", name: "Intro" },
    { pageNumber: 2, url: "https://export.canva.com/slide-2.png", name: "Scripture" },
  ];

  const res = await pushContent({ title: "Sunday Service", pages });
  assert.strictEqual(res.taskId, "ctask_mock");
  assert.strictEqual(res.presentationId, "pres_mock123");
  assert.strictEqual(res.state, "queued");
  assert.strictEqual(res.pageCount, 2);
});

test("waitForTask reports every step until the slides are ready", async () => {
  const steps = [
    { state: "downloading", progress: 0.15, downloaded: { done: 1, total: 2 } },
    { state: "unpacking", progress: 0.3 },
    { state: "preparing", progress: 0.6, pictures: { done: 2, total: 4 }, saved: true },
    { state: "ready", progress: 1, pictures: { done: 4, total: 4 }, saved: true, ready: true },
  ];
  let n = 0;
  setFetchImpl(async () => new Response(JSON.stringify({ taskId: "t", presentationId: "p", pageCount: 2, ...steps[n++] }), { status: 200 }));
  const seen = [];
  const done = await waitForTask("t", { onUpdate: (t) => seen.push(describeTask(t).label), sleep: async () => {} });
  assert.strictEqual(done.ready, true);
  assert.deepStrictEqual(seen, [
    "Fetching slides from Canva 1/2",
    "Unpacking slides in Pi Program...",
    "Making thumbnails 2/4",
    "Ready to present",
  ]);
  assert.strictEqual(describeTask(steps[3]).percent, 100);
  assert.ok(describeTask({ state: "downloading", progress: 0 }).percent >= 30);
});

test("waitForTask rejects with the gateway's reason when the task fails", async () => {
  setFetchImpl(async () => new Response(JSON.stringify({ state: "failed", progress: 0.3, error: "a Canva page is larger than the limit" }), { status: 200 }));
  await assert.rejects(waitForTask("t", { sleep: async () => {} }), /larger than the limit/);
});

test("waitForTask gives up on an unknown task and survives a short network break", async () => {
  setFetchImpl(async () => new Response(JSON.stringify({ error: { message: "Unknown task" } }), { status: 404 }));
  await assert.rejects(waitForTask("gone", { sleep: async () => {} }), /Unknown task/);
  let calls = 0;
  setFetchImpl(async () => {
    calls += 1;
    if (calls < 3) throw new Error("offline");
    return new Response(JSON.stringify({ state: "ready", progress: 1, ready: true }), { status: 200 });
  });
  const done = await waitForTask("t", { sleep: async () => {} });
  assert.strictEqual(done.state, "ready");
});

test("pushContent refuses without a Tunnus sign-in and sends nothing", async () => {
  setOauthClient({ getAccessToken: async () => ({ token: null }) });
  let called = false;
  setFetchImpl(async () => {
    called = true;
    return new Response("{}", { status: 202, headers: { "Content-Type": "application/json" } });
  });
  await assert.rejects(pushContent({ title: "A", pages: [{ pageNumber: 1, url: "x" }] }), (e) => e.name === "SignInRequiredError");
  assert.equal(called, false);
});

test("pushContent sends only the Tunnus token, never the Settings key", async () => {
  let headers = null;
  setFetchImpl(async (url, init = {}) => {
    headers = init.headers;
    return new Response(JSON.stringify({ taskId: "t", presentationId: "p", state: "queued", ready: false, success: true }), { status: 202, headers: { "Content-Type": "application/json" } });
  });
  await pushContent({ title: "A", pages: [{ pageNumber: 1, url: "x" }] });
  assert.equal(headers.Authorization, "Bearer tunnus-token");
  assert.equal(headers["X-Api-Key"], undefined);
});

test("in dev mode without a gateway the push is simulated as a task that progresses to ready", async () => {
  setFetchImpl(async () => {
    throw new Error("connection refused");
  });
  const task = await pushContent({ title: "Dev", pages: [{ pageNumber: 1, url: "x" }, { pageNumber: 2, url: "y" }] });
  assert.ok(task.taskId.startsWith("sim_"));
  assert.strictEqual(task.isSimulated, true);
  const done = await waitForTask(task.taskId, { pollMs: 20 });
  assert.strictEqual(done.ready, true);
  assert.deepStrictEqual(done.pictures, { done: 4, total: 4 });
});

test("gateway-api executes Step 2 (setupPresentation) with pipeline and matrix routing", async () => {
  const res = await setupPresentation({
    presentationId: "pres_123",
    pipelineId: "pipgm1",
    matrixRoute: "both_projectors",
    unblankProjectors: true,
    cueSlide: 1,
  });

  assert.strictEqual(res.success, true);
  assert.strictEqual(res.pipelineId, "pipgm1");
  assert.strictEqual(res.matrixRoute, "both_projectors");
  assert.strictEqual(res.picMute, false);
  assert.strictEqual(res.currentSlide, 1);
});

test("gateway-api executes Step 3 (controlSlide next, prev, gotoPage)", async () => {
  const nextRes = await controlSlide({ pipelineId: "pipgm1", action: "next" });
  assert.strictEqual(nextRes.success, true);

  const prevRes = await controlSlide({ pipelineId: "pipgm1", action: "prev" });
  assert.strictEqual(prevRes.success, true);

  const jumpRes = await controlSlide({ pipelineId: "pipgm1", action: "gotoPage", page: 3 });
  assert.strictEqual(jumpRes.success, true);
  assert.strictEqual(jumpRes.currentPage, 3);
});

test("gateway-api executes Step 3 (toggleFtb)", async () => {
  const ftbOn = await toggleFtb({ pipelineId: "pipgm1", enabled: true });
  assert.strictEqual(ftbOn.success, true);
  assert.strictEqual(ftbOn.ftb, true);

  const ftbOff = await toggleFtb({ pipelineId: "pipgm1", enabled: false });
  assert.strictEqual(ftbOff.success, true);
  assert.strictEqual(ftbOff.ftb, false);
});

test("gateway-api executes Step 3 (setProjectorPicMute)", async () => {
  const muteOn = await setProjectorPicMute({ muted: true });
  assert.strictEqual(muteOn.success, true);
  assert.strictEqual(muteOn.muted, true);

  const muteOff = await setProjectorPicMute({ muted: false });
  assert.strictEqual(muteOff.success, true);
  assert.strictEqual(muteOff.muted, false);
});

test("gateway-api getGatewayStatus returns status object", async () => {
  const status = await getGatewayStatus("pipgm1");
  assert.strictEqual(status.online, true);
  assert.strictEqual(status.pipelineId, "pipgm1");
  assert.strictEqual(status.matrixRoute, "both_projectors");
  assert.strictEqual(status.ftb, false);
  assert.strictEqual(status.picMute, false);
});

test("gateway-api executes pushCanvaGraphic with Flying Key and auto-hide", async () => {
  const res = await pushCanvaGraphic({
    title: "Test Lower Third",
    imageUrl: "https://export.canva.dev/mock/page-1.png",
    movement: "fly-left",
    autoHideMs: 7000,
    slot: 8,
    keyer: "usk",
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.title, "Test Lower Third");
  assert.strictEqual(res.movement, "fly-left");
  assert.strictEqual(res.slot, 8);
  assert.strictEqual(res.keyer, "usk");
});

test("gateway-api executes setCanvaGraphicOffAir", async () => {
  const res = await setCanvaGraphicOffAir({ keyer: "usk", index: 1 });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.offAir, true);
  assert.strictEqual(res.keyer, "usk");
});

test("normalizeGatewayUrl accepts https (and http on localhost) and refuses the rest", async () => {
  const { normalizeGatewayUrl } = await import("../src/config.mjs");
  assert.strictEqual(normalizeGatewayUrl("https://gw.example.org/"), "https://gw.example.org");
  assert.strictEqual(normalizeGatewayUrl("http://localhost:3000"), "http://localhost:3000");
  assert.strictEqual(normalizeGatewayUrl("http://gw.example.org"), null);
  assert.strictEqual(normalizeGatewayUrl("https://user:pw@gw.example.org"), null);
  assert.strictEqual(normalizeGatewayUrl("javascript:alert(1)"), null);
  assert.strictEqual(normalizeGatewayUrl(""), null);
});

test("saved settings win over the build defaults and can be cleared", async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  try {
    const { CONFIG: cfg, saveRuntimeSettings, clearRuntimeSettings } = await import("../src/config.mjs");
    const before = cfg.gatewayUrl;
    saveRuntimeSettings({ gatewayUrl: "https://church.example.org/", gatewayApiKey: " k1 " });
    assert.strictEqual(cfg.gatewayUrl, "https://church.example.org");
    assert.strictEqual(cfg.gatewayApiKey, "k1");
    assert.throws(() => saveRuntimeSettings({ gatewayUrl: "http://plain.example.org", gatewayApiKey: "" }), /https/);
    clearRuntimeSettings();
    assert.strictEqual(cfg.gatewayUrl, before);
  } finally {
    delete globalThis.localStorage;
  }
});

test("parseUseAt accepts a date, a date with hour, a range and a list", () => {
  assert.equal(parseUseAt(""), null);
  assert.equal(parseUseAt("2026-11-08"), "2026-11-08");
  assert.equal(parseUseAt("2026-11-08T10"), "2026-11-08T10");
  assert.equal(parseUseAt("2026-11-08/2026-11-09"), "2026-11-08/2026-11-09");
  assert.deepEqual(parseUseAt("2026-11-08, 2026-11-15"), ["2026-11-08", "2026-11-15"]);
  assert.throws(() => parseUseAt("8.11.2026"), /not a service date/);
});

test("pushContent sends useAt, setupPresentation sends piOutput only when set", async () => {
  const bodies = [];
  setFetchImpl(async (url, init = {}) => {
    bodies.push({ path: new URL(url).pathname, body: JSON.parse(init.body) });
    return new Response(
      JSON.stringify({ taskId: "t", presentationId: "p", state: "queued", ready: false, success: true }),
      { status: 202, headers: { "Content-Type": "application/json" } }
    );
  });
  await pushContent({ title: "A", pages: [{ pageNumber: 1, url: "x" }], useAt: ["2026-11-08", "2026-11-15"] });
  await setupPresentation({ presentationId: "p", pipelineId: "pipgm1", matrixRoute: "none" });
  await setupPresentation({ presentationId: "p", pipelineId: "pipgm1", matrixRoute: "none", piOutput: "pi2" });
  assert.ok(bodies[0].path.endsWith("/api/v1/canva/push"));
  assert.deepEqual(bodies[0].body.useAt, ["2026-11-08", "2026-11-15"]);
  assert.equal("piOutput" in bodies[1].body, false);
  assert.equal(bodies[2].body.piOutput, "pi2");
});

test("buildGoLiveSteps: playlist, feed to Pi output, Pi output to projector, cue, fade to black", () => {
  const steps = buildGoLiveSteps({ itemId: "itm_1", title: "Sunday", feed: "pipgm2", piOutput: "pi2", projector: "right", ftb: true });
  assert.deepEqual(steps, [
    { action: "pipgm:playlist-set", params: { feed: "PiPGM2", itemIds: ["itm_1"], name: "Sunday" } },
    { action: "pipgm:route", params: { feed: "PiPGM2", output: "pi2" } },
    { action: "matrix:route", params: { input: 4, output: 2 } },
    { action: "pipgm:control", params: { feed: "PiPGM2", action: "gotoItem", itemIndex: 0 } },
    { action: "pipgm:ftb", params: { feed: "PiPGM2", on: true } },
  ]);
  const none = buildGoLiveSteps({ itemId: "i", feed: "pipgm1", piOutput: "pi1", projector: "none", ftb: false });
  assert.equal(none.some((s) => s.action === "matrix:route"), false);
  assert.throws(() => buildGoLiveSteps({ itemId: "", feed: "pipgm1", piOutput: "pi1", projector: "left", ftb: false }), /Push them again/);
  assert.throws(() => buildGoLiveSteps({ itemId: "i", feed: "pipgm9", piOutput: "pi1", projector: "left", ftb: false }), /feed/);
  assert.throws(() => buildGoLiveSteps({ itemId: "i", feed: "pipgm1", piOutput: "pi3", projector: "left", ftb: false }), /Pi output/);
});

test("createGoLiveList posts the steps to the Canva action list route and returns the link", async () => {
  const seen = [];
  setFetchImpl(async (url, init = {}) => {
    seen.push({ path: new URL(url).pathname, method: init.method, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ id: "u-1", runPath: "/run/u-1", link: "https://pc.example/run/u-1", expiresAt: "x" }), { status: 201, headers: { "content-type": "application/json" } });
  });
  const list = await createGoLiveList({ itemId: "itm_1", title: "Sunday", feed: "pipgm1", piOutput: "pi1", projector: "left", ftb: false });
  assert.equal(list.link, "https://pc.example/run/u-1");
  assert.ok(seen[0].path.endsWith("/api/v1/canva/action-lists"));
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].body.steps.length, 5);
});

test("anno-api prevSundayIso, nextSundayIso, and resolveEffectiveDate navigate Sundays around any date", async () => {
  const { prevSundayIso, nextSundayIso, resolveEffectiveDate } = await import("../src/services/anno-api.mjs");
  // 2026-12-02 is Wednesday
  assert.equal(prevSundayIso("2026-12-02"), "2026-11-29");
  assert.equal(nextSundayIso("2026-12-02"), "2026-12-06");
  assert.equal(resolveEffectiveDate("2026-12-02", "prevSunday"), "2026-11-29");
  assert.equal(resolveEffectiveDate("2026-12-02", "selected"), "2026-12-02");
  assert.equal(resolveEffectiveDate("2026-12-02", "nextSunday"), "2026-12-06");
  // On a Sunday, prev goes -7 days and next goes +7 days
  assert.equal(prevSundayIso("2026-11-29"), "2026-11-22");
  assert.equal(nextSundayIso("2026-11-29"), "2026-12-06");
});

test("anno-api resolveGloriaPatri returns empty string during Lent and text otherwise", async () => {
  const { resolveGloriaPatri, GLORIA_PATRI_TEXT } = await import("../src/services/anno-api.mjs");
  assert.equal(
    resolveGloriaPatri({ period: "Adventtiaika", liturgy: { gloriaPatri: true } }, { period: "Adventtiaika" }),
    GLORIA_PATRI_TEXT,
  );
  assert.equal(
    resolveGloriaPatri({ period: "Paastonaika", liturgy: { gloriaPatri: true } }, { period: "Paastonaika" }),
    "",
  );
  assert.equal(
    resolveGloriaPatri({ period: "Adventtiaika", liturgy: { gloriaPatri: false } }, { period: "Adventtiaika" }),
    "",
  );
});

test("anno-api getDate sends local=true and uses the given provider baseUrl", async () => {
  const { getDate } = await import("../src/services/anno-api.mjs");
  const { isLocalAnnoService } = await import("../src/services/pi-discovery.mjs");
  assert.equal(isLocalAnnoService({ type: "anno-api", capabilities: ["church_year", "local_texts"] }), true);
  assert.equal(isLocalAnnoService({ type: "anno-api", metadata: { source: "local" } }), true);
  assert.equal(isLocalAnnoService({ type: "anno-api", capabilities: ["church_year", "official_texts"] }), false);

  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    return new Response(JSON.stringify({ date: "2026-12-02", holyDay: null, additionalServices: [], weekdayMaterial: null, liturgicalColor: null }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  await getDate("2026-12-02", { local: true, baseUrl: "https://local.example/vuosi", fetch: fakeFetch });
  assert.equal(calls[0], "https://local.example/vuosi/api/v1/date/2026-12-02?cycles=false&local=true");
});

test("date_filter_utils matchesDateFilter handles start/end datetimes and permanentOnly", async () => {
  const { EMPTY_DATE_FILTER, isDateFilterActive, matchesDateFilter } = await import("../src/app/date_filter_utils.mjs");
  assert.equal(isDateFilterActive(EMPTY_DATE_FILTER), false);
  assert.equal(isDateFilterActive({ start: "2026-11-29T00:00", end: "", permanentOnly: false }), true);
  assert.equal(isDateFilterActive({ start: "", end: "", permanentOnly: true }), true);

  // Permanent-only matches only undated items
  assert.equal(matchesDateFilter([], { start: "", end: "", permanentOnly: true }), true);
  assert.equal(matchesDateFilter(["2026-11-29"], { start: "", end: "", permanentOnly: true }), false);

  // Range matching with date and datetime
  const range = { start: "2026-11-29T09:00", end: "2026-11-30T12:00", permanentOnly: false };
  assert.equal(matchesDateFilter(["2026-11-29"], range), true);
  assert.equal(matchesDateFilter(["2026-11-30T10:00"], range), true);
  assert.equal(matchesDateFilter(["2026-12-01T10:00"], range), false);
  assert.equal(matchesDateFilter([], range), false);
});
