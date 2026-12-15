// Content Publisher intent: "Publish to Keskuskirkko" in Canva's Share menu. Canva shows our targets
// as output types, our settings form and our preview, exports the design, and hands us the files;
// we send them to the Pi gateway or to Signage (Sissi).
import type {
  ContentPublisherIntent,
  GetPublishConfigurationResponse,
  OutputTypeConfiguration,
  PublishContentRequest,
  PublishContentResponse,
  RenderPreviewUiRequest,
  RenderSettingsUiRequest,
} from "@canva/intents/content";
import { CONFIG } from "../../config.mjs";
import { createGoLiveList, pushContent, waitForTask, pushCanvaGraphic } from "../../services/gateway-api.mjs";
import { publishLeafletToSipsi } from "../../services/sipsi-api.mjs";
import { exportDesignToValopankki, getTrackedDesignAssets, reportValopankkiExport } from "../../services/valopankki-api.mjs";
import { renderInCanva } from "../../app/mount";
import { getTargets, targetById, validatePublishSettings, decodePublishRef, buildPushPayload, pigraphicsIngestBase } from "../publish-targets.mjs";
import type { Target } from "../publish-targets.mjs";
import { isSignageTarget, publishSignageContent } from "./signage-publisher.mjs";
import { gdprRecordAllows } from "../../services/gdpr-check.mjs";
import { listDiscoveredExportTargets, listValopankkiInstances } from "../../services/pi-discovery.mjs";
import { exportTargetLabel, piExportLabel, serviceShortName } from "../../services/service-labels.mjs";
import type { DiscoveredExportTarget, ValopankkiInstance } from "../../services/pi-discovery.d.mts";
import { SettingsUi } from "./settings_ui";
import { PreviewUi } from "./preview_ui";

// One Canva output type per target; Canva lists them as the choices in its publish dialog.
function outputTypeFor(target: Target): OutputTypeConfiguration {
  const accepts = target.accepts
    ? {
        ...(target.accepts.image ? { image: { format: "png" as const } } : {}),
        ...(target.accepts.video ? { video: { format: "mp4" as const } } : {}),
      }
    : {
        // Any design size is accepted: a size or ratio that does not match the target only gets a warning
        // in the preview, so it never blocks publishing.
        image: target.transparent ? { format: "png" as const, allowTransparentBackground: true } : { format: "png" as const },
      };

  const isSissi = target.kind === "signage" || target.kind === "signage-view";
  return {
    id: target.id,
    displayName: target.displayName,
    contentNoun: "content",
    mediaSlots: [
      {
        id: "slides",
        displayName: "Slides",
        fileCount: isSissi ? { exact: 1 } : { min: 1 },
        accepts,
      },
    ],
  };
}

/**
 * Export picker label from discovery: "<System> - <Description> (<Instance>)". The system is mapped from the
 * service type; description and instance come from discovery. Without a description the discovery name stands.
 */
function discoveredTargetLabel(target: DiscoveredExportTarget): string {
  if (["piprogram", "pigateway", "media-relay"].includes(target.serviceType ?? "")) {
    return piExportLabel({ description: target.description, venue: target.venue, org: target.organization });
  }
  if (!target.description) return target.name;
  return exportTargetLabel({
    system: serviceShortName({ type: target.serviceType, name: target.serviceName }),
    description: target.description,
    instance: target.organization,
  });
}

function outputTypeForDiscovered(target: DiscoveredExportTarget): OutputTypeConfiguration {
  const isPrint = target.category === "print" || target.formats.includes("pdf_standard");
  const docSize = (target.documentSize === "a3" || target.documentSize === "letter" || target.documentSize === "legal" ? target.documentSize : "a4") as "a4" | "a3" | "letter" | "legal";
  const accepts = isPrint
    ? { document: { format: "pdf_standard" as const, size: docSize } }
    : {
        ...(target.formats.includes("png") || target.formats.includes("jpeg") ? { image: { format: "png" as const } } : {}),
        ...(target.formats.includes("mp4") ? { video: { format: "mp4" as const } } : {}),
      };
  return {
    id: target.targetId,
    displayName: discoveredTargetLabel(target),
    contentNoun: "content",
    mediaSlots: [
      {
        id: "slides",
        displayName: isPrint ? "Brochure (PDF)" : target.category === "video" ? "Video" : "Slides",
        fileCount: isPrint || !target.multiPage ? { exact: 1 } : { min: 1 },
        accepts: Object.keys(accepts).length > 0 ? accepts : { image: { format: "png" as const } },
      },
    ],
  };
}

