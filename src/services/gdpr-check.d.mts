// Types for gdpr-check.mjs (GDPR publishing-permission gate in front of every Canva export).
export type GdprAssetResult = { id: string; name: string; ok: boolean; reason?: string };

export type GdprCheckResult = {
  fingerprint: string;
  passed: boolean;
  assets: GdprAssetResult[];
  checkedAt: string;
  error?: string;
};

export type GdprChecker = (input: { designId: string; previewKey: string }) => Promise<{
  passed: boolean;
  assets?: Array<{ id?: string; name?: string; ok?: boolean; reason?: string }>;
}>;

export const GDPR_CHANNEL: string;
export function setGdprChecker(checker?: GdprChecker): void;
export function gdprFingerprint(input?: { designId?: string; previewKey?: string }): string;
export function previewKeyFor(previews: ReadonlyArray<{ id?: string }> | undefined): string;
export function runGdprCheck(input?: { designId?: string; previewKey?: string }): Promise<GdprCheckResult>;
export function isGdprPassedFor(result: GdprCheckResult | null | undefined, fingerprint: string): boolean;
export function isGdprStale(result: GdprCheckResult | null | undefined, fingerprint: string): boolean;
export function gdprRecordAllows(record: { passed?: boolean; fingerprint?: string } | null | undefined): boolean;
export function writeGdprPreviewKey(key: string): void;
export function readGdprPreviewKey(): string;
export function subscribeGdprPreviewKey(onChange: (key: string) => void): () => void;
