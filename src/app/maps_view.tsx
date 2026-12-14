import { useEffect, useMemo, useState } from "react";
import { useIntl } from "react-intl";
import { Badge, Box, Button, Column, Columns, FormField, Rows, Select, Text, Title } from "@canva/app-ui-kit";
import { listMapSources } from "../services/pi-discovery.mjs";
import type { MapSourceInstance } from "../services/pi-discovery.d.mts";
import { importSvgIntoDesign } from "../services/canva-sdk.mjs";
import { DEFAULT_MAP_ZOOM, dateOptionsInWindow, fetchMapSvg, fetchMapViews, fetchMyMapTenants, svgToDataUrl } from "../services/maps-api.mjs";
import type { MapView, MapViewList } from "../services/maps-api.d.mts";

type Props = {
  notify: (msg: string, tone?: "info" | "positive" | "warn" | "critical") => void;
};

/** One parish (tenant) of one map-capable events service. */
type ParishTarget = {
  key: string;
  source: MapSourceInstance;
  tenant: { id: string; name: string };
};

const baseUrlOf = (source: MapSourceInstance) => source.endpoint_url || source.url;

function formatDateOption(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("fi-FI", {
    timeZone: "Europe/Helsinki",
    weekday: "short",
    day: "numeric",
    month: "numeric",
  });
}

