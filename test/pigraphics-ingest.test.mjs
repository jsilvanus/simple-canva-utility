import { test } from "node:test";
import assert from "node:assert/strict";
import { pigraphicsIngestBase } from "../src/intents/publish-targets.mjs";

test("PiGraphics base is the discovered ingest without the push path", () => {
  const discovered = [
    { targetId: "piprogram", ingestUrl: "https://relay.example/pi/keskuskirkko/canva/api/v1/canva/push" },
    { targetId: "pigraphics-stream", ingestUrl: "https://relay.example/pi/keskuskirkko-graphics/canva/api/v1/graphics/canva/push" },
  ];
  assert.equal(pigraphicsIngestBase(discovered), "https://relay.example/pi/keskuskirkko-graphics/canva");
});

test("no discovered PiGraphics ingest means the gateway fallback (undefined)", () => {
  assert.equal(pigraphicsIngestBase([]), undefined);
  assert.equal(pigraphicsIngestBase(undefined), undefined);
  assert.equal(pigraphicsIngestBase([{ targetId: "pigraphics-stream" }]), undefined);
  assert.equal(pigraphicsIngestBase([{ targetId: "pigraphics-stream", ingestUrl: "https://relay.example/other" }]), undefined);
});
