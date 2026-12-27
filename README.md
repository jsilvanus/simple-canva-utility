# Sicut (`simple-canva-utility`)

**Sicut (`simple-canva-utility`)** is the official Canva App (`@canva/*` SDK plugin) for Riihimäen seurakunta (`riksunsrk`) and the Pi Production Ecosystem. It runs inside Canva across three SDK intents—**Design Editor**, **Content Publisher**, and **Data Connector**—integrating Canva with **Tunnus** (OIDC + Service Discovery), **Anno** (Kirkkovuosi / church year), **Katrina Tunneli** (events), **Valopankki** (brand kit & media library), **Pi Gateway / Pi Program / ATEM**, **Sissi** (info screens & web views), and **SiPSi** (print leaflets).

Current package & bundle version: `0.40.0` (`package.json`, `src/build-version.mjs`).

---

## Canva Intents & Features

`src/canva-entry.mjs` injects `@canva/app-ui-kit` LTR styles and registers three Canva SDK intents:

### 1. Design Editor (`@canva/intents/design` → `src/app/app.tsx`)

Interactive side panel with four collection tabs (`SegmentedControl`):

* **Word (`kirkkovuosi`, `src/app/church_year_view.tsx`)**:
  * Fetches Finnish Lutheran church year and lectionary texts from **Anno API** (`Official` or `Local` text source, `Prev Sunday` / `Selected Day` / `Next Sunday` selector, `Mass` & `Daily` prayer tabs).
  * Inserts liturgical color swatches, altar candle info, and scripture/prayer texts as editable text or data-bound **Automatic fill** elements, plus full-page autofill.
* **Events (`events`, `src/app/events_view.tsx`)**:
  * Discovers **Katrina Tunneli** sources and multi-parish tenants (`GET /api/v1/discovery?type=katrina`, `GET /api/v1/tenants`).
  * Filters by date range, category, venue, and search query; inserts single events or event lists using `Multiline card`, `Compact line`, or `Custom template` presets (with automatic-fill update support).
* **Library (`valopankki`, `src/app/valopankki_view.tsx`)**:
  * Discovers **Valopankki** instances (`GET /api/v1/discovery?type=valopankki`).
  * **Brand**: Displays Valopankki brand colors/logos and Canva Brand Kit palettes for swatch and logo insertion.
  * **Assets**: Searches assets, inserts into designs (recording tracked asset IDs per design in `localStorage`), and selects overwrite or collection targets.
  * **Report**: Inspects canvas elements, runs GDPR/consent usage checks (`POST /api/canva/v1/assets/check-usage`), and reports export attribution (`POST /api/canva/v1/audit/export`).
* **Active (`piprogram`, `src/app/piprogram_library_view.tsx`)**:
  * Unified browser for discovered active systems: **Pi Program**, **Sissi** (`Info screens` & `Web views`), and **SiPSi** (`Print`).
  * Supports search, type/tag/date filtering, importing Canva designs or original assets into the current design, setting overwrite or date/playlist publish targets, drag-and-drop Sissi playlist reordering, Sissi/SiPSi active toggles, and ATEM graphics on-air/off-air controls.

Header controls:
* **Settings (`src/app/settings_form.tsx`)**: Discovery-first configuration for `Tunnus (OIDC) URL` and `Service Discovery URL`. Clicking **Discover** queries `/api/v1/discovery` and stores resolved service URLs in browser `localStorage` (`canva-pieco-app.settings`).
* **Connection Indicator & Sign-in (`src/app/connection_indicator.tsx`)**: Shows connected service counts, `BUILD_VERSION`, and **Tunnus** OAuth sign-in/sign-out (`canva:write` and `canva:operate` rights via `GET /api/v1/canva/session`).

> [!NOTE]
> Legacy step-by-step slide/graphics views (`src/app/slides_view.tsx`, `src/app/graphics_view.tsx`) remain in `src/app/` (with `Thumbnails` shared) but are not mounted in `src/app/app.tsx`.

---

### 2. Content Publisher (`@canva/intents/content` → `src/intents/content_publisher/`)

Registered in Canva's **Share / Publish** flow. Queries **Tunnus Discovery** (`GET /api/v1/discovery?capability=export_target` and `type=valopankki`) for dynamic targets and falls back to static defaults in `src/intents/publish-targets.mjs` when discovery is offline:

