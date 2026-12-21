// Types for rights-check.mjs (rights check: a publishing-permission gate in front of every Canva export).
export type RightsAssetResult = { id: string; name: string; ok: boolean; reason?: string };

export type RightsCheckResult = {
  fingerprint: string;
  passed: boolean;
  assets: RightsAssetResult[];
  checkedAt: string;
  error?: string;
};

export type RightsChecker = (input: { designId: string; previewKey: string }) => Promise<{
  passed: boolean;
  assets?: Array<{ id?: string; name?: string; ok?: boolean; reason?: string }>;
}>;

export const RIGHTS_CHANNEL: string;
export function setRightsChecker(checker?: RightsChecker): void;
export function rightsFingerprint(input?: { designId?: string; previewKey?: string }): string;
export function previewKeyFor(previews: ReadonlyArray<{ id?: string }> | undefined): string;
export function runRightsCheck(input?: { designId?: string; previewKey?: string }): Promise<RightsCheckResult>;
export function isRightsPassedFor(result: RightsCheckResult | null | undefined, fingerprint: string): boolean;
export function isRightsStale(result: RightsCheckResult | null | undefined, fingerprint: string): boolean;
export function rightsRecordAllows(record: { passed?: boolean; fingerprint?: string } | null | undefined): boolean;
export function writeRightsPreviewKey(key: string): void;
export function readRightsPreviewKey(): string;
export function subscribeRightsPreviewKey(onChange: (key: string) => void): () => void;
export declare class RightsCheckError extends Error {
  readonly code: "rights_check_failed";
  readonly result: RightsCheckResult;
  constructor(result: RightsCheckResult);
}
export function requireRightsCheck(input?: { designId?: string; previewKey?: string }): Promise<RightsCheckResult>;
