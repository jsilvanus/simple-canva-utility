export interface ServiceLike {
  id?: string;
  name?: string;
  type?: string;
  capabilities?: string[];
  organization?: unknown;
  parish?: unknown;
  metadata?: Record<string, unknown>;
}

export declare const SISSI_KIND_LABELS: { screen: string; view: string };
export declare function serviceOrganization(service: ServiceLike | null | undefined): string;
export declare function serviceShortName(service: ServiceLike | null | undefined): string;
export declare function isAnnoService(service: ServiceLike | null | undefined): boolean;
export declare function discoveryServiceLabel(service: ServiceLike | null | undefined): string;
export declare function exportTargetLabel(options?: {
  service?: ServiceLike;
  targetName?: string;
  kind?: "screen" | "view" | string;
  org?: string;
}): string;