async function getPublishConfiguration(): Promise<GetPublishConfigurationResponse> {
  let discoveredTargets: DiscoveredExportTarget[] = [];
  let valopankkiInstances: ValopankkiInstance[] = [];
  try {
    [discoveredTargets, valopankkiInstances] = await Promise.all([
      listDiscoveredExportTargets(),
      listValopankkiInstances(),
    ]);
  } catch {
    // Discovery offline fallback
  }

  const outputTypes: OutputTypeConfiguration[] = [];

  // Pi: both Pi components come from discovery (Simer lists them as "Pi - Program|Graphics <Venue> (<Org>)").
  // Program keeps id "piprogram" (the gateway push); graphics is "pigraphics-stream" (PiGraphics, ATEM).
  // The static rows stand in only when discovery did not list that component (offline fallback).
  const piTargets = discoveredTargets.filter((t) => ["piprogram", "pigateway", "media-relay"].includes(t.serviceType ?? ""));
  const programTarget = piTargets.find((t) => t.category !== "graphics");
  const graphicsTarget = piTargets.find((t) => t.category === "graphics");
  if (programTarget) {
    outputTypes.push({ ...outputTypeForDiscovered(programTarget), id: "piprogram", displayName: programTarget.name || discoveredTargetLabel(programTarget) });
  } else {
    const piStatic = getTargets({ signageUrl: CONFIG.signageUrl }).find((t) => t.id === "piprogram");
    if (piStatic) outputTypes.push(outputTypeFor(piStatic));
  }
  if (graphicsTarget) {
    outputTypes.push({ ...outputTypeForDiscovered(graphicsTarget), id: "pigraphics-stream", displayName: graphicsTarget.name || discoveredTargetLabel(graphicsTarget) });
  } else {
    const atemStatic = getTargets({ signageUrl: CONFIG.signageUrl }).find((t) => t.id === "pigraphics-stream");
    if (atemStatic) outputTypes.push(outputTypeFor(atemStatic));
  }

  // PiGraphics (Keskuskirkko ATEM) is a fixed stream target. No Pi service advertises it in discovery, so it is
  // listed here whenever discovery is up; before this it was only added in the offline fallback and never showed.
  const atemStatic = getTargets({ signageUrl: CONFIG.signageUrl }).find((t) => t.id === "pigraphics-stream");
  if (atemStatic && !outputTypes.some((o) => o.id === atemStatic.id)) outputTypes.push(outputTypeFor(atemStatic));

  // Sissi lists one target per service (screens, web views): the screen or playlist is chosen in the settings.
  const sissiServicesSeen = new Set<string>();
  for (const dt of discoveredTargets) {
    if (outputTypes.some((o) => o.id === dt.targetId)) continue;
    // Pi components are listed above; a Pi export target from the relay is not a second entry.
    if (["piprogram", "pigateway", "media-relay"].includes(dt.serviceType ?? "")) continue;
    if (dt.category === "signage") {
      const key = `${dt.serviceId}:${dt.kind}`;
      if (sissiServicesSeen.has(key)) continue;
      sissiServicesSeen.add(key);
    }
    outputTypes.push(outputTypeForDiscovered(dt));
  }

  // Add discovered Valopankki instances if not already exposed via export_targets.
  if (valopankkiInstances.length > 0 && !outputTypes.some((o) => o.id.includes("valopankki"))) {
    const first = valopankkiInstances[0];
    outputTypes.push({
      id: "valopankki-library",
      displayName: first.name || "Valopankki",
      contentNoun: "content",
      mediaSlots: [
        {
          id: "slides",
          displayName: "Media",
          fileCount: { min: 1 },
          accepts: { image: { format: "png" }, video: { format: "mp4" } },
        },
      ],
    });
  }

  // Offline fallback when discovery returned no targets.
  if (outputTypes.length === 0) {
    const staticTargets = getTargets({ signageUrl: CONFIG.signageUrl, hasDiscoveredSaarnavideo: false }).filter(
      (t) => (t.kind !== "signage" && t.kind !== "signage-view" && t.id !== "saarnavideo") || t.enabled,
    );
    outputTypes.push(...staticTargets.map(outputTypeFor));
  }

  return { status: "completed", outputTypes };
}

function renderSettingsUi(request: RenderSettingsUiRequest) {
  renderInCanva(<SettingsUi {...request} />);
}

