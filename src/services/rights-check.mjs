// Rights check: a publishing-permission gate in front of every Canva export.
//
// Before a design can be exported to any target, every asset in it must pass a publishing-permission
// check. For now the checker is a stub that always reports "all good". A real checker can be plugged in
// with setRightsChecker(); it receives { designId, previewKey } and returns per-asset results:
//   { passed: boolean, assets: [{ id, name, ok, reason? }] }
//
// A result is tied to a fingerprint of the design it was run on. When the design changes (another design,
// or different slides), the fingerprint no longer matches and the check has to run again.

export const RIGHTS_CHANNEL = "sicut-rights";
const PREVIEW_KEY_STORAGE = "sicut.rights.previewKey";

/** @type {(input: { designId?: string, previewKey?: string }) => Promise<{ passed: boolean, assets?: Array<{ id?: string, name?: string, ok?: boolean, reason?: string }> }>} */
async function stubChecker() {
  return { passed: true, assets: [] };
}

let activeChecker = stubChecker;

/** Replace the checker, for example with a real permission check. Pass nothing to go back to the stub. */
export function setRightsChecker(checker) {
  if (checker !== undefined && typeof checker !== "function") {
    throw new TypeError("setRightsChecker expects an async function or nothing");
  }
  activeChecker = checker ?? stubChecker;
}

/** Stable identity of the design a check ran on. Changing either part makes an earlier result stale. */
export function rightsFingerprint({ designId = "", previewKey = "" } = {}) {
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
export async function runRightsCheck(input = {}) {
  const fingerprint = rightsFingerprint(input);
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
export function isRightsPassedFor(result, fingerprint) {
  return Boolean(result && result.passed === true && result.fingerprint === fingerprint);
}

/** True when a result exists but was run on a different design than the current one. */
export function isRightsStale(result, fingerprint) {
  return Boolean(result && result.fingerprint !== fingerprint);
}

/** Gate used at publish time: the publish settings carry the record of the last passed check. */
export function rightsRecordAllows(record) {
  return record?.passed === true && typeof record.fingerprint === "string";
}

/** Shares the current slides' key between the preview and settings UIs (same pattern as the signage drafts). */
export function writeRightsPreviewKey(key) {
  try {
    globalThis.localStorage?.setItem(PREVIEW_KEY_STORAGE, String(key ?? ""));
  } catch {
    // ignore storage errors
  }
  try {
    if (typeof globalThis.BroadcastChannel === "function") {
      const ch = new globalThis.BroadcastChannel(RIGHTS_CHANNEL);
      ch.postMessage({ previewKey: String(key ?? "") });
      ch.close();
    }
  } catch {
    // ignore
  }
}

export function readRightsPreviewKey() {
  try {
    return globalThis.localStorage?.getItem(PREVIEW_KEY_STORAGE) ?? "";
  } catch {
    return "";
  }
}

/** Calls onChange with each new preview key. Returns a cleanup function. */
export function subscribeRightsPreviewKey(onChange) {
  const cleanups = [];
  try {
    if (typeof globalThis.BroadcastChannel === "function") {
      const ch = new globalThis.BroadcastChannel(RIGHTS_CHANNEL);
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

/** Thrown by requireRightsCheck when the check did not pass. `result` is the check's answer. */
export class RightsCheckError extends Error {
  constructor(result) {
    const blocked = (result?.assets ?? []).filter((a) => !a.ok).map((a) => (a.reason ? `${a.name}: ${a.reason}` : a.name));
    const detail = result?.error ?? (blocked.length ? blocked.join("; ") : "no permission record");
    super(`The rights check did not pass: ${detail}`);
    this.name = "RightsCheckError";
    this.code = "rights_check_failed";
    this.result = result;
  }
}

/**
 * Runs the check right before an export and throws RightsCheckError unless it passed. Every export path that sends
 * content outside Canva calls this; the result is not cached, so each export is checked.
 */
export async function requireRightsCheck(input = {}) {
  const result = await runRightsCheck(input);
  if (!result.passed) throw new RightsCheckError(result);
  return result;
}