* **Keskuskirkko (piProgram)** (`piprogram`): Exports PNG slides to Pi Gateway (`POST /api/v1/canva/push`) with service date/range (`useAt`) or permanent asset confirmation, tags, overwrite support, and optional **Go live** action list (`POST /api/v1/canva/action-lists` opening `picontrol`).
* **Keskuskirkko (ATEM)** (`pigraphics-stream`): Exports transparent PNG overlays (`POST /api/v1/graphics/canva/push`) with ATEM DVE animation selection (`GET /api/v1/canva/animations` with fallback).
* **Infonäytöt (Sissi)** (`signage`) & **Verkkosivut (Sissi)** (`signage-view`): Exports PNG/MP4 to Sissi screens or web views (`POST /api/v1/push`) with per-page duration, optional schedule (`enableOn`/`disableOn`), optional enable-now toggle, and web view metadata (`alt`, `title`, `text`, `link`).
* **Print service (SiPSi)** (discovered `category: "print"`, e.g. `sipsi-leaflets`): Exports `pdf_standard` brochures (`POST`/`PATCH /api/v1/leaflets`, `PUT /api/v1/leaflets/:id/pdf`) with one-sided/two-sided/folded options, schedule, and tags.
* **Valopankki (Media Library)** (`valopankki-library`): Exports PNG/MP4 directly to a Valopankki collection (`POST /api/canva/v1/assets`) with privacy, designer/photographer, usage channels, and tracked-asset attribution.
* **Saarnavideo [later]** (`saarnavideo`): Tentative target; disabled unless discovered or enabled via options.

---

### 3. Data Connector (`@canva/intents/data` → `src/intents/data_connector/`)

Connects **Anno API** church year data into Canva's Data Connector (`day_details`, `upcoming_sundays`, `daily_hours`, and `year_calendar` presets) for data-bound design fields and autofill.

---

## Tech Stack & Build Architecture

* **Runtime & Tooling**: Node `>=22`, `pnpm@11.23.0`, React 19, TypeScript ~5.9, Vite 6.
* **UI & Localization**: `@canva/app-ui-kit` (`AppUiProvider`, no custom stylesheet bundle required in app components), `@canva/app-i18n-kit` (`AppI18nProvider` for pseudolocales), `react-intl` with `babel-plugin-formatjs` content-hash IDs, and locale files in `src/locales/` (`fi` default, `en`, `sv`).
* **Lint & Typecheck**: `@canva/app-eslint-plugin` (`apps` config, ESLint 9) + `tsc -p .`.
* **Code layout**: TSX UI components in `src/app/` and `src/intents/`; gateway, discovery, auth, and domain API clients in plain `.mjs` with `.d.mts` type declarations in `src/services/` and `src/intents/`.

### Build Outputs

1. **Canva Single-File Upload (`pnpm run build:js`)**:
   * Runs `scripts/build-js.mjs`, which **auto-increments semver `BUILD_VERSION`** in both `src/build-version.mjs` and `package.json` (`patch` by default, or `--minor` / `--major` / `BUMP=minor|major`), clears `VITE_GATEWAY_API_KEY` and `VITE_SIGNAGE_PUSH_KEY`, defaults `VITE_TUNNUS_SIGN_IN=1`, and builds a single classic-script IIFE bundle (`dist-js/simple-canva-utility.js`) via `vite.js-only.config.mjs`.
2. **Standard Static Web Build (`pnpm run build`)**:
   * Runs `vite build` (`vite.config.mjs`) producing static files in `dist/`.

---

## Configuration & Environment Variables

Build-time defaults come from `VITE_*` environment variables (`src/config.mjs`, `.env.example`). Runtime overrides from **Settings** are stored in browser `localStorage` (`canva-pieco-app.settings`) and take precedence over build defaults.

