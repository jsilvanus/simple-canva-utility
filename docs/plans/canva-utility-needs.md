# Sicut (simple-canva-utility): what the Canva app needs from other services

Status: spec written from the code at jsilvanus/simple-canva-utility `main` (526fcf8), read-only. Tunnus code read from jsilvanus/tunnus `main`. Nothing was run against a live host (kehitys.riihimaenseurakunta.fi was blocked from this session, so the live discovery answer is not verified).

The app is a Canva App. It runs in the user's browser inside Canva. It calls other services directly with `fetch`. It has two intents: a Content Publisher (push a design out to a target) and a Data Connector (pull data into a design). It also has a Design Editor side panel.

## 1. Discovery (Tunnus)

Default base: `tunnusUrl` = `https://kehitys.riihimaenseurakunta.fi/identity` (`src/config.mjs`). Discovery base = `piDiscoveryUrl`, which defaults to `tunnusUrl` (or `VITE_PI_DISCOVERY_URL`, or Settings).

Calls the app makes (`src/services/pi-discovery.mjs`, `valopankki`, `katrina` lookups):

| Call | Used for |
|---|---|
| `GET {base}/api/v1/discovery?type=piprogram` | Pi Gateway list (targets for the Content Publisher). Fallbacks tried in order: `/api/v1/discovery/piprogram`, `/api/v1/discovery`, `/api/v1/pi-systems`, `/api/v1/systems` |
| `GET {base}/api/v1/discovery?type=valopankki` | Valopankki (media library) instances |
| `GET {base}/api/v1/discovery?type=katrina` | Katrina event service instances (data connector) |
| `GET {base}/api/v1/discovery?capability=export_target` | Export targets, read from `services[].metadata.export_targets[]` |
| `GET {base}/api/v1/discovery` | Unfiltered, sorted by `type` and `capabilities` locally |

Headers: `Accept: application/json` and `Authorization: Bearer <Tunnus token>` when the user is signed in. No other headers.

Response the app expects: `{ updated_at, services: [...] }` (also accepts a bare array, `items`, or `systems`). Each service: `id`, `name`, `type`, `venue`, `url`, `auth` (`{type: none|api_key|bearer|oidc, client_id?, scopes?, audience?, header_name?}`), `capabilities: string[]`, `metadata` (object).

Capability and type values the app reads:

- `type`: `piprogram`, `pigateway`, `media-relay`, `valopankki`, `katrina`.
- `capabilities`: `slides`, `stage_display`, `atem`, `canva_proxy`, `pi_tunnel_router`, `export_target`, `embed`, `screen_push`, `print_leaflet`, `asset_library`, `media_bank`, `church_year`, `events`, `calendar`.
- `metadata.export_targets[]`: `{ id, name, category, url?, auth?, ... }`. `category` values the app knows: `slides`, `signage`, `broadcast`, `print`, `valopankki`.
- `metadata.venues` (media-relay only): map of `venueKey` → `{ name, canva_url, status: "online"|..., ... }`.

Mock data in `src/dev.tsx` shows the intended shape (for example `type: "valopankki"`, `capabilities: ["asset_library","media_bank"]`).

### Why discovery "finds nothing" (from the Tunnus code)

Tunnus (`src/services/store.js` `getDiscoveryCatalog`, `src/web/discovery.js`):

- The catalog is only what services registered. Services add themselves with `PUT /api/v1/discovery/services/:id` (OIDC client auth) and keep alive with `POST .../heartbeat`. Nothing is seeded by Tunnus itself.
- Filters are exact string matches on `type`, `venue`, and `capability` (array contains). `type=piprogram` matches only services whose `type` is exactly `piprogram`. Disabled services (`disabled = true`) are hidden.
- `fresh=<seconds>` is supported (1 to 86400) but the app does not send it.
- The discovery GET is unauthenticated. A bearer token is harmless.

So an empty result means one of: no producer has registered yet; the registered `type`/`capabilities` strings differ from the list above; the service is disabled; or the base URL path is wrong. The path `/identity/api/v1/discovery` assumes Traefik strips the `/identity` prefix. This session could not reach the host to confirm (HTTP 403 from the proxy), so that part is unverified. First check: `curl https://kehitys.riihimaenseurakunta.fi/identity/api/v1/discovery` and see whether `services` is empty.

**Producers must register** (this is the "needs" for the other threads):

