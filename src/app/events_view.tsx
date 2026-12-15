import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useIntl } from "react-intl";
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Column,
  Columns,
  FormField,
  Rows,
  SegmentedControl,
  Select,
  Switch,
  Text,
  TextInput,
  Title,
} from "@canva/app-ui-kit";
import {
  fetchCategories,
  fetchEvents,
  fetchMyTenants,
  fetchSourceCollections,
  fetchVenues,
} from "../services/katrina-api.mjs";
import type { EventItem, KatrinaTenant, SourceCollection } from "../services/katrina-api.mjs";
import { eventSourceLabel } from "../services/event-source-label.mjs";

import { listKatrinaSources } from "../services/pi-discovery.mjs";
import type { KatrinaSourceInstance } from "../services/pi-discovery.d.mts";
import { insertOrUpdateEventElements } from "../services/canva-sdk.mjs";
import { DateFilterButton } from "./date_filter_button";
import { EMPTY_DATE_FILTER, isDateFilterActive, matchesDateFilter } from "./date_filter_utils.mjs";
import type { DateTimeFilter } from "./date_filter_utils.d.mts";
import { TypeFilterButton } from "./type_filter_button";
import {
  DEFAULT_EVENT_FORMAT_SETTINGS,
  buildEventListBlocks,
  buildSingleEventBlocks,
  formatEventListText,
  formatSingleEventText,
} from "./event_formatters.mjs";
import type { EventFormatPreset, EventFormatSettings, EventInsertMode } from "./event_formatters.d.mts";

type Props = {
  notify: (msg: string, tone?: "info" | "positive" | "warn" | "critical") => void;
};

type SourceWithTenants = {
  source: KatrinaSourceInstance;
  tenants: KatrinaTenant[];
};

const FORMAT_STORAGE_KEY = "canva_pieco_event_format_v1";

