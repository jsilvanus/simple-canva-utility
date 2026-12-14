export interface ServiceLike {
  id?: string;
  name?: string;
  type?: string;
  capabilities?: string[];
  organization?: unknown;
  parish?: unknown;
  metadata?: Record<string, unknown>;
}

export declare function serviceOrganization(service: ServiceLike | null | undefined): string;
export declare function serviceShortName(service: ServiceLike | null | undefined): string;
export declare function isAnnoService(service: ServiceLike | null | undefined): boolean;
export declare function discoveryServiceLabel(service: ServiceLike | null | undefined): string;
export declare function exportTargetLabel(options?: { system?: string; description?: string; instance?: string }): string;
export declare function piExportLabel(options?: { description?: string; venue?: string; org?: string }): string;
