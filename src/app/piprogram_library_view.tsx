import { useCallback, useEffect, useMemo, useState } from "react";
import { useIntl } from "react-intl";
import {
  Alert,
  Badge,
  Box,
  Button,
  Column,
  Columns,
  FormField,
  Rows,
  Select,
  Text,
  TextInput,
  Title,
} from "@canva/app-ui-kit";
import { CONFIG } from "../config.mjs";
import {
  clearOverwriteTarget,
  getOverwriteTarget,
  getPiProgramOriginalAssetUrl,
  listPiProgramItems,
  pushCanvaGraphic,
  setCanvaGraphicOffAir,
  setOverwriteTarget,
} from "../services/gateway-api.mjs";
import type { OverwriteTarget, PiProgramItem } from "../services/gateway-api.mjs";
import { discoverAllServices, listPiSystems } from "../services/pi-discovery.mjs";
import type { PiSystemEndpoint } from "../services/pi-discovery.mjs";
import { getScreenPlaylist, listScreens, listViews, reorderScreenPlaylist, setScreenEntryEnabled } from "../services/signage-api.mjs";
import { listSipsiLeaflets, setSipsiLeafletActive } from "../services/sipsi-api.mjs";
import {
  getCurrentDesignId,
  importCanvaDesignIntoDesign,
  importImageUrlIntoDesign,
  openExternalUrl,
} from "../services/canva-sdk.mjs";
import { DateFilterButton } from "./date_filter_button";
import { TypeFilterButton } from "./type_filter_button";
import { EMPTY_DATE_FILTER, matchesDateFilter, matchesUploadDateFilter } from "./date_filter_utils.mjs";
import type { DateTimeFilter } from "./date_filter_utils.d.mts";
import type { NoticeTone } from "./types";
import { requireRightsCheck } from "../services/rights-check.mjs";

type Props = {
  notify: (msg: string, tone?: NoticeTone) => void;
  showProgress: (percent: number, label: string) => void;
  clearProgress: () => void;
  busy: boolean;
  canWrite: boolean;
  canOperate: boolean;
};