function loadSavedFormatSettings(): EventFormatSettings {
  try {
    const raw = globalThis.localStorage?.getItem(FORMAT_STORAGE_KEY);
    if (!raw) return DEFAULT_EVENT_FORMAT_SETTINGS;
    return { ...DEFAULT_EVENT_FORMAT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_EVENT_FORMAT_SETTINGS;
  }
}

const tenantKey = (sourceId: string, tenantId: string) => `${sourceId}::${tenantId}`;

export function EventsView({ notify }: Props) {
  const intl = useIntl();
  const [sourcesData, setSourcesData] = useState<SourceWithTenants[]>([]);
  // Live event collections per parish, keyed by tenantKey. "" in `collection` means each parish's default.
  const [collectionsByTarget, setCollectionsByTarget] = useState<Record<string, SourceCollection[]>>({});
  const [collection, setCollection] = useState<string>("");
  const [enabledTenants, setEnabledTenants] = useState<Record<string, boolean>>({});
  const [parishPopoverOpen, setParishPopoverOpen] = useState(false);
  const parishPopoverRef = useRef<HTMLDivElement | null>(null);

  const [autoUpdate, setAutoUpdate] = useState<boolean>(false);
  const [formatSettings, setFormatSettings] = useState<EventFormatSettings>(() => loadSavedFormatSettings());
  const [formatModalOpen, setFormatModalOpen] = useState<boolean>(false);
  const [pendingListTarget, setPendingListTarget] = useState<{ items: EventItem[]; groupLabel?: string } | null>(null);
  const [pendingInsertEvent, setPendingInsertEvent] = useState<EventItem | null>(null);
  const [draftFormat, setDraftFormat] = useState<EventFormatSettings>(() => loadSavedFormatSettings());
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFiredRef = useRef(false);

  const [events, setEvents] = useState<EventItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [dateFilter, setDateFilter] = useState<"upcoming" | "week" | "month" | "all">("upcoming");
  const [customDateFilter, setCustomDateFilter] = useState<DateTimeFilter>(EMPTY_DATE_FILTER);
  const [category, setCategory] = useState<string>("all");
  const [venue, setVenue] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [debouncedSearch, setDebouncedSearch] = useState<string>("");

  const [sortBy, setSortBy] = useState<"date" | "category" | "venue" | "name">("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [viewMode, setViewMode] = useState<"cards" | "compact">("cards");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      globalThis.localStorage?.setItem(FORMAT_STORAGE_KEY, JSON.stringify(formatSettings));
    } catch {
      // ignore storage errors
    }
  }, [formatSettings]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Close parish popover on outside click
  useEffect(() => {
    if (!parishPopoverOpen) return;
    const handlePointerDown = (ev: MouseEvent) => {
      if (parishPopoverRef.current && !parishPopoverRef.current.contains(ev.target as Node)) {
        setParishPopoverOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [parishPopoverOpen]);

  // Discover Katrina sources and their tenants (parishes)
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const sources = await listKatrinaSources();
        const withTenants = await Promise.all(
          sources.map(async (source) => {
            // Only the parishes this user's token may read; a failed lookup shows none.
            const tenants = await fetchMyTenants(source.endpoint_url || source.url).catch(() => [] as KatrinaTenant[]);
            return { source, tenants };
          }),
        );
        if (!active) return;
        setSourcesData(withTenants);

        const initialEnabled: Record<string, boolean> = {};
        for (const entry of withTenants) {
          const hasDefault = entry.tenants.some((t) => t.is_default);
          entry.tenants.forEach((t, idx) => {
            const isOn = hasDefault ? Boolean(t.is_default) : idx === 0;
            initialEnabled[tenantKey(entry.source.id, t.id)] = isOn;
          });
        }
        setEnabledTenants(initialEnabled);

        // Live collections only; a parish whose list fails offers none.
        const collectionEntries = await Promise.all(
          withTenants.flatMap((entry) =>
            entry.tenants.map(async (t) => {
              const list = await fetchSourceCollections({
                baseUrl: entry.source.endpoint_url || entry.source.url,
                tenantId: t.id,
              }).catch(() => [] as SourceCollection[]);
              return [tenantKey(entry.source.id, t.id), list.filter((c) => c.enabled && c.live)] as const;
            }),
          ),
        );
        if (!active) return;
        setCollectionsByTarget(Object.fromEntries(collectionEntries));
      } catch {
        // Sources that fail to list show no parishes
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const activeTargets = useMemo(() => {
    const list: { source: KatrinaSourceInstance; tenant: KatrinaTenant }[] = [];
    for (const entry of sourcesData) {
      for (const tenant of entry.tenants) {
        if (enabledTenants[tenantKey(entry.source.id, tenant.id)]) {
          list.push({ source: entry.source, tenant });
        }
      }
    }
    return list;
  }, [sourcesData, enabledTenants]);

  const totalTenantCount = useMemo(
    () => sourcesData.reduce((sum, entry) => sum + entry.tenants.length, 0),
    [sourcesData],
  );

  const collectionOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const { source, tenant } of activeTargets) {
      for (const c of collectionsByTarget[tenantKey(source.id, tenant.id)] ?? []) {
        if (!seen.has(c.id)) seen.set(c.id, c.label);
      }
    }
    return Array.from(seen, ([value, label]) => ({ value, label }));
  }, [activeTargets, collectionsByTarget]);

  /** Which collection to query for one parish: the chosen one (skipped if that parish lacks it), or its default. */
  const collectionScope = (sourceId: string, tenantId: string): { skip: boolean; source?: string } => {
    if (!collection) return { skip: false, source: undefined };
    const has = (collectionsByTarget[tenantKey(sourceId, tenantId)] ?? []).some((c) => c.id === collection);
    return has ? { skip: false, source: collection } : { skip: true };
  };

  const [categoriesList, setCategoriesList] = useState<string[]>([]);
  const [mainGroupsList, setMainGroupsList] = useState<{ id: string; name: string }[]>([]);
  const [venuesList, setVenuesList] = useState<{ id: string; name: string }[]>([]);

  // Load merged categories, main groups, and venues for all active (source, tenant) pairs
  useEffect(() => {
    if (activeTargets.length === 0) {
      setCategoriesList([]);
      setMainGroupsList([]);
      setVenuesList([]);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const results = await Promise.all(
          activeTargets.map(async ({ source, tenant }) => {
            const scope = collectionScope(source.id, tenant.id);
            if (scope.skip) return null;
            const baseUrl = source.endpoint_url || source.url;
            const [catRes, venRes] = await Promise.all([
              fetchCategories({ baseUrl, tenantId: tenant.id, source: scope.source }),
              fetchVenues({ baseUrl, tenantId: tenant.id, source: scope.source }),
            ]);
            return { catRes, venRes };
          }),
        );
        if (!active) return;
        const cats = new Set<string>();
        const groupsMap = new Map<string, { id: string; name: string }>();
        const venuesMap = new Map<string, { id: string; name: string }>();
        for (const r of results) {
          if (!r) continue;
          const { catRes, venRes } = r;
          for (const c of catRes.categories || []) {
            if (c) cats.add(c);
          }
          for (const g of catRes.main_groups || []) {
            if (g?.name && !groupsMap.has(g.name)) groupsMap.set(g.name, g);
          }
          for (const v of venRes.venues || []) {
            if (v?.name && !venuesMap.has(v.name)) venuesMap.set(v.name, { id: v.id, name: v.name });
          }
        }
        setCategoriesList(Array.from(cats).sort((a, b) => a.localeCompare(b)));
        setMainGroupsList(Array.from(groupsMap.values()));
        setVenuesList(Array.from(venuesMap.values()).sort((a, b) => a.name.localeCompare(b.name)));
      } catch {
        // Ignored
      }
    })();
    return () => {
      active = false;
    };
  }, [activeTargets, collection, collectionsByTarget]);

  // Compute date limits based on filter
  const getDateRange = useCallback(() => {
    if (isDateFilterActive(customDateFilter)) {
      return {
        startDate: customDateFilter.start ? customDateFilter.start.slice(0, 10) : undefined,
        endDate: customDateFilter.end ? customDateFilter.end.slice(0, 10) : undefined,
      };
    }
    const now = new Date();
    const toIsoDate = (d: Date) => d.toISOString().slice(0, 10);
    const startIso = toIsoDate(now);

    if (dateFilter === "week") {
      const end = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      return { startDate: startIso, endDate: toIsoDate(end) };
    }
    if (dateFilter === "month") {
      const end = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      return { startDate: startIso, endDate: toIsoDate(end) };
    }
    if (dateFilter === "upcoming") {
      return { startDate: startIso };
    }
    return {};
  }, [dateFilter, customDateFilter]);

  // Load events across all active (source, tenant) pairs
  const loadEvents = useCallback(async () => {
    if (sourcesData.length === 0) return;
    if (activeTargets.length === 0) {
      setEvents([]);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { startDate, endDate } = getDateRange();
      // One failing source must not hide the others: collect per-target results and errors.
      const settled = await Promise.allSettled(
        activeTargets.map(async ({ source, tenant }) => {
          const scope = collectionScope(source.id, tenant.id);
          if (scope.skip) return [];
          const baseUrl = source.endpoint_url || source.url;
          const res = await fetchEvents({
            baseUrl,
            tenantId: tenant.id,
            source: scope.source,
            startDate,
            endDate,
            category: category !== "all" ? category : undefined,
            venue: venue !== "all" ? venue : undefined,
            q: debouncedSearch.trim() || undefined,
            limit: 50,
          });
          return (res.items || []).map((ev) => ({
            ...ev,
            _sourceId: source.id,
            _sourceName: source.name,
            _tenantId: tenant.id,
            _tenantName: tenant.name,
          }));
        }),
      );
      const merged = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
      const failures = settled.flatMap((r, i) =>
        r.status === "rejected" ? [`${activeTargets[i].source.name}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`] : [],
      );
      if (failures.length > 0) {
        const msg = failures.join("; ");
        setError(msg);
        notify(msg, "critical");
      }
      setEvents(
        isDateFilterActive(customDateFilter)
          ? merged.filter((ev) => matchesDateFilter(ev.start_time ? [ev.start_time] : [], customDateFilter))
          : merged,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      notify(msg, "critical");
    } finally {
      setLoading(false);
    }
  }, [sourcesData.length, activeTargets, getDateRange, customDateFilter, category, venue, debouncedSearch, notify, collection, collectionsByTarget]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  const sortedEvents = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...events].sort((a, b) => {
      if (sortBy === "category") {
        const cmp = (a.category || "").localeCompare(b.category || "");
        return cmp !== 0 ? cmp * dir : (a.start_time || "").localeCompare(b.start_time || "") * dir;
      }
      if (sortBy === "venue") {
        const cmp = (a.venue || "").localeCompare(b.venue || "");
        return cmp !== 0 ? cmp * dir : (a.start_time || "").localeCompare(b.start_time || "") * dir;
      }
      if (sortBy === "name") {
        return (a.title || "").localeCompare(b.title || "") * dir;
      }
      return (a.start_time || "").localeCompare(b.start_time || "") * dir;
    });
  }, [events, sortBy, sortDir]);

  const sortedAndGrouped = useMemo(() => {
    const groupsMap = new Map<string, { label: string; items: EventItem[] }>();
    for (const ev of sortedEvents) {
      let key = "";
      let label = "";
      if (sortBy === "category") {
        key = ev.category || "Yleinen";
        label = key;
      } else if (sortBy === "venue") {
        key = ev.venue || "Muu paikka";
        label = key;
      } else if (sortBy === "name") {
        const ch = (ev.title || "").trim().charAt(0).toUpperCase();
        key = ch && /[A-ZÅÄÖ0-9]/i.test(ch) ? ch : "#";
        label = key;
      } else {
        key = ev.start_time ? ev.start_time.slice(0, 10) : "other";
        label = ev.date_display || key;
      }
      const existing = groupsMap.get(key);
      if (existing) {
        existing.items.push(ev);
      } else {
        groupsMap.set(key, { label, items: [ev] });
      }
    }
    return Array.from(groupsMap.entries()).map(([key, g]) => ({ key, ...g }));
  }, [sortedEvents, sortBy]);

  const openSingleInsertDialog = (item: EventItem) => {
    setDraftFormat(formatSettings);
    setPendingInsertEvent(item);
  };

  const insertSingleEventWithFormat = async (item: EventItem, cfg: EventFormatSettings) => {
    const blocks =
      cfg.insertMode === "separate"
        ? buildSingleEventBlocks(item, cfg)
        : [{ key: "event", text: formatSingleEventText(item, cfg) }].filter((b) => Boolean(b.text));

    if (blocks.length === 0) {
      notify(intl.formatMessage({ defaultMessage: "Select at least one visible field.", description: "No visible event fields" }), "warn");
      return false;
    }

    try {
      const res = await insertOrUpdateEventElements({
        blocks,
        autoUpdate,
        kind: "event",
        sourceId: item.id,
      });
      notify(
        res.updated
          ? intl.formatMessage({ defaultMessage: "Updated selected event text: {title}", description: "Event text updated" }, { title: item.title })
          : intl.formatMessage({ defaultMessage: "Added event: {title}", description: "Event added notice" }, { title: item.title }),
        "positive",
      );
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify(intl.formatMessage({ defaultMessage: "Failed to add: {msg}", description: "Event add failed" }, { msg }), "critical");
      return false;
    }
  };

  const handleConfirmSingleInsert = async () => {
    if (!pendingInsertEvent) return;
    setFormatSettings(draftFormat);
    const ok = await insertSingleEventWithFormat(pendingInsertEvent, draftFormat);
    if (ok) setPendingInsertEvent(null);
  };

  const handleSaveDefaults = () => {
    setFormatSettings(draftFormat);
    try {
      globalThis.localStorage?.setItem(FORMAT_STORAGE_KEY, JSON.stringify(draftFormat));
    } catch {
      // ignore
    }
    notify(
      intl.formatMessage({ defaultMessage: "Saved default event format.", description: "Saved default event format notice" }),
      "positive",
    );
  };

  const handleInsertList = async (items: EventItem[], groupLabel?: string, cfg: EventFormatSettings = formatSettings) => {
    if (items.length === 0) {
      notify(intl.formatMessage({ defaultMessage: "No events in this list.", description: "Empty event list notice" }), "warn");
      return;
    }
    const blocks = buildEventListBlocks(items, cfg);
    if (blocks.length === 0) {
      notify(intl.formatMessage({ defaultMessage: "Enable at least one visible field in Format.", description: "No visible fields in list" }), "warn");
      return;
    }
    try {
      const res = await insertOrUpdateEventElements({
        blocks,
        autoUpdate,
        kind: "event_list",
        sourceId: groupLabel || "search",
      });
      notify(
        res.updated
          ? intl.formatMessage(
              { defaultMessage: "Updated event list ({count} events).", description: "Updated event list notice" },
              { count: items.length },
            )
          : intl.formatMessage(
              { defaultMessage: "Inserted event list ({count} events).", description: "Inserted event list notice" },
              { count: items.length },
            ),
        "positive",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify(intl.formatMessage({ defaultMessage: "Failed to add: {msg}", description: "Event list insert failed" }, { msg }), "critical");
    }
  };

  // Add single field
  const handleAddPart = async (text: string, label: string) => {
    if (!text || !text.trim()) {
      notify(
        intl.formatMessage(
          { defaultMessage: "Field {label} is empty", description: "Empty field notice" },
          { label },
        ),
        "warn",
      );
      return;
    }
    try {
      const res = await insertOrUpdateEventElements({
        blocks: [{ key: label, text: text.trim() }],
        autoUpdate,
        kind: "event",
      });
      notify(
        res.updated
          ? intl.formatMessage({ defaultMessage: "Updated field: {label}", description: "Field updated notice" }, { label })
          : intl.formatMessage({ defaultMessage: "Added field: {label}", description: "Field added notice" }, { label }),
        "positive",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify(
        intl.formatMessage(
          { defaultMessage: "Failed to add: {msg}", description: "Field add failed" },
          { msg },
        ),
        "critical",
      );
    }
  };

  const toggleTenant = (sourceId: string, tId: string, checked: boolean) => {
    setEnabledTenants((prev) => ({ ...prev, [tenantKey(sourceId, tId)]: checked }));
  };

  const toggleSource = (entry: SourceWithTenants, checked: boolean) => {
    setEnabledTenants((prev) => {
      const next = { ...prev };
      for (const t of entry.tenants) {
        next[tenantKey(entry.source.id, t.id)] = checked;
      }
      return next;
    });
  };

  const selectAllTenants = () => {
    const next: Record<string, boolean> = {};
    for (const entry of sourcesData) {
      for (const t of entry.tenants) {
        next[tenantKey(entry.source.id, t.id)] = true;
      }
    }
    setEnabledTenants(next);
  };

  const parishTriggerLabel = useMemo(() => {
    if (activeTargets.length === 1) {
      return activeTargets[0].tenant.name;
    }
    if (totalTenantCount === 0) {
      return intl.formatMessage({ defaultMessage: "Loading sources…", description: "Loading Katrina sources" });
    }
    return intl.formatMessage(
      { defaultMessage: "{active} / {total} parishes", description: "Active parishes count label" },
      { active: activeTargets.length, total: totalTenantCount },
    );
  }, [activeTargets, totalTenantCount, intl]);

  const categoryOptions = useMemo(() => {
    const opts: { value: string; label: string }[] = [
      { value: "all", label: intl.formatMessage({ defaultMessage: "All categories", description: "All categories" }) },
    ];
    const seen = new Set<string>();
    for (const g of mainGroupsList) {
      if (g.name && !seen.has(g.name)) {
        seen.add(g.name);
        opts.push({ value: g.name, label: g.name });
      }
    }
    for (const c of categoriesList) {
      if (c && !seen.has(c)) {
        seen.add(c);
        opts.push({ value: c, label: c });
      }
    }
    return opts;
  }, [mainGroupsList, categoriesList, intl]);

  const venueOptions = useMemo(
    () => [
      { value: "all", label: intl.formatMessage({ defaultMessage: "All venues", description: "All venues" }) },
      ...venuesList.map((v) => ({ value: v.name, label: v.name })),
    ],
    [venuesList, intl],
  );

  const showParishBadge = activeTargets.length > 1;

  const renderFormatControls = (
    cfg: EventFormatSettings,
    onChange: (next: EventFormatSettings) => void,
    isListContext: boolean,
    onSaveDefaults?: () => void,
  ) => (
    <Rows spacing="1.5u">
      <SegmentedControl
        value={cfg.insertMode}
        onChange={(v) => onChange({ ...cfg, insertMode: v as EventInsertMode })}
        options={[
          {
            value: "single",
            label: isListContext
              ? intl.formatMessage({ defaultMessage: "One text block", description: "Single text block for list" })
              : intl.formatMessage({ defaultMessage: "One text entry", description: "Single text entry for event" }),
          },
          {
            value: "separate",
            label: isListContext
              ? intl.formatMessage({ defaultMessage: "Block per event", description: "One block per event in list" })
              : intl.formatMessage({ defaultMessage: "Separate objects", description: "Separate text objects per field" }),
          },
        ]}
      />

      {(cfg.insertMode === "single" || isListContext) && (
        <FormField
          label={intl.formatMessage({ defaultMessage: "Format", description: "Event format preset label" })}
          value={cfg.preset}
          control={(props) => (
            <Select
              {...props}
              stretch
              onChange={(v) => onChange({ ...cfg, preset: v as EventFormatPreset })}
              options={[
                { value: "multiline", label: intl.formatMessage({ defaultMessage: "Multiline card", description: "Multiline preset" }) },
                { value: "compact", label: intl.formatMessage({ defaultMessage: "Compact line", description: "Compact preset" }) },
                { value: "custom", label: intl.formatMessage({ defaultMessage: "Custom template", description: "Custom template preset" }) },
              ]}
            />
          )}
        />
      )}

      {(cfg.insertMode === "single" || isListContext) && cfg.preset === "custom" && (
        <FormField
          label={intl.formatMessage({ defaultMessage: "Template", description: "Custom template label" })}
          description={intl.formatMessage({
            defaultMessage: "Use \\n for line break.",
            description: "Guide for line breaks in custom event template",
          })}
          value={cfg.customTemplate}
          control={(props) => (
            <TextInput
              {...props}
              onChange={(customTemplate) => onChange({ ...cfg, customTemplate })}
            />
          )}
        />
      )}

      <Rows spacing="0.5u">
        <Text size="xsmall" tone="secondary">
          {intl.formatMessage({ defaultMessage: "Visible fields", description: "Visible event fields header" })}
        </Text>
        <Columns spacing="1u">
          <Column>
            <Checkbox
              label={
                cfg.preset === "custom"
                  ? intl.formatMessage({ defaultMessage: "Name {code}", description: "Show event name with template code" }, { code: "{name}" })
                  : intl.formatMessage({ defaultMessage: "Name", description: "Show event name" })
              }
              checked={cfg.showName}
              onChange={(_, checked) => onChange({ ...cfg, showName: checked })}
            />
          </Column>
          <Column>
            <Checkbox
              label={
                cfg.preset === "custom"
                  ? intl.formatMessage({ defaultMessage: "Date & time {code}", description: "Show event date with template code" }, { code: "{date}" })
                  : intl.formatMessage({ defaultMessage: "Date & time", description: "Show event date" })
              }
              checked={cfg.showDate}
              onChange={(_, checked) => onChange({ ...cfg, showDate: checked })}
            />
          </Column>
        </Columns>
        <Columns spacing="1u">
          <Column>
            <Checkbox
              label={
                cfg.preset === "custom"
                  ? intl.formatMessage({ defaultMessage: "Place {code}", description: "Show event place with template code" }, { code: "{place}" })
                  : intl.formatMessage({ defaultMessage: "Place", description: "Show event place" })
              }
              checked={cfg.showPlace}
              onChange={(_, checked) => onChange({ ...cfg, showPlace: checked })}
            />
          </Column>
          <Column>
            <Checkbox
              label={
                cfg.preset === "custom"
                  ? intl.formatMessage({ defaultMessage: "Text {code}", description: "Show event text with template code" }, { code: "{text}" })
                  : intl.formatMessage({ defaultMessage: "Text", description: "Show event text" })
              }
              checked={cfg.showText}
              onChange={(_, checked) => onChange({ ...cfg, showText: checked })}
            />
          </Column>
        </Columns>
        {(showParishBadge || onSaveDefaults) && (
          <Columns spacing="1u" alignY="center">
            <Column>
              {showParishBadge && (
                <Checkbox
                  label={
                    cfg.preset === "custom"
                      ? intl.formatMessage({ defaultMessage: "Parish {code}", description: "Show parish name with template code" }, { code: "{parish}" })
                      : intl.formatMessage({ defaultMessage: "Parish", description: "Show parish name" })
                  }
                  checked={cfg.showParish}
                  onChange={(_, checked) => onChange({ ...cfg, showParish: checked })}
                />
              )}
            </Column>
            {onSaveDefaults && (
              <Column width="content">
                <Button variant="secondary" size="small" onClick={onSaveDefaults}>
                  {intl.formatMessage({ defaultMessage: "Save defaults", description: "Save current event insert format as defaults" })}
                </Button>
              </Column>
            )}
          </Columns>
        )}
      </Rows>
    </Rows>
  );

  return (
    <Rows spacing="2u">
      {/* Header Banner with Multi-Parish / Multi-Tenant Floating Toggle Box + Automatic Fill */}
      <Box padding="1.5u" background="neutralSubtle">
        <Rows spacing="1u">
          {collectionOptions.length > 0 && (
            <FormField
              label={intl.formatMessage({ defaultMessage: "Collection", description: "Event collection picker label" })}
              value={collection}
              control={(props) => (
                <Select
                  {...props}
                  stretch
                  onChange={(v) => setCollection(String(v))}
                  options={[
                    {
                      value: "",
                      label: intl.formatMessage({ defaultMessage: "Default collection", description: "Default event collection" }),
                    },
                    ...collectionOptions,
                  ]}
                />
              )}
            />
          )}
          <Columns spacing="1u" alignY="center">
            <Column width="content">
              <Title size="small">
                {intl.formatMessage({
                  defaultMessage: "Events",
                  description: "Events tab title",
                })}
              </Title>
            </Column>
            <Column>
              <div ref={parishPopoverRef} style={{ position: "relative", zIndex: parishPopoverOpen ? 2000 : "auto" }}>
                <Button
                  variant="secondary"
                  size="small"
                  stretch
                  onClick={() => setParishPopoverOpen((o) => !o)}
                >
                  {intl.formatMessage(
                    { defaultMessage: "{label} {chevron}", description: "Parish selector button label" },
                    { label: parishTriggerLabel, chevron: parishPopoverOpen ? "\u25B4" : "\u25BE" },
                  )}
                </Button>

                {parishPopoverOpen && (
                  <div
                    role="dialog"
                    aria-label={intl.formatMessage({ defaultMessage: "Katrina sources and parishes", description: "Parish popover aria label" })}
                    style={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      top: "calc(100% + 6px)",
                      zIndex: 2000,
                      borderRadius: 10,
                      boxShadow: "0 8px 24px rgba(0, 0, 0, 0.16)",
                      maxHeight: 300,
                      overflowY: "auto",
                    }}
                  >
                    <Box background="surface" borderRadius="standard" padding="1.5u">
                    <Rows spacing="1.5u">
                      {sourcesData.map((entry) => {
                        const allOn = entry.tenants.length > 0 && entry.tenants.every((t) => enabledTenants[tenantKey(entry.source.id, t.id)]);
                        return (
                          <Rows key={entry.source.id} spacing="0.5u">
                            <Columns spacing="1u" alignY="center">
                              <Column>
                                <Text size="small">
                                  <strong>{entry.source.name}</strong>
                                </Text>
                              </Column>
                              <Column width="content">
                                <Switch
                                  value={allOn}
                                  onChange={(checked) => toggleSource(entry, checked)}
                                />
                              </Column>
                            </Columns>
                            <div style={{ paddingLeft: "8px" }}>
                              <Rows spacing="0.5u">
                                {entry.tenants.map((t) => {
                                  const isChecked = Boolean(enabledTenants[tenantKey(entry.source.id, t.id)]);
                                  return (
                                    <Checkbox
                                      key={t.id}
                                      label={t.name}
                                      checked={isChecked}
                                      onChange={(_, checked) => toggleTenant(entry.source.id, t.id, checked)}
                                    />
                                  );
                                })}
                              </Rows>
                            </div>
                          </Rows>
                        );
                      })}

                      <Columns spacing="1u" alignY="center">
                        <Column>
                          <Button variant="tertiary" size="small" stretch onClick={selectAllTenants}>
                            {intl.formatMessage({ defaultMessage: "Select all", description: "Select all parishes" })}
                          </Button>
                        </Column>
                        <Column>
                          <Button variant="secondary" size="small" stretch onClick={() => setParishPopoverOpen(false)}>
                            {intl.formatMessage({ defaultMessage: "Done", description: "Close parish popover" })}
                          </Button>
                        </Column>
                      </Columns>
                    </Rows>
                    </Box>
                  </div>
                )}
              </div>
            </Column>
          </Columns>

          <Columns spacing="1u" alignY="center">
            <Column>
              <Text size="xsmall" tone="secondary">
                {autoUpdate
                  ? intl.formatMessage({ defaultMessage: "Automatic fill: On (updates selected)", description: "Automatic fill enabled for events" })
                  : intl.formatMessage({ defaultMessage: "Automatic fill: Off (editable text)", description: "Automatic fill disabled for events" })}
              </Text>
            </Column>
            <Column width="content">
              <Switch value={autoUpdate} onChange={setAutoUpdate} />
            </Column>
          </Columns>
        </Rows>
      </Box>

      {/* Quick Date Range Pills */}
      <SegmentedControl
        options={[
          {
            value: "upcoming",
            label: intl.formatMessage({ defaultMessage: "Upcoming", description: "Upcoming filter" }),
          },
          {
            value: "week",
            label: intl.formatMessage({ defaultMessage: "7 d", description: "7 days filter" }),
          },
          {
            value: "month",
            label: intl.formatMessage({ defaultMessage: "30 d", description: "30 days filter" }),
          },
          {
            value: "all",
            label: intl.formatMessage({ defaultMessage: "All", description: "All filter" }),
          },
        ]}
        value={dateFilter}
        onChange={(val) => setDateFilter(val as "upcoming" | "week" | "month" | "all")}
      />

      {/* Search + Category, Venue & Date Filter Popover Icons */}
      <Columns spacing="1u" alignY="end">
        <Column>
          <FormField
            label={intl.formatMessage({ defaultMessage: "Search", description: "Search events label" })}
            value={searchQuery}
            control={(props) => (
              <TextInput
                {...props}
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder={intl.formatMessage({
                  defaultMessage: "Search title, venue, category…",
                  description: "Search placeholder",
                })}
              />
            )}
          />
        </Column>
        <Column width="content">
          <TypeFilterButton
            value={category}
            onChange={setCategory}
            options={categoryOptions}
            title={intl.formatMessage({ defaultMessage: "Category / Event type", description: "Category filter popover title" })}
            ariaLabel={intl.formatMessage({ defaultMessage: "Filter by category", description: "Category filter aria label" })}
            iconKind="filter"
          />
        </Column>
        <Column width="content">
          <TypeFilterButton
            value={venue}
            onChange={setVenue}
            options={venueOptions}
            title={intl.formatMessage({ defaultMessage: "Place / Venue", description: "Venue filter popover title" })}
            ariaLabel={intl.formatMessage({ defaultMessage: "Filter by venue", description: "Venue filter aria label" })}
            iconKind="pin"
          />
        </Column>
        <Column width="content">
          <DateFilterButton value={customDateFilter} onChange={setCustomDateFilter} showPermanents={false} />
        </Column>
      </Columns>

      {/* Order by + Asc/Desc + Compact/Cards View Mode Row */}
      <Columns spacing="1u" alignY="center">
        <Column width="content">
          <Text size="xsmall" tone="secondary">
            {intl.formatMessage({ defaultMessage: "Order by:", description: "Sort by label" })}
          </Text>
        </Column>
        <Column>
          <Select
            stretch
            value={sortBy}
            onChange={(v) => setSortBy(v as "date" | "category" | "venue" | "name")}
            options={[
              { value: "date", label: intl.formatMessage({ defaultMessage: "Date", description: "Sort by date" }) },
              { value: "category", label: intl.formatMessage({ defaultMessage: "Category", description: "Sort by category" }) },
              { value: "venue", label: intl.formatMessage({ defaultMessage: "Place", description: "Sort by place" }) },
              { value: "name", label: intl.formatMessage({ defaultMessage: "Name", description: "Sort by name" }) },
            ]}
          />
        </Column>
        <Column width="content">
          <Button
            variant="tertiary"
            size="small"
            onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
          >
            {sortDir === "asc"
              ? intl.formatMessage({ defaultMessage: "↑ Asc", description: "Ascending label" })
              : intl.formatMessage({ defaultMessage: "↓ Desc", description: "Descending label" })}
          </Button>
        </Column>
        <Column width="content">
          <Button
            variant="secondary"
            size="small"
            onClick={() => setViewMode((m) => (m === "cards" ? "compact" : "cards"))}
          >
            {viewMode === "cards"
              ? intl.formatMessage({ defaultMessage: "Compact", description: "Switch to compact view" })
              : intl.formatMessage({ defaultMessage: "Cards", description: "Switch to cards view" })}
          </Button>
        </Column>
      </Columns>

      {/* Results Count (Format Settings) & Full Search List Action */}
      <Columns spacing="1u" alignY="center">
        <Column width="content">
          <Button
            variant="tertiary"
            size="small"
            onClick={() => {
              setDraftFormat(formatSettings);
              setPendingListTarget(null);
              setFormatModalOpen(true);
            }}
          >
            {intl.formatMessage(
              { defaultMessage: "{count, plural, one {# result} other {# results}}", description: "Event search result count button opening format settings" },
              { count: sortedEvents.length },
            )}
          </Button>
        </Column>
        <Column>
          <Button
            variant="secondary"
            size="small"
            stretch
            onClick={() => {
              setDraftFormat(formatSettings);
              setPendingListTarget({ items: sortedEvents });
              setFormatModalOpen(true);
            }}
          >
            {autoUpdate
              ? intl.formatMessage({ defaultMessage: "Update list", description: "Open format & update list dialog" })
              : intl.formatMessage({ defaultMessage: "Insert list", description: "Open format & insert list dialog" })}
          </Button>
        </Column>
      </Columns>

      {/* Event list grouped with collapsible headers */}
      <Rows spacing="1.5u">
        {loading && (
          <Box padding="2u">
            <Text tone="tertiary">
              {intl.formatMessage({
                defaultMessage: "Fetching events from Katrina…",
                description: "Loading text",
              })}
            </Text>
          </Box>
        )}

        {!loading && error && (
          <Box padding="1.5u" background="neutralSubtle">
            <Text tone="critical">{error}</Text>
          </Box>
        )}

        {!loading && !error && activeTargets.length === 0 && (
          <Box padding="2u">
            <Text tone="tertiary">
              {intl.formatMessage({
                defaultMessage: "Select at least one parish from the menu above.",
                description: "No parishes selected message",
              })}
            </Text>
          </Box>
        )}

        {!loading && !error && activeTargets.length > 0 && sortedAndGrouped.length === 0 && (
          <Box padding="2u">
            <Text tone="tertiary">
              {intl.formatMessage({
                defaultMessage: "No events match the selected filters.",
                description: "No events empty state",
              })}
            </Text>
          </Box>
        )}

        {!loading &&
          !error &&
          sortedAndGrouped.map((group) => {
            const isCollapsed = Boolean(collapsedGroups[group.key]);
            const chevron = isCollapsed ? "\u25B8" : "\u25BE";
            return (
              <Rows key={group.key} spacing="1u">
                <Columns spacing="0.5u" alignY="center">
                  <Column>
                    <Button
                      variant="tertiary"
                      size="small"
                      onClick={() => setCollapsedGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
                    >
                      {intl.formatMessage(
                        { defaultMessage: "{chevron} {label} ({count})", description: "Collapsible event group header" },
                        { chevron, label: group.label, count: group.items.length },
                      )}
                    </Button>
                  </Column>
                  <Column width="content">
                    <Button
                      variant="secondary"
                      size="small"
                      onClick={() => {
                        setDraftFormat(formatSettings);
                        setPendingListTarget({ items: group.items, groupLabel: group.label });
                        setFormatModalOpen(true);
                      }}
                    >
                      {autoUpdate
                        ? intl.formatMessage({ defaultMessage: "Update list", description: "Update group event list" })
                        : intl.formatMessage({ defaultMessage: "Insert list", description: "Insert group event list" })}
                    </Button>
                  </Column>
                </Columns>

                {!isCollapsed &&
                  viewMode === "compact" &&
                  group.items.map((ev) => {
                    const rowKey = `${ev._sourceId || "p"}:${ev._tenantId || "d"}:${ev.id}`;
                    const meta = [
                      `${ev.date_display} ${ev.time_display}`.trim(),
                      ev.venue,
                      ev.category,
                      eventSourceLabel(ev) ?? (showParishBadge ? ev._tenantName : undefined),
                    ]
                      .filter(Boolean)
                      .join(" • ");
                    return (
                      <Box key={rowKey} padding="1u" background="neutralSubtle" borderRadius="standard">
                        <Columns spacing="1u" alignY="center">
                          <Column>
                            <Rows spacing="0.5u">
                              <Text size="small" lineClamp={1}>
                                <strong>{ev.title}</strong>
                              </Text>
                              <Text size="xsmall" tone="tertiary" lineClamp={1}>
                                {meta}
                              </Text>
                            </Rows>
                          </Column>
                          <Column width="content">
                            <Button
                              variant="secondary"
                              size="small"
                              onClick={() => openSingleInsertDialog(ev)}
                            >
                              {autoUpdate
                                ? intl.formatMessage({ defaultMessage: "Update", description: "Compact update event button" })
                                : intl.formatMessage({ defaultMessage: "+ Add", description: "Compact add event button" })}
                            </Button>
                          </Column>
                        </Columns>
                      </Box>
                    );
                  })}

                {!isCollapsed &&
                  viewMode === "cards" &&
                  group.items.map((ev) => {
                    const rowKey = `${ev._sourceId || "p"}:${ev._tenantId || "d"}:${ev.id}`;
                    const dateTimeDisplay = `${ev.date_display} ${ev.time_display}`;
                    const venueDisplay = ev.venue_address ? `${ev.venue} (${ev.venue_address})` : ev.venue;
                    const timeAndVenue = `${ev.date_display} klo ${ev.time_display} | ${venueDisplay}`;
                    const shortBody = ev.slide_snippets?.short_body || (ev.description_clean ? ev.description_clean.slice(0, 160) : "");

                    return (
                      <Box key={rowKey} padding="1.5u" background="neutralSubtle" borderRadius="standard">
                        <Rows spacing="1u">
                          <Columns spacing="0.5u" alignY="center">
                            <Column>
                              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
                                <Badge tone="info" text={dateTimeDisplay} />
                                <Badge tone="contrast" text={ev.category} />
                                {showParishBadge && ev._tenantName && (
                                  <Badge tone="positive" text={ev._tenantName} />
                                )}
                              </div>
                            </Column>
                          </Columns>

                          <Rows spacing="0.5u">
                            <Title size="small">{ev.title}</Title>
                            <Text size="small" tone="secondary">
                              {venueDisplay}
                            </Text>
                            {eventSourceLabel(ev) && (
                              <div style={{ overflowWrap: "anywhere" }}>
                                <Text size="xsmall" tone="tertiary">
                                  {eventSourceLabel(ev)}
                                </Text>
                              </div>
                            )}
                            {shortBody && (
                              <Text size="small" tone="tertiary">
                                {shortBody}
                              </Text>
                            )}
                          </Rows>

                          {/* Insertion action buttons */}
                          <Rows spacing="0.5u">
                            <div
                              title={intl.formatMessage({
                                defaultMessage: "Click to customize, or hold to add with defaults",
                                description: "Tooltip for Add to Design button",
                              })}
                              onPointerDown={() => {
                                longPressFiredRef.current = false;
                                if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
                                holdTimerRef.current = setTimeout(() => {
                                  longPressFiredRef.current = true;
                                  void insertSingleEventWithFormat(ev, formatSettings);
                                }, 500);
                              }}
                              onPointerUp={() => {
                                if (holdTimerRef.current) {
                                  clearTimeout(holdTimerRef.current);
                                  holdTimerRef.current = null;
                                }
                              }}
                              onPointerLeave={() => {
                                if (holdTimerRef.current) {
                                  clearTimeout(holdTimerRef.current);
                                  holdTimerRef.current = null;
                                }
                              }}
                              onPointerCancel={() => {
                                if (holdTimerRef.current) {
                                  clearTimeout(holdTimerRef.current);
                                  holdTimerRef.current = null;
                                }
                              }}
                            >
                              <Button
                                variant="primary"
                                size="medium"
                                onClick={() => {
                                  if (longPressFiredRef.current) {
                                    longPressFiredRef.current = false;
                                    return;
                                  }
                                  openSingleInsertDialog(ev);
                                }}
                                stretch
                              >
                                {autoUpdate
                                  ? intl.formatMessage({
                                      defaultMessage: "Update selected event text",
                                      description: "Update active event text button",
                                    })
                                  : intl.formatMessage({
                                      defaultMessage: "Add to Design",
                                      description: "Add event to design button",
                                    })}
                              </Button>
                            </div>
                            <Columns spacing="0.5u">
                              <Column>
                                <Button
                                  variant="secondary"
                                  size="small"
                                  onClick={() => void handleAddPart(ev.title, intl.formatMessage({ defaultMessage: "Title", description: "Insert title button" }))}
                                  stretch
                                >
                                  {intl.formatMessage({
                                    defaultMessage: "Title",
                                    description: "Insert title button",
                                  })}
                                </Button>
                              </Column>
                              <Column>
                                <Button
                                  variant="secondary"
                                  size="small"
                                  onClick={() => void handleAddPart(timeAndVenue, intl.formatMessage({ defaultMessage: "Time & Place", description: "Insert time venue button" }))}
                                  stretch
                                >
                                  {intl.formatMessage({
                                    defaultMessage: "Time & Place",
                                    description: "Insert time venue button",
                                  })}
                                </Button>
                              </Column>
                              <Column>
                                <Button
                                  variant="secondary"
                                  size="small"
                                  onClick={() =>
                                    void handleAddPart(
                                      ev.slide_snippets?.short_body || ev.description_clean || "",
                                      intl.formatMessage({ defaultMessage: "Description", description: "Insert description button" }),
                                    )
                                  }
                                  stretch
                                >
                                  {intl.formatMessage({
                                    defaultMessage: "Description",
                                    description: "Insert description button",
                                  })}
                                </Button>
                              </Column>
                            </Columns>
                          </Rows>
                        </Rows>
                      </Box>
                    );
                  })}
              </Rows>
            );
          })}
      </Rows>

      {/* Single Event Insert Options Modal */}
      {pendingInsertEvent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={intl.formatMessage({ defaultMessage: "Insert event options", description: "Single event insert dialog aria" })}
          onClick={() => setPendingInsertEvent(null)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 0,
            backgroundColor: "rgba(0, 0, 0, 0.45)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: "340px",
              maxHeight: "90vh",
              overflowY: "auto",
              borderRadius: "12px",
              boxShadow: "0 12px 32px rgba(0, 0, 0, 0.25)",
            }}
          >
            <Box background="surface" borderRadius="standard" padding="2u">
            <Rows spacing="1.5u">
              <Title size="small">{pendingInsertEvent.title}</Title>
              {renderFormatControls(draftFormat, setDraftFormat, false, handleSaveDefaults)}
              <Box padding="1u" background="neutralSubtle">
                <Rows spacing="0.5u">
                  <Text size="xsmall" tone="secondary">
                    {intl.formatMessage({ defaultMessage: "Preview", description: "Preview label" })}
                  </Text>
                  <Text size="xsmall">
                    {draftFormat.insertMode === "separate"
                      ? intl.formatMessage(
                          { defaultMessage: "{count} separate text objects", description: "Separate objects preview count" },
                          { count: buildSingleEventBlocks(pendingInsertEvent, draftFormat).length },
                        )
                      : formatSingleEventText(pendingInsertEvent, draftFormat) || intl.formatMessage({ defaultMessage: "(no visible fields)", description: "Empty preview" })}
                  </Text>
                </Rows>
              </Box>
              <Columns spacing="1u">
                <Column>
                  <Button variant="primary" size="medium" stretch onClick={() => void handleConfirmSingleInsert()}>
                    {autoUpdate
                      ? intl.formatMessage({ defaultMessage: "Update", description: "Confirm update event" })
                      : intl.formatMessage({ defaultMessage: "Insert", description: "Confirm insert event" })}
                  </Button>
                </Column>
                <Column width="content">
                  <Button variant="tertiary" size="medium" onClick={() => setPendingInsertEvent(null)}>
                    {intl.formatMessage({ defaultMessage: "Cancel", description: "Cancel insert dialog" })}
                  </Button>
                </Column>
              </Columns>
            </Rows>
            </Box>
          </div>
        </div>
      )}

      {/* List / Default Format Settings Modal */}
      {formatModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={intl.formatMessage({ defaultMessage: "Format & fields", description: "Format settings dialog aria" })}
          onClick={() => setFormatModalOpen(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 0,
            backgroundColor: "rgba(0, 0, 0, 0.45)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: "340px",
              maxHeight: "90vh",
              overflowY: "auto",
              borderRadius: "12px",
              boxShadow: "0 12px 32px rgba(0, 0, 0, 0.25)",
            }}
          >
            <Box background="surface" borderRadius="standard" padding="2u">
            <Rows spacing="1.5u">
              <Title size="small">
                {intl.formatMessage({ defaultMessage: "Format & fields", description: "Format settings modal title" })}
              </Title>
              {renderFormatControls(draftFormat, setDraftFormat, true)}
              {sortedEvents.length > 0 && (
                <Box padding="1u" background="neutralSubtle">
                  <Rows spacing="0.5u">
                    <Text size="xsmall" tone="secondary">
                      {intl.formatMessage({ defaultMessage: "List preview (first 2)", description: "List preview label" })}
                    </Text>
                    <Text size="xsmall">
                      {formatEventListText(sortedEvents.slice(0, 2), draftFormat) || intl.formatMessage({ defaultMessage: "(no visible fields)", description: "Empty list preview" })}
                    </Text>
                  </Rows>
                </Box>
              )}
              <Rows spacing="1u">
                <Button
                  variant="primary"
                  size="medium"
                  stretch
                  disabled={(pendingListTarget?.items ?? sortedEvents).length === 0}
                  onClick={() => {
                    const targetList = pendingListTarget?.items ?? sortedEvents;
                    const label = pendingListTarget?.groupLabel;
                    setFormatSettings(draftFormat);
                    setFormatModalOpen(false);
                    setPendingListTarget(null);
                    void handleInsertList(targetList, label, draftFormat);
                  }}
                >
                  {autoUpdate
                    ? intl.formatMessage(
                        { defaultMessage: "Update list ({count})", description: "Confirm update event list in format dialog" },
                        { count: (pendingListTarget?.items ?? sortedEvents).length },
                      )
                    : intl.formatMessage(
                        { defaultMessage: "Insert list ({count})", description: "Confirm insert event list in format dialog" },
                        { count: (pendingListTarget?.items ?? sortedEvents).length },
                      )}
                </Button>
                <Columns spacing="1u">
                  <Column>
                    <Button
                      variant="secondary"
                      size="medium"
                      stretch
                      onClick={() => {
                        setFormatSettings(draftFormat);
                        setFormatModalOpen(false);
                        setPendingListTarget(null);
                      }}
                    >
                      {intl.formatMessage({ defaultMessage: "Save", description: "Save format settings" })}
                    </Button>
                  </Column>
                  <Column>
                    <Button
                      variant="tertiary"
                      size="medium"
                      stretch
                      onClick={() => {
                        setFormatModalOpen(false);
                        setPendingListTarget(null);
                      }}
                    >
                      {intl.formatMessage({ defaultMessage: "Cancel", description: "Cancel format settings" })}
                    </Button>
                  </Column>
                </Columns>
              </Rows>
            </Rows>
            </Box>
          </div>
        </div>
      )}
    </Rows>
  );
}