- Valopankki: `type: "valopankki"`, `capabilities` including `asset_library`, `media_bank`, plus `export_target` if it accepts exports, and `metadata.export_targets` with `category: "valopankki"`.
- Katrina: `type: "katrina"`, `capabilities` including `events`, `calendar`.
- Pi Gateway (`piprogram`): `type: "piprogram"`, `capabilities` including `slides`, `canva_proxy`, `export_target` with `category: "slides"`.
- Sissi (signage): `export_target` with `category: "signage"` (targets are the screens/views the app loads from Sissi).
- SiPSi (leaflets): `export_target` with `category: "print"` if it should appear as a print target (app uses `print_leaflet`).
- Anno API: not discovered. Base URL is configured (`annoUrl`, `localAnnoUrl`).

## 2. Import side (service → Canva, Data Connector)

The Data Connector (`src/intents/data_connector/index.tsx`) pulls structured data from these services. Each is a plain JSON GET.

### Anno API (`annoUrl`, default configured; `src/services/anno-api.mjs`)
Base `{annoUrl}/api/v1`.

- `GET /today?cycles=<bool>&local=<bool>` returns the resolved date (`date`, `churchYear`, `holyDay`, `liturgicalColor`, `dailyLectionary`).
- `GET /date/{YYYY-MM-DD}?cycles=&local=` same shape for a date.
- `GET /today/lectionary?day=&local=` and `GET /date/{date}/lectionary?day=&local=` return `{ date, day: {name, slug, type}, lectionary }`.
- `GET /year/{year}/calendar` returns `{ churchYear, entries: [{date, slug, name, type, theme, liturgicalColor, gospel}] }`.

Colour names in the response are Finnish or English (`valkoinen`, `vihreä`, `violetti`, `sininen`, `punainen`, `musta`, and English equivalents). The app maps them to hex. Unknown names fall back to `#7E003E`.

### Katrina (event service; `katrinaUrl`, found via discovery `type=katrina`; `src/services/katrina-api.mjs`)
- `GET {base}/api/v1/tenants` → `{ tenants: [{id, name, is_default?}] }` (`default` is the fallback when absent).
- `GET {base}/api/v1/events?tenant=&start_date=YYYY-MM-DD&end_date=&category=&venue=&q=&page=&limit=` → `{ total, items: [EventItem] }`. `EventItem` fields used: `id`, `title`, `description_clean`, `venue`, `venue_address`, `time_and_venue`, `category`, `start`, `end`.
- `GET {base}/api/v1/events/{id}?tenant=` → one `EventItem`.
- `GET {base}/api/v1/categories?tenant=` and `GET {base}/api/v1/venues?tenant=` → `{ categories: [...] }`, `{ venues: [{id, name, address?}] }`.
- Omit `tenant` or send `default` for the default tenant. `category`/`venue` value `kaikki` means "all" and is not sent.

### Valopankki (media library; `valopankkiUrl`, default `https://kehitys.riihimaenseurakunta.fi/valopankki`; `src/services/valopankki-api.mjs`)
Base `{valopankkiUrl}/api/canva/v1` (the app strips a trailing `/api/canva/v1` from the configured URL and re-adds it).

- `GET /brand-kit` → brand kit object (404/401 → null, app continues).
- `GET /collections?type=` → `{ collections: [...] }`.
- `GET /assets?search=&kind=&format=&collectionId=&brandKitOnly=&page=&limit=` (limit max 50) → asset list.
- `GET {assetUrl}` (absolute URL) or `POST /assets/{id}/use` → gives a download URL for `insertValopankkiAssetIntoDesign`.
- Auth: `buildHeaders(parishSlug)`; the app sends the Tunnus bearer and a parish slug header (see the function for the exact header name).

## 3. Export side (Canva → service, Content Publisher and export intents)

The app exports pages as PNG via `@canva/design` `requestExport`, then sends URLs to the target. The service fetches the URLs itself (the app does not upload bytes, except for SiPSi PDFs, which the app downloads and re-uploads).

