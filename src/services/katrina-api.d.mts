export interface SlideSnippets {
  headline: string;
  time_and_venue: string;
  short_body: string;
  contact_line?: string;
  full_slide_block: string;
}

export interface KatrinaTenant {
  id: string;
  name: string;
  is_default?: boolean;
  auth_mode?: string;
  public_url?: string;
}

/** Where Sieve got an event: upstream system and parish tenant, as advertised by Sieve. */
export interface EventSourceInfo {
  id: string;
  upstream: string;
  upstream_label: string;
  tenant: string;
  tenant_label: string;
}

export interface EventItem {
  id: string;
  series_id?: string;
  title: string;
  start_time: string;
  end_time?: string;
  date_display: string;
  time_display: string;
  venue: string;
  venue_address?: string;
  category: string;
  categories?: string[];
  link_url?: string;
  description_clean?: string;
  slide_snippets?: SlideSnippets;
  _sourceId?: string;
  _sourceName?: string;
  _tenantId?: string;
  _tenantName?: string;
  source?: EventSourceInfo;
}

export function getKatrinaBaseUrl(baseUrl?: string): string;

export function normalizeMyTenants(body: unknown): KatrinaTenant[];

export interface SourceCollection {
  id: string;
  type: string;
  label: string;
  default: boolean;
  enabled: boolean;
  live: boolean;
  event_count: number;
}

export function normalizeSourceCollections(body: unknown): SourceCollection[];

export function fetchSourceCollections(options?: { baseUrl?: string; tenantId?: string }): Promise<SourceCollection[]>;

export function fetchMyTenants(baseUrl?: string): Promise<KatrinaTenant[]>;

export function fetchKatrinaTenants(baseUrl?: string): Promise<KatrinaTenant[]>;

export function fetchEvents(params?: {
  baseUrl?: string;
  tenantId?: string;
  startDate?: string;
  endDate?: string;
  category?: string;
  venue?: string;
  q?: string;
  page?: number;
  limit?: number;
  source?: string;
}): Promise<{ total: number; items: EventItem[] }>;

export function fetchEvent(id: string, options?: { baseUrl?: string; tenantId?: string }): Promise<EventItem>;

export function fetchCategories(options?: { baseUrl?: string; tenantId?: string; source?: string }): Promise<{
  categories: string[];
  main_groups: { id: string; name: string }[];
}>;

export function fetchVenues(options?: { baseUrl?: string; tenantId?: string; source?: string }): Promise<{
  venues: { id: string; name: string; address?: string }[];
}>;
