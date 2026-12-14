export interface MapView {
  slug: string;
  title: string;
  event_count?: number;
}

export const DEFAULT_MAP_ZOOM: number;

export interface MapViewList {
  views: MapView[];
  dateWindow: { min: string; max: string } | null;
}

export function normalizeMyMapTenants(body: unknown): { id: string; name: string }[];

export function fetchMyMapTenants(options?: { baseUrl?: string }): Promise<{ id: string; name: string }[]>;

export function fetchMapViews(options?: { baseUrl?: string; tenantId?: string; date?: string }): Promise<MapViewList>;

export function dateOptionsInWindow(window: { min: string; max: string } | null, days?: number, from?: Date): string[];

export function fetchMapSvg(options: {
  baseUrl?: string;
  tenantId?: string;
  slug: string;
  date: string;
  zoom?: number;
}): Promise<string>;

export function mapDateOptions(days?: number, from?: Date): string[];

export function svgToDataUrl(svg: string): string;