| Variable | Description | `CONFIG` Default | `.env.example` |
| :--- | :--- | :--- | :--- |
| `VITE_APP_NAME` | Plugin display title | `"Church Slide Bridge"` | `"Keskuskirkko Slide Bridge"` |
| `VITE_GATEWAY_URL` | Pi Gateway base HTTPS URL | `"https://kehitys.riihimaenseurakunta.fi/canva"` | `"https://kehitys.riihimaenseurakunta.fi/canva"` |
| `VITE_GATEWAY_API_KEY` | Fallback API key outside Canva (never bake into published bundles; cleared by `build:js`) | `""` | `""` |
| `VITE_PICONTROL_URL` | Optional `picontrol` URL fallback when gateway omits run link | `""` | — |
| `VITE_SIGNAGE_URL` | Optional Sissi base HTTPS URL (enables static Sissi targets offline) | `""` | `""` |
| `VITE_SIGNAGE_PUSH_KEY` | Optional Sissi push key outside Canva (cleared by `build:js`) | `""` | `""` |
| `VITE_TUNNUS_URL` | Tunnus OIDC base HTTPS URL | `"https://kehitys.riihimaenseurakunta.fi/identity"` | `""` |
| `VITE_PI_DISCOVERY_URL` | Tunnus Service Discovery URL (falls back to `tunnusUrl`) | `tunnusUrl` | `""` |
| `VITE_TUNNUS_SIGN_IN` | Enable Tunnus OAuth in Canva (`0`/`false`/`off`/`no` disables) | `true` (on by default) | `"1"` |
| `VITE_AUTH_PROVIDER` | Canva Developer Portal OAuth provider identifier | `"tunnus"` | `"tunnus"` |
| `VITE_SIGN_IN_LABEL` | Label for the church account sign-in button | `"Tunnus"` | `"Tunnus"` |
| `VITE_ANNO_URL` | Anno church year API base HTTPS URL | `"https://kehitys.riihimaenseurakunta.fi/vuosi"` | `"https://kehitys.riihimaenseurakunta.fi/vuosi"` |
| `VITE_LOCAL_ANNO_URL` | Optional local parish texts Anno API URL | `""` | — |
| `VITE_VALOPANKKI_URL` | Optional Valopankki media library base HTTPS URL | `""` | `""` |
| `VITE_KATRINA_URL` | Katrina Tunneli events API base HTTPS URL | `"https://events.riihimaenseurakunta.fi"` | — |

---

## Development, Testing & CI

### Local Dev Server

```bash
pnpm install
pnpm run dev
```

Runs Vite at `http://localhost:3100` (`src/dev.tsx`). Outside Canva, the app automatically uses simulated Canva exports/data and `src/dev.tsx` provides a mock multi-service harness with query parameters:
* `?view=design|settings|preview`
* `?tab=kirkkovuosi|events|valopankki|piprogram|settings`
* `?target=<targetId>` (e.g. `piprogram`, `pigraphics-stream`, `signage`, `signage-view`, `valopankki-library`)
* `?mock=connected|disconnected|none` (default `connected`)
* `?lang=fi|en|sv`
* `?user=<name>` (simulates signed-in Tunnus user with rights)

### Verification Scripts

```bash
pnpm run typecheck   # tsc -p .
pnpm run lint        # eslint src
pnpm run check       # tsc -p . && eslint src && vite build
pnpm test            # node --test test/*.test.mjs
```

### CI Workflow (`.github/workflows/ci.yml`)

Runs on every `push` and `pull_request` on `ubuntu-latest` with Node 24 and `pnpm`:
1. `pnpm install --frozen-lockfile`
2. `pnpm run check`
3. `pnpm test`

---

## Security & Authentication Model

1. **Strict HTTPS**: Configured service URLs must use `https://` (`http://` is accepted only for `localhost` / `127.0.0.1` in development).
2. **Bearer Token Precedence**: Requests send the **Tunnus OAuth access token** (`@canva/user` `auth.initOauth`) when signed in, falling back to the **Canva user token** (`auth.getCanvaUserToken()`), and finally to an operator-entered key in Settings outside Canva. No client secret or API key is bundled into `dist-js/simple-canva-utility.js`.
3. **CORS & Canva Developer Portal**: Services accessed from the Canva sandbox must allow Canva app origins. In the Canva Developer Portal, configure Design Editor, Content Publisher, Data Connector, OAuth (`tunnus`), and allowed external/connect origins (`kehitys.riihimaenseurakunta.fi`, `events.riihimaenseurakunta.fi`, etc.). See `docs/launch.md` and `openapi/openapi.yaml` for additional portal and gateway details.