function renderPreviewUi(request: RenderPreviewUiRequest) {
  renderInCanva(<PreviewUi {...request} />);
}

async function publishContent({ outputMedia, outputType, publishRef }: PublishContentRequest): Promise<PublishContentResponse> {
  // GDPR gate for every export target: the settings UI stores the check record with the publish settings.
  const gdprRecord = (decodePublishRef(publishRef) as { gdpr?: { passed?: boolean; fingerprint?: string } }).gdpr;
  if (!gdprRecordAllows(gdprRecord)) {
    return {
      status: "app_error",
      message: "The GDPR check has not passed for this design. Run the GDPR check before exporting.",
      appDefinedPayload: "gdpr_check_required",
    };
  }

  let discoveredTargets: DiscoveredExportTarget[] = [];
  try {
    discoveredTargets = await listDiscoveredExportTargets();
  } catch {
    // Discovery offline fallback
  }

  const target = targetById(outputType.id, { signageUrl: CONFIG.signageUrl, discoveredTargets });
  if (isSignageTarget(target) || target?.category === "signage") {
    return publishSignageContent(
      { outputMedia, outputType, publishRef },
      { signageUrl: target?.ingestUrl || CONFIG.signageUrl, discoveredTargets }
    );
  }

  if (target?.kind === "valopankki") {
    const settings = { ...decodePublishRef(publishRef), targetId: outputType.id };
    const check = validatePublishSettings(settings);
    if (check.validityState !== "valid") {
      return {
        status: "app_error",
        message: `Publish settings are incomplete: ${check.errors.join(", ")}.`,
        appDefinedPayload: check.errors.join(","),
      };
    }
    const files = outputMedia.flatMap((media) => media.files ?? []);
    if (files.length === 0) {
      return { status: "app_error", message: "No image or video was exported from Canva." };
    }
    try {
      const trackedIds = getTrackedDesignAssets(settings.designId || "").map((a) => a.id);
      const usedAssetIds = Array.from(new Set([...(settings.valopankki?.usedAssetIds ?? []), ...trackedIds]));
      let lastAssetId: string | undefined;
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        const title =
          files.length > 1
            ? `${String(settings.name ?? "Canva Design")} — ${index + 1}`
            : String(settings.name ?? "Canva Design");
        const mediaType = /\.(mp4|mov|webm)(\?|$)/i.test(file.url) ? "video" : "image";
        const created = await exportDesignToValopankki(
          {
            title,
            fileUrl: file.url,
            mediaType,
            canvaDesignId: settings.designId,
            collectionId: settings.valopankki?.collectionId || undefined,
            isPrivate: Boolean(settings.valopankki?.isPrivate),
            usageChannels: settings.valopankki?.usageChannels ?? ["Print", "SoMe"],
            designerName: settings.valopankki?.designerName,
            usesPhotos: Boolean(settings.valopankki?.usesPhotos),
            photographerName: settings.valopankki?.photographerName,
            usedAssetIds,
            tags: settings.tags,
          },
          { valopankkiUrl: settings.valopankki?.valopankkiUrl || undefined },
        );
        if (created?.id) lastAssetId = created.id;
      }
      return { status: "completed", externalId: lastAssetId };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        status: "app_error",
        message: `Could not export design to Valopankki: ${detail}`,
        appDefinedPayload: detail.slice(0, 300),
      };
    }
  }

  if (target?.kind === "print" || target?.category === "print") {
    const settings = { ...decodePublishRef(publishRef), targetId: outputType.id };
    const check = validatePublishSettings(settings, { discoveredTargets });
    if (check.validityState !== "valid") {
      return {
        status: "app_error",
        message: `Publish settings are incomplete: ${check.errors.join(", ")}.`,
        appDefinedPayload: check.errors.join(","),
      };
    }
    const files = outputMedia.flatMap((media) => media.files ?? []);
    if (files.length === 0) {
      return { status: "app_error", message: "No PDF brochure was exported from Canva." };
    }
    if (!target.ingestUrl) {
      return { status: "app_error", message: "SiPSi print service address was not discovered." };
    }
    try {
      const res = await publishLeafletToSipsi({
        baseUrl: target.ingestUrl,
        title: String(settings.name ?? "Esite"),
        description: String(settings.print?.description ?? ""),
        sides: settings.print?.sides || (settings.print?.folded ? "two-sided-short-edge" : "one-sided"),
        enableOn: settings.print?.enableOn || null,
        disableOn: settings.print?.disableOn || null,
        tags: settings.print?.tags,
        pdfUrl: files[0].url,
        leafletId: settings.print?.leafletId ?? null,
      });
      if (settings.designId) {
        void reportValopankkiExport({
          canvaDesignId: settings.designId,
          canvaDesignTitle: String(settings.name ?? "Esite"),
          exportTarget: outputType.id,
        }).catch(() => {});
      }
      return { status: "completed", externalId: res.leafletId };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        status: "app_error",
        message: `Could not send brochure to SiPSi: ${detail}`,
        appDefinedPayload: detail.slice(0, 300),
      };
    }
  }

  if (target?.id === "pigraphics-stream") {
    const settings = { ...decodePublishRef(publishRef), targetId: outputType.id };
    const check = validatePublishSettings(settings);
    if (check.validityState !== "valid") {
      return { status: "app_error", message: `Publish settings are incomplete: ${check.errors.join(", ")}.`, appDefinedPayload: check.errors.join(",") };
    }
    const files = outputMedia.flatMap((media) => media.files ?? []);
    if (files.length === 0) return { status: "app_error", message: "No graphic was exported from Canva." };
    const from = settings.usage?.from ?? "";
    const to = settings.usage?.to || from;
    const useAt = from ? (from === to ? from : `${from}/${to}`) : null;
    const movement = settings.graphics?.movement === "none" ? "cut" : settings.graphics?.movement || "cut";
    // The discovered PiGraphics ingest (through the relay) when discovery has it; otherwise the configured gateway.
    const baseUrl = pigraphicsIngestBase(discoveredTargets);
    try {
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        await pushCanvaGraphic({
          title: files.length > 1 ? `${String(settings.name ?? "Graphic")} — ${index + 1}` : String(settings.name ?? "Graphic"),
          imageUrl: file.url,
          movement,
          useAt,
          tags: settings.tags,
          ...(baseUrl ? { baseUrl } : {}),
        });
      }
      if (settings.designId) {
        void reportValopankkiExport({
          canvaDesignId: settings.designId,
          canvaDesignTitle: String(settings.name ?? "Graphic"),
          exportTarget: outputType.id,
        }).catch(() => {});
      }
      return { status: "completed" };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { status: "app_error", message: `Could not send graphic to ATEM: ${detail}`, appDefinedPayload: detail.slice(0, 300) };
    }
  }

  const settings = { ...decodePublishRef(publishRef), targetId: outputType.id };
  const check = validatePublishSettings(settings);
  if (check.validityState !== "valid") {
    return { status: "app_error", message: `Publish settings are incomplete: ${check.errors.join(", ")}.`, appDefinedPayload: check.errors.join(",") };
  }
  if (target?.enabled !== true) {
    return { status: "app_error", message: "This target is not available yet." };
  }

  const pages = outputMedia
    .flatMap((media) => media.files)
    .map((file, index) => ({ url: file.url, pageNumber: index + 1, name: `Page ${index + 1}` }));
  if (pages.length === 0) {
    return { status: "app_error", message: "No slides were exported from Canva." };
  }

  try {
    const task = await pushContent(buildPushPayload(settings, pages));
    if (settings.designId) {
      void reportValopankkiExport({
        canvaDesignId: settings.designId,
        canvaDesignTitle: settings.name,
        exportTarget: outputType.id,
      }).catch(() => {});
    }
    const goLive = settings.goLive;
    if (!goLive?.on) return { status: "completed" };
    // Publish and go live: wait until the slides are in Pi Program, save the Go live list and send the user to its run link.
    // The push answer often carries the library item already; only wait when it does not.
    const finished = task.itemId ? task : await waitForTask(task.taskId);
    const list = await createGoLiveList({
      itemId: finished.itemId || task.itemId || "",
      title: settings.name,
      feed: goLive.feed,
      piOutput: goLive.piOutput,
      projector: goLive.projector,
      ftb: goLive.ftb,
    });
    return list.link ? { status: "completed", postPublishAction: { type: "redirect", url: list.link } } : { status: "completed" };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { status: "app_error", message: `Could not send to the church gateway: ${detail}`, appDefinedPayload: detail.slice(0, 300) };
  }
}

const contentPublisher: ContentPublisherIntent = { getPublishConfiguration, renderSettingsUi, renderPreviewUi, publishContent };
export default contentPublisher;
