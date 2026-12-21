// "Export template to PiGraphics": takes the current page, removes its {Name} text boxes while the page is exported as
// an image, puts the boxes back, and sends the layout to PiGraphics. Only runs inside Canva.
//
// Decision (Juha, 2026-12-21): remove the boxes from the live page and restore them afterwards. Restored boxes are
// recreated from the recorded text and first-range style, so their z-order (they go on top) and any formatting
// beyond that style are not kept. Designs with more than one page are refused, because requestExport exports every
// page and the current page's index cannot be matched to the export yet.

import { collectTemplateFields } from "./pigraphics-template.mjs";
import { buildTemplateImportPayload } from "./pigraphics-template.mjs";
import { importPigraphicsTemplate, GatewayError } from "./gateway-api.mjs";
import { pigraphicsIngestBase } from "../intents/publish-targets.mjs";
import { getCurrentDesignId, getDesignTitle, isRunningInCanva } from "./canva-sdk.mjs";
import { previewKeyFor, requireRightsCheck } from "./rights-check.mjs";

export class TemplateExportError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "TemplateExportError";
    this.code = code;
  }
}

async function readAllPageCount(openDesign) {
  let count = 0;
  await openDesign({ type: "all_pages" }, async (session) => {
    const list = session?.pageRefs;
    count = typeof list?.length === "number" ? list.length : 0;
  });
  return count;
}

/** Re-creates a {Name} box from its record, on top of the page. */
function restoreField(elements, field, createRichtextRange) {
  const range = createRichtextRange();
  range.appendText(field.key ? `{${field.key}}` : field.sample, field.style ?? {});
  return elements.insertBefore(undefined, {
    type: "text",
    text: range,
    top: field.top,
    left: field.left,
    width: field.width,
    height: field.height,
    rotation: field.rotation,
  });
}

/**
 * Exports the current page as a template and sends it to PiGraphics. Returns { templateId, name, fieldCount,
 * warnings }. The gateway's response is returned as `response`. Throws TemplateExportError with a code for refusals.
 */
export async function exportCurrentPageAsPigraphicsTemplate({ discoveredTargets = [], gatewayUrl = null } = {}) {
  if (!isRunningInCanva()) {
    throw new TemplateExportError("Templates can only be exported from inside Canva.", "outside_canva");
  }
  const [{ openDesign, getCurrentPageContext, requestExport, createRichtextRange }, { features }] = await Promise.all([
    import("@canva/design"),
    import("@canva/platform"),
  ]);
  if (!features.isSupported(openDesign)) {
    throw new TemplateExportError("This Canva surface cannot export templates.", "unsupported");
  }

  const pageCount = await readAllPageCount(openDesign);
  if (pageCount > 1) {
    throw new TemplateExportError(
      `This design has ${pageCount} pages. Copy the page you want into its own design first; templates need a one-page design.`,
      "multi_page",
    );
  }

  const context = await getCurrentPageContext();
  const dims = context?.dimensions;
  if (!dims) throw new TemplateExportError("This page has no fixed size, so it cannot be a template.", "no_dimensions");

  let fields = [];
  let refs = [];
  let warnings = [];
  let background = null;
  let aborted = false;
  let restoreFailed = null;

  await openDesign({ type: "current_page" }, async (session) => {
    if (session?.page?.type !== "absolute") {
      throw new TemplateExportError("This page type is not supported.", "unsupported_page");
    }
    const collected = collectTemplateFields(session.page.elements);
    fields = collected.fields;
    refs = collected.refs;
    warnings = collected.warnings;
    if (fields.length === 0) throw new TemplateExportError("No {Name} fields were found on this page.", "no_fields");

    // Removes the boxes, exports the page, and always puts the boxes back.
    for (const ref of refs) ref.list.delete(ref.element);
    try {
      await session.sync();
      const exported = await requestExport({ acceptedFileTypes: [{ type: "png", zipped: "never" }] });
      if (exported.status === "aborted") aborted = true;
      else background = exported.exportBlobs?.[0]?.url ?? null;
    } finally {
      try {
        for (const field of fields) restoreField(session.page.elements, field, createRichtextRange);
        await session.sync();
      } catch (err) {
        restoreFailed = `${fields.map((f) => `{${f.key}}`).join(", ")} (${err?.message ?? err})`;
      }
    }
  });

  if (restoreFailed) {
    throw new TemplateExportError(`The fields could not be put back on the design: ${restoreFailed}. Re-create them by hand.`, "restore_failed");
  }
  if (aborted) throw new TemplateExportError("Export was cancelled.", "aborted");

  const name = (await getDesignTitle()) || "Canva template";
  const body = buildTemplateImportPayload({
    name,
    description: "Layout exported from Canva. Fields are filled in PiGraphics.",
    width: dims.width,
    height: dims.height,
    background,
    fields,
  });

  // Rights check on the background that is about to leave Canva.
  await requireRightsCheck({ designId: (await getCurrentDesignId()) ?? "", previewKey: previewKeyFor([{ id: background }]) });

  const baseUrl = pigraphicsIngestBase(discoveredTargets);
  try {
    const response = await importPigraphicsTemplate({ body, baseUrl, gatewayUrl });
    return { templateId: response?.id ?? response?.templateId ?? null, name, fieldCount: fields.length, warnings, response };
  } catch (err) {
    if (err instanceof GatewayError) throw new TemplateExportError(err.message, "gateway");
    throw err;
  }
}
