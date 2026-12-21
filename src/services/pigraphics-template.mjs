// PiGraphics templates from a Canva page. Pure functions, no Canva SDK imports, so they can be tested in Node.
//
// A text box whose whole text is a field name in braces, for example `{Title}`, becomes a template field. Its
// position, size, rotation and first-range style are kept; the braces are removed from the key. Other elements
// stay in the background image. Groups are flattened: child positions are relative to the group.

export const FIELD_PATTERN = /^\{([A-Za-z][A-Za-z0-9 _-]{0,31})\}$/;

const MAX_FIELDS = 100;

/** The field key of a text box, or null when its text is not a field name. */
export function fieldKeyFromText(text) {
  const match = FIELD_PATTERN.exec(String(text ?? "").trim());
  return match ? match[1] : null;
}

function readItems(list) {
  if (!list) return [];
  if (Array.isArray(list)) return list;
  const out = [];
  if (typeof list[Symbol.iterator] === "function") {
    for (const item of list) out.push(item);
    return out;
  }
  if (typeof list.length === "number") {
    for (let i = 0; i < list.length; i++) out.push(list.at ? list.at(i) : list[i]);
  }
  return out;
}

const num = (v, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/** Style of the first text range, plus whether later ranges differ from it (mixed styling). */
function readStyle(textRange) {
  let regions = [];
  try {
    regions = typeof textRange?.readTextRegions === "function" ? textRange.readTextRegions() : [];
  } catch {
    regions = [];
  }
  const first = regions[0]?.formatting ?? {};
  const style = {};
  if (typeof first.fontSize === "number") style.fontSize = first.fontSize;
  if (typeof first.color === "string") style.color = first.color;
  if (typeof first.fontWeight === "string") style.fontWeight = first.fontWeight;
  if (typeof first.textAlign === "string") style.textAlign = first.textAlign;
  const key = (f = {}) => JSON.stringify([f.fontSize, f.color, f.fontWeight, f.textAlign]);
  const mixedStyle = regions.slice(1).some((r) => key(r.formatting) !== key(first));
  return { style, mixedStyle };
}

/**
 * Walks Canva page elements and returns the template fields in reading order (top, then left), with group offsets
 * applied. `elements` is the page's element list (an iterable, array or list with length).
 * Returns { fields, refs, warnings }: refs[i] is { list, element } for fields[i], and warnings lists
 * "mixedStyle:<key>" and "duplicateKey:<key>" notes.
 */
export function collectTemplateFields(elements) {
  const found = [];
  const visit = (list, offsetTop, offsetLeft) => {
    for (const el of readItems(list)) {
      if (!el || typeof el !== "object") continue;
      const top = offsetTop + num(el.top);
      const left = offsetLeft + num(el.left);
      if (el.type === "text" && el.text && typeof el.text.readPlaintext === "function") {
        const key = fieldKeyFromText(el.text.readPlaintext());
        if (!key) continue;
        const { style, mixedStyle } = readStyle(el.text);
        found.push({
          ref: { list, element: el },
          key,
          top,
          left,
          width: num(el.width),
          height: num(el.height),
          rotation: num(el.rotation),
          sample: key,
          style,
          mixedStyle,
        });
      } else if (el.type === "group" && el.contents) {
        visit(el.contents, top, left);
      }
    }
  };
  visit(elements, 0, 0);
  found.sort((a, b) => (a.top !== b.top ? a.top - b.top : a.left - b.left));

  const warnings = [];
  const seen = new Set();
  for (const f of found) {
    if (f.mixedStyle) warnings.push(`mixedStyle:${f.key}`);
    if (seen.has(f.key)) warnings.push(`duplicateKey:${f.key}`);
    seen.add(f.key);
  }
  // `refs` are the element-list positions of each field (for the export, which removes and restores them).
  return {
    fields: found.map(({ mixedStyle, ref, ...field }) => field),
    refs: found.map((f) => f.ref),
    warnings,
  };
}

/**
 * Body for POST /api/v1/graphics/templates/import-canva. `background` is the page image (a URL or data reference,
 * as the export gives it). Throws an Error with a Finnish-neutral English message when the template is not usable.
 */
export function buildTemplateImportPayload({ name, description = "", width, height, background, fields }) {
  const cleanName = String(name ?? "").trim();
  if (!cleanName) throw new Error("A template needs a name.");
  if (cleanName.length > 200) throw new Error("The template name is too long (max 200 characters).");
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error("The page size is missing.");
  }
  if (!background || typeof background !== "string") throw new Error("The page background could not be exported.");
  if (!Array.isArray(fields) || fields.length === 0) throw new Error("No {Name} fields were found on this page.");
  if (fields.length > MAX_FIELDS) throw new Error(`Too many fields (max ${MAX_FIELDS}).`);
  const keys = new Set();
  for (const f of fields) {
    if (!FIELD_PATTERN.test(`{${f.key}}`)) throw new Error(`"${f.key}" is not a valid field name.`);
    if (keys.has(f.key)) throw new Error(`The field "${f.key}" is used more than once.`);
    keys.add(f.key);
  }
  return {
    name: cleanName,
    description: String(description ?? "").trim(),
    width,
    height,
    background,
    fields: fields.map((f) => ({
      key: f.key,
      top: f.top,
      left: f.left,
      width: f.width,
      height: f.height,
      rotation: f.rotation,
      sample: f.sample,
      style: f.style ?? {},
    })),
  };
}