### Pi Gateway (`gatewayUrl`; target `piprogram` and `pigraphics-stream`; `src/services/gateway-api.mjs`, `docs/launch.md`)
- `POST /api/v1/canva/push` body `{ title, pages:[{pageNumber, url, name}], useAt?, target?, orientation?, designId?, itemId?, tags?, creator? }` → 202 with a task id.
- `GET /api/v1/canva/tasks/{taskId}` → poll until `ready` (shows fetching, unpacking, thumbnails).
- `POST /api/v1/canva/setup`, `POST /api/v1/canva/control` (`next`, `prev`, `gotoPage`, `ftb`, `picMute`), `GET /api/v1/canva/status`, `GET /api/v1/canva/session`, `GET /api/v1/canva/animations`, `GET /api/v1/canva/library` (fallback `/api/v1/pipgm/items`).
- Auth: `Authorization: Bearer <Canva user token>` inside Canva (gateway verifies against Canva JWKS). Outside Canva: the Settings key.
- `useAt` format: `YYYY-MM-DD`, `YYYY-MM-DDTHH`, a range `A/B`, or a list.

### Sissi signage (`signageUrl`, target `signage` and `signage-view`; `src/services/signage-api.mjs`)
Base `{signageUrl}/api/v1`.

- `GET /screens?kind=` and `GET /views`, the writable ones (`SCREEN_NOT_FOUND` → app refreshes the list).
- `GET /screens/{id}` (playlist entries), `PUT /screens/{id}/entries` (reorder), `PATCH /screens/{id}/entries/{entryId}` (enable/disable).
- `POST /push` `{ screenId, mode: "append"|..., enabled, title, pages:[{pageNumber, url, kind?, seconds?}], overwriteEntryId?, canvaDesignId? }` → push id. Polled with `GET /push/{pushId}` (`waitForSignagePush`).
- Auth: `pushKey` (header per `signage-api.mjs`) or Tunnus bearer via `getToken`.

### Valopankki export (target `valopankki-library`; `valopankki-api.mjs`)
- `POST /api/canva/v1/assets` body `{ title, fileUrl, mediaType: "image", canvaDesignId, collectionId, isPrivate, usageChannels[], designerName, usesPhotos, photographerName, usedAssetIds[], tags[], creatorEmail, createdAt }` → creates the asset. `fileUrl` is the Canva export URL, so the service must fetch it.
- `POST /api/canva/v1/assets/check-usage` `{ assetIds, intendedUsage, canvaDesignId }` → allowed or not, before inserting.
- `POST /api/canva/v1/audit/export` `{ canvaDesignId, channel: "canva", assetIds }` (fallback: one `POST /assets/{id}/use` per asset on 404).

### SiPSi leaflets (target `print`; `src/services/sipsi-api.mjs`)
Base `{sipsiUrl}/api/v1/leaflets` (accepts `…/api/v1` or `…/api/v1/leaflets` too).

- `GET /leaflets?includeInactive=&q=&tag=` and `GET /leaflets/tags` → list and tags.
- Metadata: `POST /leaflets` (new) or `PATCH /leaflets/{id}` with `{ title (≤200), description (≤2000), sides, enableOn?, disableOn?, tags[], designId? }`.
- PDF: the app downloads the Canva PDF export, then `PUT /leaflets/{id}/pdf` as multipart `file` (`leaflet.pdf`, `application/pdf`).
- Activate: `PATCH /leaflets/{id}` `{ isActive }`.
- Mock responses show `id`, `title`, `hasPdf`, `pageCount`, `sides` (`two-sided-long-edge`…), `enableOn`, `disableOn`, `isActive`, `tags`, `designId`, `thumbnailUrl`, `pdfUrl`, `creator`, `createdAt`, `updatedAt`.

## 4. Auth and OIDC

- Sign-in: Tunnus through Canva's OAuth (`src/services/auth.mjs`), scope groups plus `offline_access`, `prompt=consent` (Tunnus only issues a refresh token then).
- Services that accept Canva requests should accept the Tunnus access token as a Bearer token (valopankki, sissi, sipsi, anno if protected). Anno and Katrina are public GETs today.

## 5. Gaps and open questions

1. Discovery is empty on kehitys (not verified): check the `/identity` path and whether any producer has registered (`PUT /api/v1/discovery/services/:id`).
2. The `type` and `capability` vocabulary above is what the app queries. Producers must use it exactly. It is not documented in Tunnus `openapi.yaml`, which has the admin CRUD only.
3. Canva fetches the export URLs for signage, valopankki and gateway pushes from the service side. Those URLs are short-lived. Services should download at once.
4. Valopankki parish slug header and brand-kit auth: check `buildHeaders` before the valopankki thread.
5. The app bundles one Pi Gateway key outside Canva (Settings fallback); no key should be baked in.
