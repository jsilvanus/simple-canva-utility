export declare class TemplateExportError extends Error {
  readonly code: string;
  constructor(message: string, code: string);
}

export declare function exportCurrentPageAsPigraphicsTemplate(options?: {
  discoveredTargets?: unknown[];
  gatewayUrl?: string | null;
}): Promise<{
  templateId: string | null;
  name: string;
  fieldCount: number;
  warnings: string[];
  response: unknown;
}>;