export function MapsView({ notify }: Props) {
  const intl = useIntl();
  const [dateWindow, setDateWindow] = useState<{ min: string; max: string } | null>(null);
  const dateOptions = useMemo(() => dateOptionsInWindow(dateWindow), [dateWindow]);
  const [targets, setTargets] = useState<ParishTarget[]>([]);
  const [loadingSources, setLoadingSources] = useState<boolean>(true);
  const [targetKey, setTargetKey] = useState<string>("");
  const [date, setDate] = useState<string>("");
  const [views, setViews] = useState<MapView[]>([]);
  const effectiveDate = date || dateOptions[0] || "";
  const [loadingViews, setLoadingViews] = useState<boolean>(false);
  const [insertingSlug, setInsertingSlug] = useState<string | null>(null);

  const target = useMemo(() => targets.find((t) => t.key === targetKey) ?? null, [targets, targetKey]);

  // Map sources come from Tunnus discovery (capability `maps`), then their parishes.
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const sources = await listMapSources();
        // Only the parishes this user's token may read: the server filters, and a failure shows none.
        const perSource = await Promise.all(
          sources.map(async (source) => ({
            source,
            tenants: await fetchMyMapTenants({ baseUrl: baseUrlOf(source) }).catch(() => []),
          })),
        );
        if (!active) return;
        const list: ParishTarget[] = [];
        for (const { source, tenants } of perSource) {
          for (const tenant of tenants) {
            list.push({ key: `${source.id}::${tenant.id}`, source, tenant });
          }
        }
        setTargets(list);
        const preferred = list[0];
        setTargetKey(preferred ? preferred.key : "");
      } finally {
        if (active) setLoadingSources(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Saved map views of the selected parish, with their event counts for the selected date.
  useEffect(() => {
    if (!target) {
      setViews([]);
      return;
    }
    let active = true;
    setLoadingViews(true);
    void (async () => {
      try {
        const result: MapViewList = await fetchMapViews({
          baseUrl: baseUrlOf(target.source),
          tenantId: target.tenant.id,
          date: effectiveDate,
        });
        if (active) {
          setViews(result.views);
          setDateWindow(result.dateWindow);
        }
      } catch (err) {
        if (active) {
          setViews([]);
          notify(err instanceof Error ? err.message : String(err), "critical");
        }
      } finally {
        if (active) setLoadingViews(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [target, effectiveDate, notify]);

  const insertView = async (view: MapView) => {
    if (!target) return;
    setInsertingSlug(view.slug);
    try {
      const svg = await fetchMapSvg({
        baseUrl: baseUrlOf(target.source),
        tenantId: target.tenant.id,
        slug: view.slug,
        date: effectiveDate,
        zoom: DEFAULT_MAP_ZOOM,
      });
      await importSvgIntoDesign({ dataUrl: svgToDataUrl(svg), title: view.title });
      notify(
        intl.formatMessage({ defaultMessage: "Added map: {title}", description: "Map view added notice" }, { title: view.title }),
        "positive",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify(intl.formatMessage({ defaultMessage: "Failed to add: {msg}", description: "Map add failed" }, { msg }), "critical");
    } finally {
      setInsertingSlug(null);
    }
  };

  const multipleSources = new Set(targets.map((t) => t.source.id)).size > 1;
  const parishOptions = targets.map((t) => ({
    value: t.key,
    label: multipleSources
      ? intl.formatMessage(
          { defaultMessage: "{source}: {parish}", description: "Map parish option with its events service" },
          { source: t.source.name, parish: t.tenant.name },
        )
      : t.tenant.name,
  }));

  return (
    <Rows spacing="2u">
      <Box padding="1.5u" background="neutralSubtle">
        <Rows spacing="1u">
          <Title size="small">
            {intl.formatMessage({ defaultMessage: "Map views", description: "Map views section title" })}
          </Title>
          <FormField
            label={intl.formatMessage({ defaultMessage: "Parish", description: "Map parish selector label" })}
            value={targetKey}
            control={(props) => (
              <Select
                {...props}
                stretch
                onChange={(v) => setTargetKey(String(v))}
                options={parishOptions}
              />
            )}
          />
          <FormField
            label={intl.formatMessage({ defaultMessage: "Date", description: "Map date selector label" })}
            value={effectiveDate}
            control={(props) => (
              <Select
                {...props}
                stretch
                onChange={(v) => setDate(String(v))}
                options={dateOptions.map((d) => ({ value: d, label: formatDateOption(d) }))}
              />
            )}
          />
        </Rows>
      </Box>

      {loadingSources && (
        <Text size="small" tone="secondary">
          {intl.formatMessage({ defaultMessage: "Loading map sources…", description: "Loading map sources" })}
        </Text>
      )}
      {!loadingSources && targets.length === 0 && (
        <Text size="small" tone="secondary">
          {intl.formatMessage({
            defaultMessage: "No map sources found in discovery.",
            description: "No map sources discovered",
          })}
        </Text>
      )}
      {loadingViews && (
        <Text size="small" tone="secondary">
          {intl.formatMessage({ defaultMessage: "Loading map views…", description: "Loading map views" })}
        </Text>
      )}
      {!loadingViews && target && views.length === 0 && (
        <Text size="small" tone="secondary">
          {intl.formatMessage({ defaultMessage: "No map views for this parish.", description: "No map views" })}
        </Text>
      )}

      <Rows spacing="1u">
        {views.map((view) => (
          <Box key={view.slug} padding="1u" background="surface" borderRadius="standard">
            <Columns spacing="1u" alignY="center">
              <Column>
                <Rows spacing="0.5u">
                  <Text size="small">
                    <strong>{view.title}</strong>
                  </Text>
                  {view.event_count !== undefined && (
                    <div>
                      <Badge
                        tone="info"
                        text={intl.formatMessage(
                          {
                            defaultMessage: "{count, plural, one {# event} other {# events}}",
                            description: "Event count on a map view",
                          },
                          { count: view.event_count },
                        )}
                      />
                    </div>
                  )}
                </Rows>
              </Column>
              <Column width="content">
                <Button
                  variant="secondary"
                  size="small"
                  disabled={Boolean(insertingSlug)}
                  onClick={() => void insertView(view)}
                >
                  {intl.formatMessage({ defaultMessage: "Insert map", description: "Insert map view button" })}
                </Button>
              </Column>
            </Columns>
          </Box>
        ))}
      </Rows>
    </Rows>
  );
}
