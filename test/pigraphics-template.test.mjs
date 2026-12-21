import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fieldKeyFromText,
  collectTemplateFields,
  buildTemplateImportPayload,
} from "../src/services/pigraphics-template.mjs";

const textEl = (text, extra = {}, regions = [{ text, formatting: { fontSize: 48, color: "#ffffff", fontWeight: "bold", textAlign: "center" } }]) => ({
  type: "text",
  top: 10,
  left: 20,
  width: 400,
  height: 80,
  rotation: 0,
  ...extra,
  text: { readPlaintext: () => text, readTextRegions: () => regions },
});

test("fieldKeyFromText accepts a braced name and strips the braces", () => {
  assert.equal(fieldKeyFromText("{Title}"), "Title");
  assert.equal(fieldKeyFromText("  {Sub title_2}  "), "Sub title_2");
  assert.equal(fieldKeyFromText("{Title} extra"), null);
  assert.equal(fieldKeyFromText("{1st}"), null);
  assert.equal(fieldKeyFromText("{}"), null);
  assert.equal(fieldKeyFromText("{" + "a".repeat(33) + "}"), null);
  assert.equal(fieldKeyFromText("Title"), null);
});

test("collectTemplateFields keeps geometry, sample and first-range style, sorted by position", () => {
  const { fields, warnings } = collectTemplateFields([
    textEl("{Description}", { top: 300, left: 0, width: 900, height: 200, rotation: 0 }),
    textEl("Fixed heading"),
    textEl("{Title}", { top: 50, left: 100 }),
  ]);
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    fields.map((f) => f.key),
    ["Title", "Description"],
  );
  assert.deepEqual(fields[0], {
    key: "Title",
    top: 50,
    left: 100,
    width: 400,
    height: 80,
    rotation: 0,
    sample: "Title",
    style: { fontSize: 48, color: "#ffffff", fontWeight: "bold", textAlign: "center" },
  });
});

test("collectTemplateFields flattens groups with group offsets", () => {
  const group = {
    type: "group",
    top: 100,
    left: 200,
    contents: [textEl("{Name}", { top: 5, left: 7 })],
  };
  const { fields } = collectTemplateFields([group]);
  assert.equal(fields.length, 1);
  assert.equal(fields[0].top, 105);
  assert.equal(fields[0].left, 207);
});

test("collectTemplateFields reports mixed styling and duplicate keys", () => {
  const mixed = textEl("{Title}", {}, [
    { text: "{Ti", formatting: { fontSize: 48 } },
    { text: "tle}", formatting: { fontSize: 20 } },
  ]);
  const { fields, warnings } = collectTemplateFields([mixed, textEl("{Title}", { top: 500 })]);
  assert.equal(fields.length, 2);
  assert.equal(fields[0].style.fontSize, 48);
  assert.ok(warnings.includes("mixedStyle:Title"));
  assert.ok(warnings.includes("duplicateKey:Title"));
});

test("collectTemplateFields ignores non-text elements and tolerates missing text APIs", () => {
  const { fields } = collectTemplateFields([
    { type: "image", top: 0, left: 0 },
    { type: "text", top: 0, left: 0, text: { readPlaintext: () => "{Logo}" } },
  ]);
  assert.equal(fields.length, 1);
  assert.deepEqual(fields[0].style, {});
});

test("buildTemplateImportPayload builds the gateway body", () => {
  const body = buildTemplateImportPayload({
    name: "  Lower third  ",
    description: " Layout only ",
    width: 1920,
    height: 1080,
    background: "https://export.example/page.png",
    fields: [{ key: "Title", top: 1, left: 2, width: 3, height: 4, rotation: 0, sample: "Title", style: {} }],
  });
  assert.equal(body.name, "Lower third");
  assert.equal(body.description, "Layout only");
  assert.equal(body.width, 1920);
  assert.equal(body.fields[0].key, "Title");
});

test("buildTemplateImportPayload rejects unusable templates", () => {
  const base = { name: "A", width: 1920, height: 1080, background: "x", fields: [{ key: "Title" }] };
  assert.throws(() => buildTemplateImportPayload({ ...base, name: " " }), /name/);
  assert.throws(() => buildTemplateImportPayload({ ...base, width: 0 }), /size/);
  assert.throws(() => buildTemplateImportPayload({ ...base, background: "" }), /background/);
  assert.throws(() => buildTemplateImportPayload({ ...base, fields: [] }), /No \{Name\} fields/);
  assert.throws(() => buildTemplateImportPayload({ ...base, fields: [{ key: "Title" }, { key: "Title" }] }), /more than once/);
  assert.throws(() => buildTemplateImportPayload({ ...base, fields: [{ key: "1bad" }] }), /valid field name/);
});
