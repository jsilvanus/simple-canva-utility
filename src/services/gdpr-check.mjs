// GDPR check gate for Canva exports.
//
// Before a design can be exported to any target, every asset in it must pass a publishing-permission
// check. For now the checker is a stub that always reports "all good". A real checker can be plugged in
// with setGdprChecker(); it receives { designId, previewKey } and returns per-asset results:
//   { passed: boolean, assets: [{ id, name, ok, reason? }] }
//
// A result is tied to a fingerprint of the design it was run on. When the design changes (another design,
// or different slides), the fingerprint no longer matches and the check has to run again.

export const GDPR_CHANNEL = "sicut-gdpr";
const PREVIEW_KEY_STORAGE = "sicut.gdpr.previewKey";

/** @type {(input: { designId?: string, previewKey?: string }) => Promise<{ passed: boolean, assets?: Array<{ id?: string, name?: string, ok?: boolean, reason?: string }> }>} */
async function stubChecker() {
  return { passed: true, assets: [] };
}

let activeChecker = stubChecker;

/** Replace the checker, for example with a real permission check. Pass nothing to go back to the stub. */
export function setGdprChecker(checker) {
  if (checker !== undefined && typeof checker !== "function") {
    throw new TypeError("setGdprChecker expects an async function or nothing");
  }
  activeChecker = checker ?? stubChecker;
}

/** Stable identity of the design a check ran on. Changing either part makes an earlier result stale. */
export function gdprFingerprint({ designId = "", previewKey = "" } = {}) {
  return JSON.stringify([String(designId || ""), String(previewKey || "")]);
}

/** Preview key from the slides as Canva shows them: a change of slides gives a new key. */
export function previewKeyFor(previews) {
  return (Array.isArray(previews) ? previews : []).map((p) => String(p?.id ?? "")).join("|");
}

/**
 * Runs the active checker and normalises its answer. A checker that throws yields a failed result with the
 * error text, so the export stays blocked.
 * @returns {Promise<{ fingerprint: string, passed: boolean, assets: Array<{id: string, name: string, ok: boolean, reason?: string}>, checkedAt: string, error?: string }>}
 */
export async function runGdprCheck(input = {}) {
  const fingerprint = gdprFingerprint(input);
  const checkedAt = new Date().toISOString();
  let raw;
  try {
    raw = await activeChecker({ designId: input.designId ?? "", previewKey: input.previewKey ?? "" });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { fingerprint, passed: false, assets: [], checkedAt, error: detail.slice(0, 300) };
  }
  const assets = Array.isArray(raw?.assets)
    ? raw.assets.map((a) => ({
        id: String(a?.id ?? ""),
        name: String(a?.name ?? ""),
        ok: a?.ok === true,
        ...(a?.reason ? { reason: String(a.reason) } : {}),
      }))
    : [];
  const passed = raw?.passed === true && assets.every((a) => a.ok);
  return { fingerprint, passed, assets, checkedAt };
}

/** True only when the stored result passed and was run on the design identified by `fingerprint`. */
export function isGdprPassedFor(result, fingerprint) {
  return Boolean(result && result.passed === true && result.fingerprint === fingerprint);
}

/** True when a result exists but was run on a different design than the current one. */
export function isGdprStale(result, fingerprint) {
  return Boolean(result && result.fingerprint !== fingerprint);
}

/** Gate used at publish time: the publish settings carry the record of the last passed check. */
export function gdprRecordAllows(record) {
  return record?.passed === true && typeof record.fingerprint === "string";
}

/** Shares the current slides' key between the preview and settings UIs (same pattern as the signage drafts). */
export function writeGdprPreviewKey(key) {
  try {
    globalThis.localStorage?.setItem(PREVIEW_KEY_STORAGE, String(key ?? ""));
  } catch {
    // ignore storage errors
  }
  try {
    if (typeof globalThis.BroadcastChannel === "function") {
      const ch = new globalThis.BroadcastChannel(GDPR_CHANNEL);
      ch.postMessage({ previewKey: String(key ?? "") });
      ch.close();
    }
  } catch {
    // ignore
  }
}

export function readGdprPreviewKey() {
  try {
    return globalThis.localStorage?.getItem(PREVIEW_KEY_STORAGE) ?? "";
  } catch {
    return "";
  }
}

/** Calls onChange with each new preview key. Returns a cleanup function. */
export function subscribeGdprPreviewKey(onChange) {
  const cleanups = [];
  try {
    if (typeof globalThis.BroadcastChannel === "function") {
      const ch = new globalThis.BroadcastChannel(GDPR_CHANNEL);
      ch.onmessage = (event) => {
        if (typeof event?.data?.previewKey === "string") onChange(event.data.previewKey);
      };
      cleanups.push(() => ch.close());
    }
  } catch {
    // ignore
  }
  try {
    if (typeof globalThis.addEventListener === "function") {
      const handler = (event) => {
        if (event?.key === PREVIEW_KEY_STORAGE && typeof event.newValue === "string") onChange(event.newValue);
      };
      globalThis.addEventListener("storage", handler);
      cleanups.push(() => globalThis.removeEventListener("storage", handler));
    }
  } catch {
    // ignore
  }
  return () => cleanups.forEach((fn) => fn());
}