export function PiProgramLibraryView({
  notify,
  canWrite,
  canOperate,
}: Props) {
  const intl = useIntl();
  type ActiveSystemOption = PiSystemEndpoint & { systemKind?: "piprogram" | "sissi-screens" | "sissi-views" | "sipsi" };
  const [systems, setSystems] = useState<ActiveSystemOption[]>([]);
  const [selectedSystemId, setSelectedSystemId] = useState<string>("primary");
  const [items, setItems] = useState<PiProgramItem[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<string>("all");
  const [filterTag, setFilterTag] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [dateFilter, setDateFilter] = useState<DateTimeFilter>(EMPTY_DATE_FILTER);
  const [activeOverwrite, setActiveOverwriteState] = useState<OverwriteTarget | null>(() => getOverwriteTarget());
  const [currentDesignId, setCurrentDesignId] = useState<string | null>(null);

  // Item details modal and ATEM broadcast controls
  const [selectedThumbItem, setSelectedThumbItem] = useState<PiProgramItem | null>(null);
  const [collapsedDates, setCollapsedDates] = useState<Record<string, boolean>>({});
  const [sortBy, setSortBy] = useState<"date" | "uploaded" | "type" | "name">("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [viewMode, setViewMode] = useState<"cards" | "thumbnails">("cards");
  const [playlistScreenIds, setPlaylistScreenIds] = useState<Record<string, string>>({});
  const [draggedItem, setDraggedItem] = useState<{ id: string; playlistKey: string } | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [itemAtemMovement, setItemAtemMovement] = useState<Record<string, string>>({});
  const [itemAtemAutoHide, setItemAtemAutoHide] = useState<Record<string, number>>({});
  const [airingItemId, setAiringItemId] = useState<string | null>(null);
  const [togglingEnabledId, setTogglingEnabledId] = useState<string | null>(null);

  // Discover all active systems: Pi Program, Sissi, and SiPSi
  useEffect(() => {
    void Promise.all([listPiSystems(), discoverAllServices()])
      .then(([piList, catalog]) => {
        const combined: ActiveSystemOption[] = piList.map((s) => ({ ...s, systemKind: "piprogram" }));
        for (const s of catalog.signageServices ?? []) {
          const url = s.endpoint_url || s.url;
          if (!url) continue;
          const isLegacyViewsOnly = s.id === "sissi-views" || s.type === "webview";
          if (isLegacyViewsOnly) {
            if (!combined.some((c) => c.systemKind === "sissi-views" && c.gatewayUrl === url)) {
              combined.push({
                id: s.id,
                name: s.name || "Sissi Web views",
                venue: s.venue || "Sissi",
                gatewayUrl: url,
                source: "discovered",
                systemKind: "sissi-views",
              });
            }
            continue;
          }
          const caps = Array.isArray(s.capabilities) ? s.capabilities : [];
          const targets = Array.isArray(s.metadata?.export_targets) ? s.metadata.export_targets : [];
          const hasViews =
            caps.includes("embed") ||
            Array.isArray(s.metadata?.views) ||
            targets.some((t: any) => t?.kind === "view");
          const baseName = s.name || "Sissi";
          combined.push({
            id: s.id,
            name: hasViews ? `${baseName} — Infonäytöt` : baseName,
            venue: s.venue || "Sissi",
            gatewayUrl: url,
            source: "discovered",
            systemKind: "sissi-screens",
          });
          if (hasViews && !combined.some((c) => c.systemKind === "sissi-views" && c.gatewayUrl === url)) {
            combined.push({
              id: `${s.id}:views`,
              name: `${baseName} — Verkkonäkymät`,
              venue: s.venue || "Sissi",
              gatewayUrl: url,
              source: "discovered",
              systemKind: "sissi-views",
            });
          }
        }
        for (const p of catalog.printServices ?? []) {
          const url = p.endpoint_url || p.url;
          if (!url) continue;
          combined.push({
            id: p.id,
            name: p.name || "SiPSi Print",
            venue: p.venue || "SiPSi",
            gatewayUrl: url,
            source: "discovered",
            systemKind: "sipsi",
          });
        }
        setSystems(combined);
        if (combined.length > 0 && !combined.some((s) => s.id === selectedSystemId)) {
          setSelectedSystemId(combined[0].id);
        }
      });
    void getCurrentDesignId().then(setCurrentDesignId);
  }, [selectedSystemId]);

  const activeSystem: ActiveSystemOption = systems.find((s) => s.id === selectedSystemId) || systems[0] || {
    id: "primary",
    name: "Primary Pi Gateway",
    gatewayUrl: CONFIG.gatewayUrl,
    source: "configured" as const,
    systemKind: "piprogram",
  };

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (activeSystem.systemKind === "sissi-screens" || activeSystem.systemKind === "sissi-views") {
        const list =
          activeSystem.systemKind === "sissi-views"
            ? await listViews({ baseUrl: activeSystem.gatewayUrl })
            : await listScreens({ baseUrl: activeSystem.gatewayUrl });
        const playlists = await Promise.all(
          list.map((scr) =>
            getScreenPlaylist(scr.id, { baseUrl: activeSystem.gatewayUrl }).catch(() => ({
              screen: scr,
              entries: [],
            })),
          ),
        );
        const mapped: PiProgramItem[] = [];
        const screenIdMap: Record<string, string> = {};
        for (const { screen, entries } of playlists) {
          const playlistName = screen.name || screen.id;
          screenIdMap[playlistName] = screen.id;
          if (entries.length > 0) {
            entries.forEach((entry, idx) => {
              mapped.push({
                id: entry.entryId || `${screen.id}-${idx + 1}`,
                title: entry.title || `${playlistName} #${idx + 1}`,
                kind: entry.kind || "image",
                enabled: Boolean(entry.enabled),
                creator: entry.creator || undefined,
                createdAt: entry.addedAt || undefined,
                useAt: [playlistName],
                canva: entry.canvaDesignId ? { designId: entry.canvaDesignId } : undefined,
                steps:
                  entry.thumbnailUrl || entry.assetUrl
                    ? [{ step: idx + 1, imageUrl: entry.assetUrl || undefined, thumbnailUrl: entry.thumbnailUrl || undefined }]
                    : undefined,
              });
            });
          } else {
            mapped.push({
              id: screen.id,
              title: playlistName,
              kind: "canva",
              useAt: [playlistName],
            });
          }
        }
        setPlaylistScreenIds(screenIdMap);
        setItems(mapped);
      } else if (activeSystem.systemKind === "sipsi") {
        const leaflets = await listSipsiLeaflets({
          baseUrl: activeSystem.gatewayUrl,
          includeInactive: true,
        });
        const baseClean = String(activeSystem.gatewayUrl || "").replace(/\/+$/, "");
        const resolveUrl = (p?: string | null) =>
          !p ? undefined : p.startsWith("http") || p.startsWith("data:") ? p : `${baseClean}${p.startsWith("/") ? "" : "/"}${p}`;
        setItems(
          leaflets.map((lf) => ({
            id: lf.id,
            title: lf.title,
            kind: "print",
            enabled: Boolean(lf.isActive),
            creator: lf.creator || undefined,
            createdAt: lf.createdAt,
            tags: Array.isArray(lf.tags) && lf.tags.length > 0 ? lf.tags : undefined,
            useAt:
              lf.enableOn && lf.disableOn
                ? [`${lf.enableOn}/${lf.disableOn}`]
                : lf.enableOn
                  ? [lf.enableOn]
                  : undefined,
            canva: {
              designId: lf.designId || undefined,
              pageCount: lf.pageCount || undefined,
            },
            steps:
              lf.thumbnailUrl || lf.pdfUrl
                ? [{ step: 1, thumbnailUrl: resolveUrl(lf.thumbnailUrl), imageUrl: resolveUrl(lf.pdfUrl) }]
                : undefined,
          })),
        );
      } else {
        const list = await listPiProgramItems({ gatewayUrl: activeSystem.gatewayUrl });
        setItems(list);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeSystem.gatewayUrl, activeSystem.systemKind]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      for (const t of item.tags ?? []) set.add(t);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (filterType !== "all") {
        if (filterType === "graphic") {
          if (item.kind !== "graphic" && item.kind !== "atem") return false;
        } else if (item.kind !== filterType) {
          return false;
        }
      }
      if (filterTag !== "all" && !item.tags?.some((t) => t.toLowerCase() === filterTag.toLowerCase())) {
        return false;
      }
      if (!matchesDateFilter(item.useAt, dateFilter)) return false;
      if (!matchesUploadDateFilter(item.createdAt, dateFilter)) return false;
      if (!q) return true;
      return (
        item.title?.toLowerCase().includes(q) ||
        item.id?.toLowerCase().includes(q) ||
        item.creator?.toLowerCase().includes(q) ||
        item.canva?.designId?.toLowerCase().includes(q) ||
        item.tags?.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [items, filterType, filterTag, searchQuery, dateFilter]);

  const isSissiSystem =
    activeSystem.systemKind === "sissi-screens" || activeSystem.systemKind === "sissi-views";

  // Group/sort items based on sortBy and sortDir
  const sortedItems = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...filteredItems].sort((a, b) => {
      if (sortBy === "type") {
        const cmp = (a.kind || "").localeCompare(b.kind || "");
        if (cmp !== 0) return cmp * dir;
      } else if (sortBy === "name") {
        const cmp = (a.title || "").localeCompare(b.title || "");
        if (cmp !== 0) return cmp * dir;
      } else if (sortBy === "uploaded" || isSissiSystem) {
        const da = a.createdAt || "";
        const db = b.createdAt || "";
        const cmp = da.localeCompare(db);
        if (cmp !== 0) return cmp * dir;
      } else {
        const da = Array.isArray(a.useAt) && a.useAt.length > 0 ? a.useAt[0] : "9999-99-99";
        const db = Array.isArray(b.useAt) && b.useAt.length > 0 ? b.useAt[0] : "9999-99-99";
        const cmp = da.localeCompare(db);
        if (cmp !== 0) return cmp * dir;
      }
      return (a.title || "").localeCompare(b.title || "") * dir;
    });
  }, [filteredItems, sortBy, sortDir, isSissiSystem]);

  const groupedItems = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    if (isSissiSystem) {
      const groups: Record<string, PiProgramItem[]> = {};
      for (const item of sortedItems) {
        const playlistName = (Array.isArray(item.useAt) && item.useAt[0]) || item.title || item.id;
        if (!groups[playlistName]) groups[playlistName] = [];
        groups[playlistName].push(item);
      }
      const keys = Object.keys(groups);
      if (sortBy === "date") {
        keys.sort((a, b) => {
          const maxA = groups[a].reduce((m, it) => ((it.createdAt || "") > m ? it.createdAt || "" : m), "");
          const maxB = groups[b].reduce((m, it) => ((it.createdAt || "") > m ? it.createdAt || "" : m), "");
          return maxA.localeCompare(maxB) * dir;
        });
      }
      return keys.map((name) => ({
        key: name,
        label: name,
        targetKind: (activeSystem.systemKind === "sissi-views" ? "signage-view" : "signage") as "signage" | "signage-view",
        items: groups[name],
      }));
    }
    if (sortBy === "type") {
      const groups: Record<string, PiProgramItem[]> = {};
      for (const item of sortedItems) {
        const typeKey =
          item.kind === "graphic" || item.kind === "atem"
            ? "ATEM GRAPHIC"
            : String(item.kind || "OTHER").toUpperCase();
        if (!groups[typeKey]) groups[typeKey] = [];
        groups[typeKey].push(item);
      }
      return Object.keys(groups)
        .sort((a, b) => a.localeCompare(b) * dir)
        .map((typeKey) => ({
          key: `type:${typeKey}`,
          label: typeKey,
          targetKind: undefined as "piprogram" | "signage" | "signage-view" | undefined,
          items: groups[typeKey],
        }));
    }
    if (sortBy === "name") {
      const groups: Record<string, PiProgramItem[]> = {};
      for (const item of sortedItems) {
        const firstChar = String(item.title || "").trim().charAt(0).toUpperCase();
        const letter = firstChar || "#";
        if (!groups[letter]) groups[letter] = [];
        groups[letter].push(item);
      }
      return Object.keys(groups)
        .sort((a, b) => a.localeCompare(b) * dir)
        .map((letter) => ({
          key: `letter:${letter}`,
          label: letter,
          targetKind: undefined as "piprogram" | "signage" | "signage-view" | undefined,
          items: groups[letter],
        }));
    }
    const groups: Record<string, PiProgramItem[]> = {};
    for (const item of sortedItems) {
      const dates = Array.isArray(item.useAt) && item.useAt.length > 0 ? item.useAt : ["permanent"];
      for (const d of dates) {
        if (!groups[d]) groups[d] = [];
        groups[d].push(item);
      }
    }
    const sortedKeys = Object.keys(groups).sort((a, b) => {
      if (a === "permanent") return 1;
      if (b === "permanent") return -1;
      return a.localeCompare(b) * dir;
    });
    return sortedKeys.map((k) => ({
      key: k,
      label: k === "permanent" ? intl.formatMessage({ defaultMessage: "Permanent / No date", description: "Permanent items header" }) : k,
      targetKind: "piprogram" as const,
      items: groups[k],
    }));
  }, [sortedItems, sortBy, sortDir, isSissiSystem, activeSystem.systemKind, intl]);

  const handleOpenOriginalInCanva = async (designId: string) => {
    const url = `https://www.canva.com/design/${encodeURIComponent(designId)}/edit`;
    const opened = await openExternalUrl(url);
    if (opened) {
      notify(intl.formatMessage({ defaultMessage: "Opened original Canva design in new tab.", description: "Notice when opening Canva design" }), "positive");
    } else {
      notify(intl.formatMessage({ defaultMessage: "Could not open Canva design URL.", description: "Notice when opening Canva design fails" }), "warn");
    }
  };

  const handleToggleGroupTarget = (group: { key: string; label: string; targetKind?: "piprogram" | "signage" | "signage-view" }) => {
    if (!group.targetKind) return;
    const isAlreadyTargeted =
      group.targetKind === "piprogram"
        ? activeOverwrite?.targetKind === "piprogram" && activeOverwrite?.targetDate === group.key
        : activeOverwrite?.targetKind === group.targetKind && activeOverwrite?.screenId === group.key;

    if (isAlreadyTargeted) {
      clearOverwriteTarget();
      setActiveOverwriteState(null);
      notify(intl.formatMessage({ defaultMessage: "Cleared publish target.", description: "Notice on clearing group target" }), "info");
      return;
    }

    const target: OverwriteTarget =
      group.targetKind === "piprogram"
        ? {
            targetKind: "piprogram",
            targetDate: group.key,
            useAt: group.key === "permanent" ? null : group.key,
            title: group.label,
            gatewayUrl: activeSystem.gatewayUrl,
          }
        : {
            targetKind: group.targetKind,
            screenId: group.key,
            title: group.label,
            gatewayUrl: activeSystem.gatewayUrl,
          };
    setOverwriteTarget(target);
    setActiveOverwriteState(target);
    notify(
      intl.formatMessage(
        { defaultMessage: "Publish target set: {title}", description: "Notice when setting group publish target" },
        { title: group.label },
      ),
      "positive",
    );
  };

  const handleDropReorder = async (targetItemId: string, playlistKey: string) => {
    if (!draggedItem || draggedItem.playlistKey !== playlistKey || draggedItem.id === targetItemId) {
      setDraggedItem(null);
      setDragOverId(null);
      return;
    }
    const prevItems = items;
    const playlistItems = items.filter((it) => ((Array.isArray(it.useAt) && it.useAt[0]) || it.title || it.id) === playlistKey);
    const fromIdx = playlistItems.findIndex((it) => it.id === draggedItem.id);
    const toIdx = playlistItems.findIndex((it) => it.id === targetItemId);
    if (fromIdx < 0 || toIdx < 0) {
      setDraggedItem(null);
      setDragOverId(null);
      return;
    }
    const reorderedPlaylist = [...playlistItems];
    const [moved] = reorderedPlaylist.splice(fromIdx, 1);
    reorderedPlaylist.splice(toIdx, 0, moved);

    let ptr = 0;
    const nextItems = items.map((it) => {
      const key = (Array.isArray(it.useAt) && it.useAt[0]) || it.title || it.id;
      if (key === playlistKey) {
        return reorderedPlaylist[ptr++];
      }
      return it;
    });
    setItems(nextItems);
    setDraggedItem(null);
    setDragOverId(null);

    const screenId = playlistScreenIds[playlistKey] || playlistKey;
    try {
      await reorderScreenPlaylist(
        screenId,
        reorderedPlaylist.map((it) => it.id),
        { baseUrl: activeSystem.gatewayUrl },
      );
      notify(intl.formatMessage({ defaultMessage: "Playlist order updated.", description: "Notice after drag-drop playlist reorder" }), "positive");
    } catch (err) {
      setItems(prevItems);
      notify(err instanceof Error ? err.message : String(err), "critical");
    }
  };

  const handleToggleOverwrite = (item: PiProgramItem) => {
    if (activeOverwrite?.itemId === item.id) {
      clearOverwriteTarget();
      setActiveOverwriteState(null);
      notify(intl.formatMessage({ defaultMessage: "Cleared overwrite target.", description: "Notice on clearing overwrite target" }), "info");
    } else {
      const target: OverwriteTarget = {
        itemId: item.id,
        title: item.title,
        designId: item.canva?.designId,
        gatewayUrl: activeSystem.gatewayUrl,
        useAt: item.useAt,
      };
      setOverwriteTarget(target);
      setActiveOverwriteState(target);
      notify(intl.formatMessage({ defaultMessage: "Target selected. Next publish will overwrite this item in PiProgram.", description: "Notice when setting overwrite target" }), "positive");
    }
  };

  const handleImportCanvaDesign = async (designId: string, title: string) => {
    try {
      const res = await importCanvaDesignIntoDesign({ designId, title });
      if (res.status === "completed" || res.status === "simulated") {
        notify(intl.formatMessage({ defaultMessage: "Placed Canva design into current design.", description: "Notice on importing Canva design" }), "positive");
      } else {
        notify(intl.formatMessage({ defaultMessage: "Could not place Canva design.", description: "Notice when importing Canva design fails" }), "warn");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), "critical");
    }
  };

  const handleImportOriginalPage = async (item: PiProgramItem) => {
    try {
      const url = getPiProgramOriginalAssetUrl(item, 1, { gatewayUrl: activeSystem.gatewayUrl });
      const res = await importImageUrlIntoDesign({
        url,
        title: `${item.title} (Page 1)`,
      });
      if (res.status === "completed" || res.status === "simulated") {
        notify(intl.formatMessage({ defaultMessage: "Imported slide image to current design.", description: "Notice on importing original slide image" }), "positive");
      } else {
        notify(intl.formatMessage({ defaultMessage: "Could not import image.", description: "Notice when importing image fails" }), "warn");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), "critical");
    }
  };

  const handleDownloadOriginal = (item: PiProgramItem) => {
    const url = getPiProgramOriginalAssetUrl(item, 1, { gatewayUrl: activeSystem.gatewayUrl });
    void openExternalUrl(url);
  };

  const handleTakeOnAir = async (item: PiProgramItem) => {
    const isGraphic = item.kind === "graphic" || item.kind === "atem";
    const movement = itemAtemMovement[item.id] || (isGraphic ? "fly-bottom" : "cut");
    const autoHideMs = itemAtemAutoHide[item.id] ?? 7000;
    const url = getPiProgramOriginalAssetUrl(item, 1, { gatewayUrl: activeSystem.gatewayUrl });
    setAiringItemId(item.id);
    try {
      await requireRightsCheck({ designId: "", previewKey: item.id });
      await pushCanvaGraphic({
        title: item.title,
        imageUrl: url,
        movement,
        autoHideMs,
        keyer: "usk",
        slot: 7,
      });
      notify(
        intl.formatMessage(
          { defaultMessage: "Put \"{title}\" on air with {anim} animation.", description: "Notice when taking graphic on air" },
          { title: item.title, anim: movement }
        ),
        "positive"
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), "critical");
    } finally {
      setAiringItemId(null);
    }
  };

  const handleTakeOffAir = async () => {
    try {
      await setCanvaGraphicOffAir({ keyer: "usk", index: 1 });
      notify(intl.formatMessage({ defaultMessage: "Took graphics off air.", description: "Notice when off air" }), "info");
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), "critical");
    }
  };

  const canTogglePlaylistEnabled = isSissiSystem ? canOperate : activeSystem.systemKind === "sipsi" ? canWrite : false;

  const handleToggleItemEnabled = async (item: PiProgramItem) => {
    if (!canTogglePlaylistEnabled) return;
    const nextEnabled = !item.enabled;
    setTogglingEnabledId(item.id);
    try {
      if (isSissiSystem) {
        const playlistName = item.useAt?.[0] || "";
        const screenId = playlistScreenIds[playlistName] || playlistName;
        await setScreenEntryEnabled(screenId, item.id, nextEnabled, { baseUrl: activeSystem.gatewayUrl });
      } else if (activeSystem.systemKind === "sipsi") {
        await setSipsiLeafletActive({
          baseUrl: activeSystem.gatewayUrl,
          leafletId: item.id,
          isActive: nextEnabled,
        });
      }
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, enabled: nextEnabled } : it)));
      setSelectedThumbItem((prev) => (prev && prev.id === item.id ? { ...prev, enabled: nextEnabled } : prev));
      notify(
        nextEnabled
          ? intl.formatMessage({ defaultMessage: "Enabled \"{title}\".", description: "Notice when item enabled" }, { title: item.title })
          : intl.formatMessage({ defaultMessage: "Disabled \"{title}\".", description: "Notice when item disabled" }, { title: item.title }),
        "positive",
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), "critical");
    } finally {
      setTogglingEnabledId(null);
    }
  };

  const venueOptions = (systems.length > 0 ? systems : [activeSystem]).map((s) => ({
    value: s.id,
    label: s.venue || s.location
      ? intl.formatMessage(
          { defaultMessage: "{name} ({venue})", description: "Venue option label with venue" },
          { name: s.name, venue: s.venue || s.location },
        )
      : s.name,
  }));

  const renderDetailsContent = (item: PiProgramItem) => {
    const hasCanvaId = Boolean(item.canva?.designId && /^[a-zA-Z0-9_-]{3,64}$/.test(item.canva.designId));
    const isGraphic = item.kind === "graphic" || item.kind === "atem";
    const designId = item.canva?.designId;
    return (
      <Rows spacing="1.5u">
        <Columns spacing="1u">
          {hasCanvaId && designId && (
            <Column width="content">
              <Button
                variant="secondary"
                size="small"
                onClick={() => void handleImportCanvaDesign(designId, item.title)}
              >
                {intl.formatMessage({ defaultMessage: "Import Canva Design", description: "Place Canva design into current design" })}
              </Button>
            </Column>
          )}
          <Column width="content">
            <Button
              variant="secondary"
              size="small"
              onClick={() => handleImportOriginalPage(item)}
            >
              {intl.formatMessage({ defaultMessage: "Import", description: "Import PNG page into design" })}
            </Button>
          </Column>
          <Column width="content">
            <Button
              variant="tertiary"
              size="small"
              onClick={() => handleDownloadOriginal(item)}
            >
              {intl.formatMessage({ defaultMessage: "Download", description: "Download original asset" })}
            </Button>
          </Column>
        </Columns>

        {activeSystem.systemKind === "piprogram" && (
          <>
            <Text size="small">
              <strong>
                {intl.formatMessage({ defaultMessage: "ATEM Broadcast & Display Settings", description: "ATEM drawer title" })}
              </strong>
            </Text>

            <Columns spacing="1u">
              <Column>
                <FormField
                  label={intl.formatMessage({ defaultMessage: "Animation style", description: "Animation style label" })}
                  value={itemAtemMovement[item.id] || (isGraphic ? "fly-bottom" : "cut")}
                  control={(props) => (
                    <Select
                      {...props}
                      stretch
                      onChange={(val) => setItemAtemMovement((prev) => ({ ...prev, [item.id]: val }))}
                      options={[
                        { value: "fly-left", label: intl.formatMessage({ defaultMessage: "Fly in from left", description: "Fly left" }) },
                        { value: "fly-right", label: intl.formatMessage({ defaultMessage: "Fly in from right", description: "Fly right" }) },
                        { value: "fly-bottom", label: intl.formatMessage({ defaultMessage: "Fly in from bottom", description: "Fly bottom" }) },
                        { value: "fly-top", label: intl.formatMessage({ defaultMessage: "Fly in from top", description: "Fly top" }) },
                        { value: "zoom", label: intl.formatMessage({ defaultMessage: "Zoom from center", description: "Zoom" }) },
                        { value: "dissolve", label: intl.formatMessage({ defaultMessage: "Dissolve", description: "Dissolve" }) },
                        { value: "cut", label: intl.formatMessage({ defaultMessage: "Cut", description: "Cut" }) },
                      ]}
                    />
                  )}
                />
              </Column>
              <Column>
                <FormField
                  label={intl.formatMessage({ defaultMessage: "Auto-hide", description: "Auto-hide duration label" })}
                  value={String(itemAtemAutoHide[item.id] ?? 7000)}
                  control={(props) => (
                    <Select
                      {...props}
                      stretch
                      onChange={(val) => setItemAtemAutoHide((prev) => ({ ...prev, [item.id]: Number(val) }))}
                      options={[
                        { value: "5000", label: intl.formatMessage({ defaultMessage: "5 seconds", description: "5s option" }) },
                        { value: "7000", label: intl.formatMessage({ defaultMessage: "7 seconds", description: "7s option" }) },
                        { value: "10000", label: intl.formatMessage({ defaultMessage: "10 seconds", description: "10s option" }) },
                        { value: "15000", label: intl.formatMessage({ defaultMessage: "15 seconds", description: "15s option" }) },
                        { value: "0", label: intl.formatMessage({ defaultMessage: "Manual (hold until taken off)", description: "Manual option" }) },
                      ]}
                    />
                  )}
                />
              </Column>
            </Columns>

            <Columns spacing="1u">
              <Column>
                <Button
                  variant="secondary"
                  size="small"
                  stretch
                  loading={airingItemId === item.id}
                  disabled={!canOperate || Boolean(airingItemId)}
                  onClick={() => void handleTakeOnAir(item)}
                >
                  {intl.formatMessage({ defaultMessage: "Take on Air", description: "Take graphic on air" })}
                </Button>
              </Column>
              <Column width="content">
                <Button
                  variant="tertiary"
                  size="small"
                  disabled={!canOperate}
                  onClick={() => void handleTakeOffAir()}
                >
                  {intl.formatMessage({ defaultMessage: "Off Air", description: "Take graphic off air" })}
                </Button>
              </Column>
            </Columns>
          </>
        )}
      </Rows>
    );
  };

  return (
    <Rows spacing="2u">
      {/* Header Banner with Venue Dropdown */}
      <Box padding="1.5u" background="neutralSubtle">
        <Columns spacing="1u" alignY="center">
          <Column width="content">
            <Title size="small">
              {intl.formatMessage({ defaultMessage: "Active", description: "Active systems header" })}
            </Title>
          </Column>
          <Column>
            <Select
              stretch
              value={selectedSystemId}
              onChange={setSelectedSystemId}
              options={venueOptions}
            />
          </Column>
        </Columns>
      </Box>

      {/* Active Overwrite / Target Banner */}
      {activeOverwrite && (
        <Alert tone="warn">
          <Rows spacing="1u">
            <Text size="small">
              <strong>
                {activeOverwrite.itemId
                  ? intl.formatMessage(
                      { defaultMessage: "Active overwrite target: {title}", description: "Banner showing active overwrite target" },
                      { title: activeOverwrite.title },
                    )
                  : activeOverwrite.targetDate
                    ? intl.formatMessage(
                        { defaultMessage: "Targeted Pi date: {title}", description: "Banner showing targeted date" },
                        { title: activeOverwrite.title },
                      )
                    : intl.formatMessage(
                        { defaultMessage: "Targeted playlist: {title}", description: "Banner showing targeted playlist" },
                        { title: activeOverwrite.title },
                      )}
              </strong>
            </Text>
            <Button
              variant="secondary"
              size="small"
              onClick={() => {
                clearOverwriteTarget();
                setActiveOverwriteState(null);
              }}
            >
              {intl.formatMessage({ defaultMessage: "Clear target", description: "Clear active publish target" })}
            </Button>
          </Rows>
        </Alert>
      )}

      {/* Search + Type & Date Filters */}
      <Columns spacing="1u" alignY="end">
        <Column>
          <FormField
            label={intl.formatMessage({ defaultMessage: "Search", description: "Search library items" })}
            value={searchQuery}
            control={(props) => (
              <TextInput
                {...props}
                placeholder={intl.formatMessage({ defaultMessage: "Search by title or ID…", description: "Search placeholder" })}
                onChange={setSearchQuery}
              />
            )}
          />
        </Column>
        <Column width="content">
          <TypeFilterButton
            value={filterType}
            onChange={setFilterType}
            options={[
              { value: "all", label: intl.formatMessage({ defaultMessage: "All items", description: "All items option" }) },
              { value: "canva", label: intl.formatMessage({ defaultMessage: "Canva presentations", description: "Canva items option" }) },
              { value: "graphic", label: intl.formatMessage({ defaultMessage: "ATEM broadcast graphics", description: "ATEM graphics option" }) },
              { value: "media", label: intl.formatMessage({ defaultMessage: "Images & media", description: "Media items option" }) },
              { value: "pptx", label: intl.formatMessage({ defaultMessage: "PowerPoint", description: "PowerPoint items option" }) },
              { value: "hymn", label: intl.formatMessage({ defaultMessage: "Hymns (virret)", description: "Hymns option" }) },
            ]}
          />
        </Column>
        <Column width="content">
          <DateFilterButton value={dateFilter} onChange={setDateFilter} showPermanents showUploadDate />
        </Column>
      </Columns>
      {activeSystem.systemKind === "sipsi" && availableTags.length > 0 && (
        <Select
          stretch
          value={filterTag}
          onChange={setFilterTag}
          options={[
            { value: "all", label: intl.formatMessage({ defaultMessage: "All tags", description: "All tags filter option for SiPSi" }) },
            ...availableTags.map((t) => ({ value: t, label: t })),
          ]}
        />
      )}

      {/* Sort & View Mode Row */}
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
            onChange={(v) => setSortBy(v as "date" | "uploaded" | "type" | "name")}
            options={[
              { value: "date", label: intl.formatMessage({ defaultMessage: "Date", description: "Sort by date" }) },
              { value: "uploaded", label: intl.formatMessage({ defaultMessage: "Upload date", description: "Sort by upload date" }) },
              { value: "type", label: intl.formatMessage({ defaultMessage: "Type", description: "Sort by type" }) },
              { value: "name", label: intl.formatMessage({ defaultMessage: "Name", description: "Sort by name" }) },
            ]}
          />
        </Column>
        <Column width="content">
          <Button
            variant="tertiary"
            size="small"
            ariaLabel={
              sortDir === "asc"
                ? intl.formatMessage({ defaultMessage: "Ascending", description: "Sort ascending" })
                : intl.formatMessage({ defaultMessage: "Descending", description: "Sort descending" })
            }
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
            onClick={() => setViewMode((m) => (m === "cards" ? "thumbnails" : "cards"))}
          >
            {viewMode === "cards"
              ? intl.formatMessage({ defaultMessage: "Thumbs", description: "Switch to thumbnails view" })
              : intl.formatMessage({ defaultMessage: "Cards", description: "Switch to cards view" })}
          </Button>
        </Column>
      </Columns>

      {error && (
        <Alert tone="critical">
          <Rows spacing="1u">
            <Text size="small">{error}</Text>
            <Button variant="secondary" size="small" onClick={() => void loadItems()}>
              {intl.formatMessage({ defaultMessage: "Retry", description: "Retry loading items" })}
            </Button>
          </Rows>
        </Alert>
      )}

      {/* Items list grouped by date */}
      <Rows spacing="2u">
        {groupedItems.length === 0 && !loading && (
          <Text size="small" tone="secondary">
            {intl.formatMessage({ defaultMessage: "No library items found.", description: "Empty library message" })}
          </Text>
        )}

        {groupedItems.map((group) => {
          const isCollapsed = Boolean(collapsedDates[group.key]);
          const chevron = isCollapsed ? "\u25B8" : "\u25BE";
          const isGroupTargeted =
            group.targetKind === "piprogram"
              ? activeOverwrite?.targetKind === "piprogram" && activeOverwrite?.targetDate === group.key
              : Boolean(group.targetKind && activeOverwrite?.targetKind === group.targetKind && activeOverwrite?.screenId === group.key);
          return (
            <Rows key={group.key} spacing="1u">
              <Columns spacing="0.5u" alignY="center">
                <Column>
                  <Button
                    variant="tertiary"
                    size="small"
                    onClick={() => setCollapsedDates((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
                  >
                    {intl.formatMessage(
                      { defaultMessage: "{chevron} {label} ({count})", description: "Collapsible date group header with count" },
                      { chevron, label: group.label, count: group.items.length },
                    )}
                  </Button>
                </Column>
                {group.targetKind && (
                  <Column width="content">
                    <Button
                      variant="secondary"
                      size="small"
                      pressed={isGroupTargeted}
                      onClick={() => handleToggleGroupTarget(group)}
                    >
                      {isGroupTargeted
                        ? intl.formatMessage({ defaultMessage: "Targeted", description: "Group is set as publish target" })
                        : intl.formatMessage({ defaultMessage: "Target", description: "Set group as publish target" })}
                    </Button>
                  </Column>
                )}
              </Columns>
              {!isCollapsed && viewMode === "thumbnails" && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                    gap: "8px",
                  }}
                >
                  {group.items.map((item) => {
                    const hasCanvaId = Boolean(item.canva?.designId && /^[a-zA-Z0-9_-]{3,64}$/.test(item.canva.designId));
                    const isCurrentDesign = Boolean(hasCanvaId && currentDesignId && item.canva?.designId === currentDesignId);
                    const isTargeted = activeOverwrite?.itemId === item.id;
                    const thumbUrl = getPiProgramOriginalAssetUrl(item, 1, { gatewayUrl: activeSystem.gatewayUrl });
                    return (
                      <div
                        key={item.id}
                        role="button"
                        tabIndex={0}
                        draggable={isSissiSystem}
                        onDragStart={() => setDraggedItem({ id: item.id, playlistKey: group.key })}
                        onDragOver={(e) => {
                          if (!isSissiSystem || !draggedItem || draggedItem.playlistKey !== group.key) return;
                          e.preventDefault();
                          if (dragOverId !== item.id) setDragOverId(item.id);
                        }}
                        onDragLeave={() => {
                          if (dragOverId === item.id) setDragOverId(null);
                        }}
                        onDrop={(e) => {
                          if (!isSissiSystem) return;
                          e.preventDefault();
                          void handleDropReorder(item.id, group.key);
                        }}
                        onDragEnd={() => {
                          setDraggedItem(null);
                          setDragOverId(null);
                        }}
                        onClick={() => setSelectedThumbItem(item)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedThumbItem(item);
                          }
                        }}
                        style={{
                          cursor: isSissiSystem ? "grab" : "pointer",
                          borderRadius: "10px",
                          border: dragOverId === item.id
                            ? "2px dashed #7C3AED"
                            : isCurrentDesign
                              ? "2px solid #16a34a"
                              : isTargeted
                                ? "2px solid #dc2626"
                                : "1px solid rgba(0,0,0,0.1)",
                          boxShadow: isCurrentDesign && isTargeted ? "0 0 0 2px #FFFFFF, 0 0 0 4px #dc2626" : undefined,
                          margin: isCurrentDesign && isTargeted ? "2px" : undefined,
                          overflow: "hidden",
                          backgroundColor: "#f3f4f6",
                          padding: "6px",
                          display: "flex",
                          flexDirection: "column",
                          gap: "6px",
                        }}
                      >
                        <div
                          style={{
                            position: "relative",
                            width: "100%",
                            aspectRatio: "16 / 10",
                            borderRadius: 6,
                            backgroundImage: `url(${thumbUrl})`,
                            backgroundSize: "cover",
                            backgroundPosition: "center",
                            backgroundColor: "#e5e7eb",
                          }}
                        >
                          {(isSissiSystem || activeSystem.systemKind === "sipsi") && (
                            <span
                              title={
                                item.enabled
                                  ? intl.formatMessage({ defaultMessage: "Enabled in playlist", description: "Enabled tooltip" })
                                  : intl.formatMessage({ defaultMessage: "Disabled in playlist", description: "Disabled tooltip" })
                              }
                              style={{
                                position: "absolute",
                                top: 4,
                                left: 4,
                                background: item.enabled ? "rgba(22, 163, 74, 0.9)" : "rgba(75, 85, 99, 0.85)",
                                color: "#ffffff",
                                fontSize: "10px",
                                fontWeight: 700,
                                padding: "2px 6px",
                                borderRadius: 4,
                                lineHeight: 1.2,
                              }}
                            >
                              {item.enabled
                                ? intl.formatMessage({ defaultMessage: "●", description: "Enabled dot symbol" })
                                : intl.formatMessage({ defaultMessage: "○", description: "Disabled dot symbol" })}
                            </span>
                          )}
                        </div>
                        <Text size="xsmall" lineClamp={1}>
                          <strong>{item.title}</strong>
                        </Text>
                        <Text size="xsmall" tone="tertiary" lineClamp={1}>
                          {item.kind.toUpperCase()}
                        </Text>
                      </div>
                    );
                  })}
                </div>
              )}

              {!isCollapsed &&
                viewMode === "cards" &&
                group.items.map((item) => {
                  const hasCanvaId = Boolean(item.canva?.designId && /^[a-zA-Z0-9_-]{3,64}$/.test(item.canva.designId));
                  const isCurrentDesign = Boolean(hasCanvaId && currentDesignId && item.canva?.designId === currentDesignId);
                  const isTargeted = activeOverwrite?.itemId === item.id;
                  const isGraphic = item.kind === "graphic" || item.kind === "atem";
                  const thumbUrl = getPiProgramOriginalAssetUrl(item, 1, { gatewayUrl: activeSystem.gatewayUrl });

                  const updatedLabel = item.createdAt ? String(item.createdAt).replace("T", " ").slice(0, 16) : "";

                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedThumbItem(item)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedThumbItem(item);
                        }
                      }}
                      draggable={isSissiSystem}
                      onDragStart={() => setDraggedItem({ id: item.id, playlistKey: group.key })}
                      onDragOver={(e) => {
                        if (!isSissiSystem || !draggedItem || draggedItem.playlistKey !== group.key) return;
                        e.preventDefault();
                        if (dragOverId !== item.id) setDragOverId(item.id);
                      }}
                      onDragLeave={() => {
                        if (dragOverId === item.id) setDragOverId(null);
                      }}
                      onDrop={(e) => {
                        if (!isSissiSystem) return;
                        e.preventDefault();
                        void handleDropReorder(item.id, group.key);
                      }}
                      onDragEnd={() => {
                        setDraggedItem(null);
                        setDragOverId(null);
                      }}
                      style={{
                        cursor: isSissiSystem ? "grab" : "pointer",
                        borderRadius: "10px",
                        border: dragOverId === item.id
                          ? "2px dashed #7C3AED"
                          : isCurrentDesign
                            ? "2px solid #16a34a"
                            : isTargeted
                              ? "2px solid #dc2626"
                              : "1px solid transparent",
                        boxShadow: isCurrentDesign && isTargeted ? "0 0 0 2px #FFFFFF, 0 0 0 4px #dc2626" : undefined,
                        margin: isCurrentDesign && isTargeted ? "2px" : undefined,
                        overflow: "hidden",
                      }}
                    >
                      <Box padding="1.5u" background="neutralSubtle">
                        <Rows spacing="1u">
                          <Columns spacing="1u" alignY="center">
                            <Column width="content">
                              <div
                                style={{
                                  width: 52,
                                  height: 36,
                                  borderRadius: 6,
                                  backgroundImage: `url(${thumbUrl})`,
                                  backgroundSize: "cover",
                                  backgroundPosition: "center",
                                  backgroundColor: "#e5e7eb",
                                  border: "1px solid rgba(0, 0, 0, 0.08)",
                                  flexShrink: 0,
                                }}
                              />
                            </Column>
                            <Column>
                              <Rows spacing="0.5u">
                                <Columns spacing="1u" alignY="center">
                                  <Column>
                                    <Title size="small">{item.title}</Title>
                                  </Column>
                                  <Column width="content">
                                    <Columns spacing="0.5u" alignY="center">
                                      {(isSissiSystem || activeSystem.systemKind === "sipsi") && (
                                        <Column width="content">
                                          <Badge
                                            tone={item.enabled ? "positive" : "contrast"}
                                            text={
                                              item.enabled
                                                ? intl.formatMessage({ defaultMessage: "● Enabled", description: "Enabled in playlist badge" })
                                                : intl.formatMessage({ defaultMessage: "○ Disabled", description: "Disabled in playlist badge" })
                                            }
                                          />
                                        </Column>
                                      )}
                                      <Column width="content">
                                        {isGraphic ? (
                                          <Badge
                                            tone="positive"
                                            text={intl.formatMessage({ defaultMessage: "ATEM GRAPHIC", description: "ATEM graphic badge" })}
                                          />
                                        ) : (
                                          <Badge
                                            tone={hasCanvaId ? "positive" : "contrast"}
                                            text={item.kind.toUpperCase()}
                                          />
                                        )}
                                      </Column>
                                    </Columns>
                                  </Column>
                                </Columns>
                                <Text size="xsmall" tone="tertiary">
                                  {intl.formatMessage(
                                    { defaultMessage: "ID: {id}{pages}{steps}{updated}", description: "Item metadata summary" },
                                    {
                                      id: item.id,
                                      pages: item.canva?.pageCount ? ` • ${intl.formatMessage({ defaultMessage: "{count, plural, one {# page} other {# pages}}", description: "Page count suffix" }, { count: item.canva.pageCount })}` : "",
                                      steps: activeSystem.systemKind === "piprogram" && item.steps?.length ? ` • ${item.steps.length} ${intl.formatMessage({ defaultMessage: "steps", description: "steps count suffix" })}` : "",
                                      updated: isSissiSystem && updatedLabel ? ` • ${intl.formatMessage({ defaultMessage: "Updated: {time}", description: "Last updated timestamp" }, { time: updatedLabel })}` : "",
                                    },
                                  )}
                                </Text>
                                {item.tags && item.tags.length > 0 && (
                                  <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
                                    {item.tags.map((tag) => (
                                      <Badge key={tag} tone="info" text={tag} />
                                    ))}
                                  </div>
                                )}
                              </Rows>
                            </Column>
                          </Columns>

                    <div onClick={(e) => e.stopPropagation()}>
                      <Columns spacing="1u" alignY="center">
                        {(isSissiSystem || activeSystem.systemKind === "sipsi") && (
                          <Column>
                            <Button
                              variant="secondary"
                              size="small"
                              stretch
                              loading={togglingEnabledId === item.id}
                              disabled={!canTogglePlaylistEnabled || Boolean(togglingEnabledId)}
                              onClick={() => void handleToggleItemEnabled(item)}
                            >
                              {item.enabled
                                ? intl.formatMessage({ defaultMessage: "Disable", description: "Disable item in playlist" })
                                : intl.formatMessage({ defaultMessage: "Enable", description: "Enable item in playlist" })}
                            </Button>
                          </Column>
                        )}
                        <Column>
                          <Button
                            variant="secondary"
                            size="small"
                            stretch
                            onClick={() => handleToggleOverwrite(item)}
                          >
                            {isTargeted
                              ? intl.formatMessage({ defaultMessage: "Cancel overwrite", description: "Cancel overwrite" })
                              : intl.formatMessage({ defaultMessage: "Overwrite", description: "Set item as overwrite target" })}
                          </Button>
                        </Column>
                      </Columns>
                    </div>
                  </Rows>
                      </Box>
                    </div>
                  );
                })}
            </Rows>
          );
        })}
      </Rows>

      {/* Thumbnail Item Dialog */}
      {selectedThumbItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={selectedThumbItem.title}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 3000,
            backgroundColor: "rgba(0, 0, 0, 0.45)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "12px",
          }}
          onClick={() => setSelectedThumbItem(null)}
        >
          <div
            style={{
              width: "100%",
              maxWidth: "336px",
              maxHeight: "90vh",
              overflowY: "auto",
              borderRadius: "12px",
              boxShadow: "0 16px 40px rgba(0, 0, 0, 0.25)",
              padding: "14px",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <Box background="surface" borderRadius="standard">
            <Rows spacing="1.5u">
              <Columns spacing="1u" alignY="center">
                <Column>
                  <Title size="small">{selectedThumbItem.title}</Title>
                </Column>
                <Column width="content">
                  <Button variant="tertiary" size="small" onClick={() => setSelectedThumbItem(null)}>
                    {intl.formatMessage({ defaultMessage: "Close", description: "Close thumbnail dialog" })}
                  </Button>
                </Column>
              </Columns>

              <div
                style={{
                  width: "100%",
                  aspectRatio: "16 / 9",
                  borderRadius: 8,
                  backgroundImage: `url(${getPiProgramOriginalAssetUrl(selectedThumbItem, 1, { gatewayUrl: activeSystem.gatewayUrl })})`,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                  backgroundColor: "#e5e7eb",
                }}
              />

              <Rows spacing="1u">
                <Text size="xsmall" tone="secondary">
                  {intl.formatMessage({ defaultMessage: "ID: {id}", description: "Item ID in detail dialog" }, { id: selectedThumbItem.id })}
                </Text>
                {selectedThumbItem.creator && (
                  <Text size="xsmall" tone="secondary">
                    {intl.formatMessage({ defaultMessage: "Creator: {creator}", description: "Item creator in detail dialog" }, { creator: selectedThumbItem.creator })}
                  </Text>
                )}
                {selectedThumbItem.createdAt && (
                  <Text size="xsmall" tone="secondary">
                    {intl.formatMessage(
                      { defaultMessage: "Uploaded: {date}", description: "Item upload date in detail dialog" },
                      { date: String(selectedThumbItem.createdAt).replace("T", " ").slice(0, 16) },
                    )}
                  </Text>
                )}
                {Array.isArray(selectedThumbItem.useAt) && selectedThumbItem.useAt.length > 0 && (
                  <Text size="xsmall" tone="secondary">
                    {intl.formatMessage(
                      { defaultMessage: "Usage: {dates}", description: "Item usage dates in detail dialog" },
                      { dates: selectedThumbItem.useAt.join(", ") },
                    )}
                  </Text>
                )}
                {(selectedThumbItem.canva?.pageCount || selectedThumbItem.steps?.length) && (
                  <Text size="xsmall" tone="secondary">
                    {intl.formatMessage(
                      { defaultMessage: "Pages / steps: {count}", description: "Page or step count in detail dialog" },
                      { count: selectedThumbItem.canva?.pageCount || selectedThumbItem.steps?.length || 0 },
                    )}
                  </Text>
                )}
              </Rows>

              {selectedThumbItem.tags && selectedThumbItem.tags.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                  {selectedThumbItem.tags.map((tag) => (
                    <Badge key={tag} tone="info" text={tag} />
                  ))}
                </div>
              )}

              {selectedThumbItem.canva?.designId && /^[a-zA-Z0-9_-]{3,64}$/.test(selectedThumbItem.canva.designId) && (
                <Text size="xsmall" tone="secondary">
                  {intl.formatMessage({
                    defaultMessage: "This asset was created from Canva Design.",
                    description: "Canva Design origin note in PiProgram detail dialog",
                  })}
                </Text>
              )}

              <Columns spacing="1u">
                {(isSissiSystem || activeSystem.systemKind === "sipsi") && (
                  <Column>
                    <Button
                      variant="secondary"
                      size="small"
                      stretch
                      loading={togglingEnabledId === selectedThumbItem.id}
                      disabled={!canTogglePlaylistEnabled || Boolean(togglingEnabledId)}
                      onClick={() => void handleToggleItemEnabled(selectedThumbItem)}
                    >
                      {selectedThumbItem.enabled
                        ? intl.formatMessage({ defaultMessage: "Disable", description: "Disable item in playlist" })
                        : intl.formatMessage({ defaultMessage: "Enable", description: "Enable item in playlist" })}
                    </Button>
                  </Column>
                )}
                {(() => {
                  const canvaDesignId = selectedThumbItem.canva?.designId;
                  if (!canvaDesignId || !/^[a-zA-Z0-9_-]{3,64}$/.test(canvaDesignId)) return null;
                  return (
                    <Column>
                      <Button
                        variant="secondary"
                        size="small"
                        stretch
                        onClick={() => handleOpenOriginalInCanva(canvaDesignId)}
                      >
                        {intl.formatMessage({ defaultMessage: "Open Canva Design", description: "Open original design in Canva" })}
                      </Button>
                    </Column>
                  );
                })()}
                <Column>
                  <Button
                    variant="secondary"
                    size="small"
                    stretch
                    onClick={() => handleToggleOverwrite(selectedThumbItem)}
                  >
                    {activeOverwrite?.itemId === selectedThumbItem.id
                      ? intl.formatMessage({ defaultMessage: "Cancel overwrite", description: "Cancel overwrite" })
                      : intl.formatMessage({ defaultMessage: "Overwrite", description: "Set item as overwrite target" })}
                  </Button>
                </Column>
              </Columns>

              {renderDetailsContent(selectedThumbItem)}
            </Rows>
            </Box>
          </div>
        </div>
      )}
    </Rows>
  );
}
