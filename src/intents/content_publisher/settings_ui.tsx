import { useCallback, useEffect, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { Alert, Badge, Box, Button, Checkbox, Columns, Column, DateInput, FormField, Rows, Select, Text, TextInput, Title } from "@canva/app-ui-kit";
import type { DateObj } from "@canva/app-ui-kit";
import type { OutputType, RenderSettingsUiRequest, SettingsUiContext } from "@canva/intents/content";
import { CONFIG } from "../../config.mjs";
import { loadAccount, signIn, signOut, SignInRequiredError } from "../../services/auth.mjs";
import type { Account } from "../../services/auth.mjs";
import { loadConnectionSummary } from "../../services/connection-status.mjs";
import type { ConnectionItem } from "../../services/connection-status.mjs";
import { ConnectionIndicator } from "../../app/connection_indicator";
import { SettingsForm } from "../../app/settings_form";
import { decodeDesignIdFromToken, readCachedDesignPageText } from "../../services/canva-sdk.mjs";
import type { DesignPageText } from "../../services/canva-sdk.mjs";
import { clearOverwriteTarget, getOverwriteTarget } from "../../services/gateway-api.mjs";
import type { OverwriteTarget } from "../../services/gateway-api.mjs";
import { listDiscoveredExportTargets, listValopankkiInstances } from "../../services/pi-discovery.mjs";
import type { DiscoveredExportTarget, ValopankkiInstance } from "../../services/pi-discovery.d.mts";
import { createValopankkiCollection, listValopankkiCollections, getTrackedDesignAssets } from "../../services/valopankki-api.mjs";
import type { TrackedDesignAsset, ValopankkiCollection } from "../../services/valopankki-api.d.mts";
import { listScreens, listViews } from "../../services/signage-api.mjs";
import { listSipsiTags } from "../../services/sipsi-api.mjs";
import { decodePublishRef, encodePublishRef, targetById, validatePublishSettings } from "../publish-targets.mjs";
import type { PublishSettingsData, SignageSettings } from "../publish-targets.mjs";
import {
  rightsFingerprint,
  isRightsPassedFor,
  isRightsStale,
  readRightsPreviewKey,
  runRightsCheck,
  subscribeRightsPreviewKey,
} from "../../services/rights-check.mjs";
import type { RightsCheckResult } from "../../services/rights-check.d.mts";
import { SignageFields } from "./signage_fields";
import { ViewFields } from "./view_fields";
import { GraphicsFields } from "./graphics_fields";
import { GoLiveFields } from "./go_live_fields";
import {
  isScreenNotFoundPayload,
  isSignageTarget,
  mergeSignageSettings,
  notifyDraftAuthChanged,
  screenListFailed,
  screenListInitialState,
  screenListLoaded,
} from "./signage-publisher.mjs";
import type { ScreenListState } from "./signage-publisher.mjs";

const toIso = (d?: DateObj) => (d ? `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}` : "");
const fromIso = (s?: string): DateObj | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  return m ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) } : undefined;
};

function extractSelectionTitle(outputType: OutputType | undefined): string {
  for (const slot of outputType?.mediaSlots ?? []) {
    for (const sel of slot.selection ?? []) {
      for (const meta of sel.selectionMetadata ?? []) {
        if (meta.type === "design" && typeof meta.title === "string") {
          const trimmed = meta.title.trim();
          if (trimmed) return trimmed;
        }
      }
    }
  }
  return "";
}

function extractSelectionDesignId(outputType: OutputType | undefined): string {
  for (const slot of outputType?.mediaSlots ?? []) {
    for (const sel of slot.selection ?? []) {
      for (const meta of sel.selectionMetadata ?? []) {
        if (meta.type === "design" && typeof meta.designToken === "string") {
          const did = decodeDesignIdFromToken(meta.designToken);
          if (did) return did;
        }
      }
    }
  }
  return "";
}

/**
 * Publish settings: a name and either signage options (screen, enable now, seconds) or the date /
 * permanent-asset fields for the Pi targets.
 */
/** Picker value that opens the "+ Add new collection" form instead of selecting a collection. */
const NEW_COLLECTION = "__new_collection__";

export function SettingsUi({ invocationContext, updatePublishSettings, registerOnContextChange }: RenderSettingsUiRequest) {
  const intl = useIntl();
  const [settings, setSettings] = useState<PublishSettingsData>(() => ({
    ...decodePublishRef(invocationContext.publishRef),
    targetId: invocationContext.outputType?.id,
  }));
  const [publishError, setPublishError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [screenList, setScreenList] = useState<ScreenListState>(screenListInitialState);
  const [account, setAccount] = useState<Account>({ state: "off", name: "", rights: [], canWrite: true, canOperate: true });
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [designTitle, setDesignTitle] = useState<string>(() => extractSelectionTitle(invocationContext.outputType));
  const [designId, setDesignId] = useState<string>(() => extractSelectionDesignId(invocationContext.outputType));
  const [overwriteTarget, setOverwriteTargetState] = useState<OverwriteTarget | null>(() => getOverwriteTarget());
  // Content Publisher may not read the live design (Canva refuses openDesign here). It uses the cache the
  // Design Editor panel writes.
  const [designPageText] = useState<DesignPageText | null>(() => readCachedDesignPageText());
  // rights check gate: every export target needs a passed check for the current design (see services/rights-check.mjs).
  const [previewKey, setPreviewKey] = useState<string>(() => readRightsPreviewKey());
  const [rightsResult, setRightsResult] = useState<RightsCheckResult | null>(null);
  const [rightsRunning, setRightsRunning] = useState<boolean>(false);
  useEffect(() => subscribeRightsPreviewKey(setPreviewKey), []);
  const [discoveredTargets, setDiscoveredTargets] = useState<DiscoveredExportTarget[]>([]);
  const [valopankkiInstances, setValopankkiInstances] = useState<ValopankkiInstance[]>([]);
  const [valopankkiCollections, setValopankkiCollections] = useState<ValopankkiCollection[]>([]);
  const [trackedValopankkiAssets, setTrackedValopankkiAssets] = useState<TrackedDesignAsset[]>([]);
  const [sipsiSuggestedTags, setSipsiSuggestedTags] = useState<string[]>([]);
  const [newCollectionOpen, setNewCollectionOpen] = useState<boolean>(false);
  const [newCollectionName, setNewCollectionName] = useState<string>("");
  const [newCollectionPrivate, setNewCollectionPrivate] = useState<boolean>(false);
  const [creatingCollection, setCreatingCollection] = useState<boolean>(false);
  const [collectionError, setCollectionError] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState<string>("");
  const [showAllTags, setShowAllTags] = useState<boolean>(false);
  const [connections, setConnections] = useState<ConnectionItem[]>([
    { key: "pi", symbol: "🖥", label: intl.formatMessage({ defaultMessage: "Pi Library", description: "Connection label for Pi Library" }), count: 0, connected: false },
    { key: "screens", symbol: "📺", label: intl.formatMessage({ defaultMessage: "Info screens (Sissi)", description: "Connection label for Sissi info screens" }), count: 0, connected: false },
    { key: "views", symbol: "🌐", label: intl.formatMessage({ defaultMessage: "Web views (Sissi)", description: "Connection label for Sissi web views" }), count: 0, connected: false },
    { key: "print", symbol: "🖨", label: intl.formatMessage({ defaultMessage: "Print service (SiPSi)", description: "Connection label for SiPSi print service" }), count: 0, connected: false },
  ]);

  const refreshDiscovery = useCallback(() => {
    void listDiscoveredExportTargets()
      .then((list) => setDiscoveredTargets(list))
      .catch(() => {});
    void loadConnectionSummary({ intent: "publish" })
      .then((items) => setConnections(items))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshDiscovery();
  }, [refreshDiscovery]);

  const signageUrl = CONFIG.signageUrl;
  const target = targetById(settings.targetId, { signageUrl, discoveredTargets });
  const isSignage = isSignageTarget(target);
  const isView = target?.kind === "signage-view";
  const isPrint = target?.kind === "print" || target?.category === "print";
  const isValopankki = target?.kind === "valopankki";
  const isGraphics = target?.id === "pigraphics-stream";

  useEffect(() => {
    if (!isPrint || !target?.ingestUrl) return;
    void listSipsiTags({ baseUrl: target.ingestUrl })
      .then((list) => setSipsiSuggestedTags(list))
      .catch(() => setSipsiSuggestedTags([]));
  }, [isPrint, target?.ingestUrl]);

  useEffect(() => {
    if (!isValopankki) return;
    void listValopankkiInstances()
      .then((list) => setValopankkiInstances(list))
      .catch(() => {});
  }, [isValopankki]);

  useEffect(() => {
    if (!isValopankki) return;
    const url = settings.valopankki?.valopankkiUrl || valopankkiInstances[0]?.endpoint_url || CONFIG.valopankkiUrl;
    void listValopankkiCollections({ valopankkiUrl: url })
      .then((cols) => {
        setValopankkiCollections(cols);
        if (cols.length > 0 && !settings.valopankki?.collectionId) {
          const defaultPrivate =
            cols.find((c) => c.isDefault && (c.isPrivate || c.type === "personal" || c.type === "private")) ||
            cols.find((c) => c.isPrivate || c.type === "personal" || c.type === "private") ||
            cols[0];
          const isPriv = Boolean(defaultPrivate.isPrivate || defaultPrivate.type === "personal" || defaultPrivate.type === "private");
          setSettings((prev) =>
            prev.valopankki?.collectionId
              ? prev
              : {
                  ...prev,
                  valopankki: {
                    ...prev.valopankki,
                    collectionId: defaultPrivate.id,
                    isPrivate: isPriv,
                  },
                },
          );
        }
      })
      .catch(() => setValopankkiCollections([]));
  }, [isValopankki, settings.valopankki?.valopankkiUrl, settings.valopankki?.collectionId, valopankkiInstances]);

  useEffect(() => {
    if (!isValopankki) return;
    const tracked = getTrackedDesignAssets(designId || "");
    setTrackedValopankkiAssets(tracked);
    if (tracked.length > 0) {
      const ids = tracked.map((a) => a.id);
      setSettings((prev) => ({
        ...prev,
        valopankki: { ...prev.valopankki, usedAssetIds: ids },
      }));
    }
  }, [isValopankki, designId]);

  const refreshAccount = useCallback(async () => {
    const acc = await loadAccount();
    setAccount(acc);
  }, []);

  useEffect(() => {
    void refreshAccount();
  }, [refreshAccount]);

  useEffect(() => {
    const fallbackTitle = (designTitle || designPageText?.heading || "").slice(0, 120);
    const fallbackBody = (designPageText?.bodyText || designPageText?.fullText || "").slice(0, 500);
    if (!fallbackTitle && !fallbackBody) return;
    setSettings((prev) => {
      let next = prev;
      if (!prev.name && fallbackTitle) {
        next = { ...next, name: fallbackTitle };
      }
      if (isView) {
        const signage: Partial<SignageSettings> = next.signage ?? {};
        const patch: Partial<SignageSettings> = {};
        if (!signage.title && (designPageText?.heading || designTitle)) {
          patch.title = (designPageText?.heading || designTitle).slice(0, 120);
        }
        if (!signage.text && fallbackBody) {
          patch.text = fallbackBody;
        }
        if (Object.keys(patch).length > 0) {
          next = mergeSignageSettings(next, patch);
        }
      }
      return next;
    });
  }, [designTitle, designPageText, isView]);

  const loadScreens = useCallback(async () => {
    setScreenList(screenListInitialState());
    try {
      // Use the instance the selected target belongs to, not the primary signage URL.
      const baseUrl = target?.signageBaseUrl || undefined;
      const screens = isView ? await listViews({ baseUrl }) : await listScreens({ baseUrl });
      setScreenList(screenListLoaded(screens));
    } catch (err) {
      setScreenList(screenListFailed(err));
    }
  }, [isView, target?.signageBaseUrl]);

  useEffect(() => {
    if (isSignage) void loadScreens();
  }, [isSignage, loadScreens]);

  useEffect(
    () =>
      registerOnContextChange({
        onContextChange: (context: SettingsUiContext) => {
          if (context.reason === "publish_settings") {
            const nextTitle = extractSelectionTitle(context.outputType);
            if (nextTitle) setDesignTitle(nextTitle);
            const nextDid = extractSelectionDesignId(context.outputType);
            if (nextDid) setDesignId(nextDid);
            setSettings((prev) => ({
              ...prev,
              targetId: context.outputType.id,
              ...(nextDid ? { designId: nextDid } : {}),
              signage: prev.targetId !== context.outputType.id && prev.signage
                ? { ...prev.signage, screenId: "" }
                : prev.signage,
            }));
          } else if (context.reason === "publish_error") {
            const payload = context.error.appDefinedPayload ?? "";
            setPublishError(payload);
            if (isSignage && isScreenNotFoundPayload(payload)) void loadScreens();
          } else {
            setPublishError(null);
          }
        },
      }),
    [registerOnContextChange, isSignage, loadScreens],
  );

  useEffect(() => {
    if (overwriteTarget) {
      setSettings((prev) => {
        if (overwriteTarget.itemId) {
          return {
            ...prev,
            overwriteItemId: overwriteTarget.itemId,
            ...(designId ? { designId } : overwriteTarget.designId ? { designId: overwriteTarget.designId } : {}),
            name: prev.name || overwriteTarget.title,
          };
        }
        const next: typeof prev = { ...prev };
        if (designId && !next.designId) {
          next.designId = designId;
        }
        if (overwriteTarget.targetDate) {
          if (overwriteTarget.targetDate === "permanent") {
            next.permanent = true;
            next.usage = undefined;
          } else if (/^\d{4}-\d{2}-\d{2}/.test(overwriteTarget.targetDate)) {
            next.permanent = false;
            next.usage = { ...prev.usage, from: overwriteTarget.targetDate.slice(0, 10) };
          }
        }
        if (overwriteTarget.collectionId) {
          const col = valopankkiCollections.find((c) => c.id === overwriteTarget.collectionId);
          const colIsPrivate = Boolean(col?.isPrivate || col?.type === "personal" || col?.type === "private");
          next.valopankki = {
            ...prev.valopankki,
            collectionId: overwriteTarget.collectionId,
            ...(col ? { isPrivate: colIsPrivate } : {}),
          };
        }
        if (overwriteTarget.screenId) {
          next.signage = { ...prev.signage, screenId: overwriteTarget.screenId };
        }
        return next;
      });
    } else if (designId && !settings.designId) {
      setSettings((prev) => ({ ...prev, designId }));
    }
  }, [overwriteTarget, designId, settings.designId, valopankkiCollections]);

  const { validityState, errors } = validatePublishSettings(settings, { signageUrl, discoveredTargets });
  const needsSignIn = account.state === "signed-out";
  // A check only counts for the design it ran on; changed slides or another design make it stale.
  const rightsFp = rightsFingerprint({ designId: designId || "", previewKey });
  const rightsOk = isRightsPassedFor(rightsResult, rightsFp);
  const rightsStale = isRightsStale(rightsResult, rightsFp);
  const rightsFpRef = useRef(rightsFp);
  rightsFpRef.current = rightsFp;
  const effectiveValidity =
    needsSignIn || account.state === "no-access"
      ? "invalid_authentication_required"
      : validityState === "valid" && !rightsOk
        ? "invalid_missing_required_fields"
        : validityState;
  useEffect(() => {
    // The publish settings carry the check record, so the publish step can refuse an export without a passed check.
    const withRights = { ...settings, rights: { passed: rightsOk, fingerprint: rightsFp } } as PublishSettingsData;
    updatePublishSettings({ publishRef: encodePublishRef(withRights), validityState: effectiveValidity });
  }, [settings, effectiveValidity, updatePublishSettings, rightsOk, rightsFp]);

  const runRights = async () => {
    const fp = rightsFp;
    setRightsRunning(true);
    const result = await runRightsCheck({ designId: designId || "", previewKey });
    // Ignore an answer for a design that has since changed.
    if (rightsFpRef.current === fp) setRightsResult(result);
    setRightsRunning(false);
  };

  const onSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    setPublishError(null);
    try {
      const done = await signIn();
      if (!done) {
        setAuthError(intl.formatMessage({ defaultMessage: "Sign-in was cancelled.", description: "Notice when the person closes the sign-in window" }));
      }
      await refreshAccount();
      if (isSignage) await loadScreens();
      notifyDraftAuthChanged();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setSigningIn(false);
    }
  };

  const onSignOut = async () => {
    setAuthError(null);
    setPublishError(null);
    try {
      await signOut();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
    }
    await refreshAccount();
    if (isSignage) await loadScreens();
    notifyDraftAuthChanged();
  };

  const update = (patch: PublishSettingsData) => {
    setTouched(true);
    setSettings((prev) => ({ ...prev, ...patch }));
  };
  const updateSignage = (patch: Partial<SignageSettings>) => {
    setTouched(true);
    setSettings((prev) => mergeSignageSettings(prev, patch));
  };
  const showErrors = touched || publishError != null;

  const bottomBar = (
    <Box paddingTop="1u">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "6px",
        }}
      >
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
          {showSettings ? (
            <Button variant="tertiary" size="small" onClick={() => setShowSettings(false)}>
              {intl.formatMessage({ defaultMessage: "Close", description: "Close settings" })}
            </Button>
          ) : (
            <Button
              variant="tertiary"
              size="small"
              ariaLabel={intl.formatMessage({ defaultMessage: "Settings", description: "Open settings" })}
              icon={() => (
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 0 1 0 4h-.09c-.658.003-1.25.396-1.51 1Z" />
                </svg>
              )}
              onClick={() => setShowSettings(true)}
            />
          )}
        </div>
        <div style={{ marginLeft: "auto", flexShrink: 0 }}>
          <ConnectionIndicator
            connections={connections}
            placement="bottom-left"
            account={account}
            signingIn={signingIn}
            signInLabel={CONFIG.signInLabel}
            onSignIn={() => void onSignIn()}
            onSignOut={() => void onSignOut()}
          />
        </div>
      </div>
    </Box>
  );

  if (needsSignIn) {
    return (
      <Rows spacing="2u">
        {authError && (
          <Alert tone="critical" onDismiss={() => setAuthError(null)}>
            {authError}
          </Alert>
        )}
        <Box background="neutralSubtle" borderRadius="large" padding="2u">
          <Rows spacing="1.5u">
            <Title size="small">
              {intl.formatMessage({ defaultMessage: "Sign in to publish", description: "Heading shown in publish settings before OIDC login" })}
            </Title>
            <Text size="small" tone="secondary">
              {intl.formatMessage({
                defaultMessage: "Publishing to parish systems requires signing in with your church account (Tunnus).",
                description: "Explanation shown in publish settings before OIDC login",
              })}
            </Text>
            <Button variant="primary" stretch loading={signingIn} disabled={signingIn} onClick={() => void onSignIn()}>
              {CONFIG.signInLabel || intl.formatMessage({ defaultMessage: "Sign in with Tunnus", description: "Sign in button in publish settings" })}
            </Button>
          </Rows>
        </Box>

        <Button variant="secondary" stretch onClick={() => setShowSettings((prev) => !prev)}>
          {showSettings
            ? intl.formatMessage({ defaultMessage: "Close settings", description: "Close discovery settings before login" })
            : intl.formatMessage({ defaultMessage: "Settings", description: "Open discovery settings before login" })}
        </Button>

        {showSettings && (
          <Box background="neutralSubtle" borderRadius="large" padding="1.5u">
            <SettingsForm
              onClose={() => setShowSettings(false)}
              onSaved={() => {
                refreshDiscovery();
              }}
            />
          </Box>
        )}
      </Rows>
    );
  }

  const targetBadgeText = isSignage
    ? (isView
      ? intl.formatMessage({ defaultMessage: "Websites (Sissi)", description: "Badge naming the Sissi web-view target" })
      : intl.formatMessage({ defaultMessage: "Info screens (Sissi)", description: "Badge naming the Sissi physical-screen target" }))
    : isPrint
      ? intl.formatMessage({ defaultMessage: "Print (SiPSi)", description: "Badge naming the SiPSi print target" })
      : isValopankki
        ? intl.formatMessage({ defaultMessage: "Media library", description: "Badge naming the Valopankki media library target" })
        : intl.formatMessage({ defaultMessage: "Pi gateway", description: "Badge naming where the slides go" });

  const isOverwriting = Boolean(overwriteTarget?.itemId);
  const isTargetDate = Boolean(!overwriteTarget?.itemId && overwriteTarget?.targetDate);
  const isTargetCollection = Boolean(!overwriteTarget?.itemId && overwriteTarget?.collectionId);

  const overwriteTooltip = overwriteTarget?.itemId
    ? intl.formatMessage(
        {
          defaultMessage: "Overwriting {title} (ID: {id}). Click to cancel overwrite.",
          description: "Tooltip on the overwrite icon showing target object ID",
        },
        { title: overwriteTarget.title || overwriteTarget.itemId || "", id: overwriteTarget.itemId || "—" },
      )
    : "";

  const targetDateTooltip = isTargetDate && overwriteTarget?.targetDate
    ? intl.formatMessage(
        {
          defaultMessage: "Targeted usage date: {title}. Click to clear target.",
          description: "Tooltip on the usage date target icon",
        },
        { title: overwriteTarget.title || overwriteTarget.targetDate },
      )
    : "";

  const targetCollectionTooltip = isTargetCollection && overwriteTarget?.collectionId
    ? intl.formatMessage(
        {
          defaultMessage: "Targeted collection: {title} (ID: {id}). Click to clear target.",
          description: "Tooltip on the collection target icon",
        },
        { title: overwriteTarget.title || overwriteTarget.collectionId, id: overwriteTarget.collectionId },
      )
    : "";

  const targetCrosshairIcon = () => (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="2" />
      <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
    </svg>
  );

  const clearOverwrite = () => {
    clearOverwriteTarget();
    setOverwriteTargetState(null);
    setSettings((prev) => {
      const next = { ...prev };
      delete next.overwriteItemId;
      return next;
    });
  };

  return (
    <Rows spacing="2u">
      {account.state === "no-access" && !isSignage && (
        <Alert tone="warn">
          {intl.formatMessage({ defaultMessage: "Your account has no access to this app. Ask the church admin to add you to a group.", description: "Shown when the signed-in person has no rights" })}
        </Alert>
      )}
      {authError && (
        <Alert tone="critical" onDismiss={() => setAuthError(null)}>
          {authError}
        </Alert>
      )}

      {isValopankki && (
        <div style={{ position: "relative" }}>
          <div
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              zIndex: 1,
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            {isTargetCollection && (
              <span title={targetCollectionTooltip} style={{ display: "inline-flex" }}>
                <Button
                  variant="tertiary"
                  size="small"
                  ariaLabel={targetCollectionTooltip}
                  onClick={clearOverwrite}
                  icon={targetCrosshairIcon}
                />
              </span>
            )}
            <Badge tone="info" text={targetBadgeText} />
          </div>
          <FormField
            label={intl.formatMessage({ defaultMessage: "Collection", description: "Target Valopankki collection selector" })}
            value={settings.valopankki?.collectionId ?? ""}
            error={showErrors && errors.includes("collectionId")}
            control={(props) => (
              <Select
                {...props}
                stretch
                disabled={isOverwriting}
                onChange={(collectionId) => {
                  if (collectionId === NEW_COLLECTION) {
                    setNewCollectionOpen(true);
                    setCollectionError(null);
                    return;
                  }
                  const col = valopankkiCollections.find((c) => c.id === collectionId);
                  const colIsPrivate = Boolean(col?.isPrivate || col?.type === "personal" || col?.type === "private");
                  update({
                    valopankki: {
                      ...settings.valopankki,
                      collectionId: collectionId || undefined,
                      isPrivate: colIsPrivate,
                    },
                  });
                }}
                options={[
                  ...valopankkiCollections.map((c) => ({
                    value: c.id,
                    label:
                      c.isPrivate || c.type === "personal" || c.type === "private"
                        ? intl.formatMessage(
                            { defaultMessage: "{name} (private)", description: "Private Valopankki collection label suffix" },
                            { name: c.name },
                          )
                        : c.name,
                  })),
                  { value: NEW_COLLECTION, label: intl.formatMessage({ defaultMessage: "+ Add new collection", description: "Valopankki collection picker option that creates a collection" }) },
                ]}
              />
            )}
          />
          {newCollectionOpen && (
            <Rows spacing="1u">
              <FormField
                label={intl.formatMessage({ defaultMessage: "New collection name", description: "Name prompt for a new Valopankki collection" })}
                value={newCollectionName}
                control={(props) => <TextInput {...props} value={newCollectionName} onChange={setNewCollectionName} />}
              />
              <Checkbox
                label={intl.formatMessage({ defaultMessage: "Private: only I can see and use this collection", description: "Toggle that makes a new Valopankki collection private to the signed-in person" })}
                checked={newCollectionPrivate}
                onChange={(_, checked) => setNewCollectionPrivate(checked)}
              />
              {collectionError && (
                <Alert tone="critical" onDismiss={() => setCollectionError(null)}>
                  {collectionError}
                </Alert>
              )}
              <Columns spacing="1u">
                <Column>
                  <Button
                    variant="primary"
                    stretch
                    loading={creatingCollection}
                    disabled={creatingCollection || newCollectionName.trim().length === 0}
                    onClick={() => {
                      const url = settings.valopankki?.valopankkiUrl || valopankkiInstances[0]?.endpoint_url || CONFIG.valopankkiUrl;
                      setCreatingCollection(true);
                      setCollectionError(null);
                      const create = () => createValopankkiCollection({ name: newCollectionName, isPrivate: newCollectionPrivate, valopankkiUrl: url });
                      // No Tunnus token yet: sign in once, then create again.
                      const attempt = async () => {
                        try {
                          return await create();
                        } catch (err) {
                          if (err instanceof SignInRequiredError) {
                            await signIn();
                            return create();
                          }
                          throw err;
                        }
                      };
                      void attempt()
                        .then((col) => {
                          setValopankkiCollections((prev) => (prev.some((c) => c.id === col.id) ? prev : [...prev, col]));
                          update({
                            valopankki: {
                              ...settings.valopankki,
                              collectionId: col.id,
                              isPrivate: Boolean(col.isPrivate ?? newCollectionPrivate),
                            },
                          });
                          setNewCollectionName("");
                          setNewCollectionPrivate(false);
                          setNewCollectionOpen(false);
                        })
                        .catch((err) => setCollectionError(err instanceof Error ? err.message : String(err)))
                        .finally(() => setCreatingCollection(false));
                    }}
                  >
                    {intl.formatMessage({ defaultMessage: "Create collection", description: "Button that creates a Valopankki collection" })}
                  </Button>
                </Column>
                <Column width="content">
                  <Button
                    variant="tertiary"
                    onClick={() => {
                      setNewCollectionOpen(false);
                      setNewCollectionName("");
                      setNewCollectionPrivate(false);
                      setCollectionError(null);
                    }}
                  >
                    {intl.formatMessage({ defaultMessage: "Cancel", description: "Cancel creating a Valopankki collection" })}
                  </Button>
                </Column>
              </Columns>
            </Rows>
          )}
        </div>
      )}

      <div style={{ position: "relative" }}>
        <div
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            zIndex: 1,
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
          }}
        >
          {isOverwriting && (
            <span title={overwriteTooltip} style={{ display: "inline-flex" }}>
              <Button
                variant="tertiary"
                size="small"
                ariaLabel={overwriteTooltip}
                onClick={clearOverwrite}
                icon={() => (
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                    <path d="M3 3v5h5" />
                    <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                    <path d="M16 16h5v5" />
                  </svg>
                )}
              />
            </span>
          )}
          {!isValopankki && <Badge tone="info" text={targetBadgeText} />}
        </div>
        <FormField
          label={intl.formatMessage({ defaultMessage: "Name", description: "Label of the presentation name field" })}
          description={
            isSignage || isPrint || isValopankki
              ? undefined
              : intl.formatMessage({
                  defaultMessage: "Shown in Pi Program, for example “Sunday service 15.11.”",
                  description: "Help text under the name field",
                })
          }
          value={settings.name ?? ""}
          error={showErrors && errors.includes("name")}
          control={(props) => <TextInput {...props} onChange={(name) => update({ name })} />}
        />
      </div>

      {target && !target.enabled && (
        <Alert tone="warn">
          {intl.formatMessage({ defaultMessage: "This target is not available yet. Choose another one.", description: "Shown when a disabled target is chosen" })}
        </Alert>
      )}

      {publishError != null && (
        <Alert tone="critical">
          {intl.formatMessage({ defaultMessage: "Publishing failed. Check the settings and try again.", description: "Shown after a failed publish" })}
          {publishError ? intl.formatMessage({ defaultMessage: " Details: {detail}", description: "Detail of a failed publish" }, { detail: publishError }) : null}
        </Alert>
      )}

      {isView ? (
        <ViewFields
          value={settings.signage ?? { screenId: "" }}
          views={screenList}
          errors={errors}
          showErrors={showErrors}
          onRetry={() => void loadScreens()}
          onChange={updateSignage}
          hasDesignText={Boolean(designPageText?.fullText || designTitle)}
          onFillFromDesign={() => {
            const title = (designPageText?.heading || designTitle).slice(0, 120);
            const text = (designPageText?.bodyText || designPageText?.fullText || "").slice(0, 500);
            updateSignage({ ...(title ? { title } : {}), ...(text ? { text } : {}) });
          }}
        />
      ) : isSignage ? (
        <SignageFields
          signage={settings.signage ?? {}}
          screenList={screenList}
          errors={errors}
          showErrors={showErrors}
          onRetryScreens={() => void loadScreens()}
          onChange={updateSignage}
        />
      ) : isValopankki ? (
        <Rows spacing="1.5u">
          {(() => {
            const currentTags = settings.tags ?? [];
            const addTags = (raw: string) => {
              const incoming = raw
                .split(",")
                .map((t) => t.trim())
                .filter(Boolean);
              if (incoming.length === 0) return;
              const next = [...currentTags];
              for (const t of incoming) {
                if (next.length >= 20) break;
                if (!next.some((existing) => existing.toLowerCase() === t.toLowerCase())) {
                  next.push(t.slice(0, 50));
                }
              }
              update({ tags: next });
              setTagDraft("");
            };
            const removeTag = (tagToRemove: string) => {
              const next = currentTags.filter((t) => t !== tagToRemove);
              update({ tags: next.length > 0 ? next : undefined });
            };
            return (
              <Rows spacing="1u">
                <FormField
                  label={intl.formatMessage({ defaultMessage: "Tags", description: "Optional tags for Valopankki asset" })}
                  labelMarker="optional"
                  value={tagDraft}
                  control={(props) => (
                    <Columns spacing="0.5u" alignY="center">
                      <Column>
                        <TextInput
                          {...props}
                          placeholder={intl.formatMessage({ defaultMessage: "Add tag…", description: "Placeholder for tag input" })}
                          onChange={(val) => {
                            if (val.includes(",")) {
                              addTags(val);
                            } else {
                              setTagDraft(val);
                            }
                          }}
                        />
                      </Column>
                      <Column width="content">
                        <Button variant="secondary" size="small" disabled={!tagDraft.trim()} onClick={() => addTags(tagDraft)}>
                          {intl.formatMessage({ defaultMessage: "Add", description: "Add tag button" })}
                        </Button>
                      </Column>
                    </Columns>
                  )}
                />
                {currentTags.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {currentTags.map((tag) => (
                      <Button key={tag} variant="secondary" size="small" onClick={() => removeTag(tag)}>
                        {intl.formatMessage({ defaultMessage: "{tag} ×", description: "Remove tag chip label" }, { tag })}
                      </Button>
                    ))}
                  </div>
                )}
              </Rows>
            );
          })()}
          {trackedValopankkiAssets.length > 0 && (
            <Alert tone="info">
              {intl.formatMessage(
                {
                  defaultMessage: "{count} Valopankki asset(s) used in this design will be linked for downstream usage reporting.",
                  description: "Info notice showing tracked Valopankki assets linked to export",
                },
                { count: trackedValopankkiAssets.length },
              )}
            </Alert>
          )}
        </Rows>
      ) : isPrint ? (
        <Rows spacing="1.5u">
          <FormField
            label={intl.formatMessage({ defaultMessage: "Description", description: "Label of the optional SiPSi leaflet description" })}
            labelMarker="optional"
            value={settings.print?.description ?? ""}
            control={(props) => (
              <TextInput
                {...props}
                onChange={(description) => update({ print: { ...settings.print, description } })}
              />
            )}
          />
          {(() => {
            const currentTags = settings.print?.tags ?? [];
            const addTags = (raw: string) => {
              const incoming = raw
                .split(",")
                .map((t) => t.trim())
                .filter(Boolean);
              if (incoming.length === 0) return;
              const next = [...currentTags];
              for (const t of incoming) {
                if (next.length >= 20) break;
                if (!next.some((existing) => existing.toLowerCase() === t.toLowerCase())) {
                  next.push(t.slice(0, 50));
                }
              }
              update({ print: { ...settings.print, tags: next } });
              setTagDraft("");
            };
            const removeTag = (tagToRemove: string) => {
              const next = currentTags.filter((t) => t !== tagToRemove);
              update({ print: { ...settings.print, tags: next.length > 0 ? next : undefined } });
            };
            const availableSuggestions = sipsiSuggestedTags.filter(
              (s) => !currentTags.some((t) => t.toLowerCase() === s.toLowerCase()),
            );
            const draftLower = tagDraft.trim().toLowerCase();
            const matchingSuggestions = draftLower
              ? availableSuggestions.filter((s) => s.toLowerCase().includes(draftLower))
              : availableSuggestions;
            const visibleSuggestions = draftLower || showAllTags ? matchingSuggestions : matchingSuggestions.slice(0, 3);
            const hiddenCount = !draftLower && !showAllTags ? Math.max(0, matchingSuggestions.length - 3) : 0;

            return (
              <Rows spacing="1u">
                <FormField
                  label={intl.formatMessage({ defaultMessage: "Tags", description: "Optional tags for SiPSi leaflet" })}
                  labelMarker="optional"
                  value={tagDraft}
                  error={showErrors && errors.includes("tags")}
                  control={(props) => (
                    <Columns spacing="0.5u" alignY="center">
                      <Column>
                        <TextInput
                          {...props}
                          placeholder={intl.formatMessage({ defaultMessage: "Add tag…", description: "Placeholder for SiPSi tag input" })}
                          onChange={(val) => {
                            if (val.includes(",")) {
                              addTags(val);
                            } else {
                              setTagDraft(val);
                            }
                          }}
                        />
                      </Column>
                      <Column width="content">
                        <Button
                          variant="secondary"
                          size="small"
                          disabled={!tagDraft.trim()}
                          onClick={() => addTags(tagDraft)}
                        >
                          {intl.formatMessage({ defaultMessage: "Add", description: "Add tag button" })}
                        </Button>
                      </Column>
                    </Columns>
                  )}
                />
                {currentTags.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {currentTags.map((tag) => (
                      <Button key={tag} variant="secondary" size="small" onClick={() => removeTag(tag)}>
                        {intl.formatMessage({ defaultMessage: "{tag} ×", description: "Remove tag chip label" }, { tag })}
                      </Button>
                    ))}
                  </div>
                )}
                {matchingSuggestions.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" }}>
                    <Text size="xsmall" tone="secondary">
                      {draftLower
                        ? intl.formatMessage({ defaultMessage: "Matches:", description: "Label before autofill matching SiPSi tags" })
                        : intl.formatMessage({ defaultMessage: "Existing:", description: "Label before existing SiPSi tag suggestions" })}
                    </Text>
                    {visibleSuggestions.map((tag) => (
                      <Button key={tag} variant="tertiary" size="small" onClick={() => addTags(tag)}>
                        {intl.formatMessage({ defaultMessage: "+ {tag}", description: "Add suggested tag chip label" }, { tag })}
                      </Button>
                    ))}
                    {!draftLower && matchingSuggestions.length > 3 && (
                      <Button variant="tertiary" size="small" onClick={() => setShowAllTags((v) => !v)}>
                        {showAllTags
                          ? intl.formatMessage({ defaultMessage: "Show less", description: "Collapse extra SiPSi tags" })
                          : intl.formatMessage({ defaultMessage: "Show more ({count})", description: "Expand extra SiPSi tags" }, { count: hiddenCount })}
                      </Button>
                    )}
                  </div>
                )}
              </Rows>
            );
          })()}
          <Checkbox
            label={intl.formatMessage({
              defaultMessage: "Folded leaflet (double-sided, flip on short edge)",
              description: "Toggle for folded A4-to-A5 leaflet printing in SiPSi",
            })}
            checked={Boolean(settings.print?.folded || settings.print?.sides === "two-sided-short-edge")}
            onChange={(_, checked) =>
              update({
                print: {
                  ...settings.print,
                  folded: checked,
                  sides: checked ? "two-sided-short-edge" : "one-sided",
                },
              })
            }
          />
          <Columns spacing="1u">
            <Column>
              <FormField
                label={intl.formatMessage({ defaultMessage: "Enable on", description: "Optional start date for SiPSi leaflet" })}
                labelMarker="optional"
                value={fromIso(settings.print?.enableOn)}
                error={showErrors && errors.includes("schedule")}
                control={(props) => (
                  <DateInput
                    {...props}
                    onChange={(d?: DateObj) => update({ print: { ...settings.print, enableOn: toIso(d) || undefined } })}
                  />
                )}
              />
            </Column>
            <Column>
              <FormField
                label={intl.formatMessage({ defaultMessage: "Disable on", description: "Optional end date for SiPSi leaflet" })}
                labelMarker="optional"
                value={fromIso(settings.print?.disableOn)}
                error={showErrors && errors.includes("schedule")}
                control={(props) => (
                  <DateInput
                    {...props}
                    min={fromIso(settings.print?.enableOn)}
                    onChange={(d?: DateObj) => update({ print: { ...settings.print, disableOn: toIso(d) || undefined } })}
                  />
                )}
              />
            </Column>
          </Columns>
        </Rows>
      ) : (
        <Rows spacing="1.5u">
          {(target?.id === "piprogram" || target?.id === "pigraphics-stream") && (() => {
            const currentTags = settings.tags ?? [];
            const addTags = (raw: string) => {
              const incoming = raw
                .split(",")
                .map((t) => t.trim())
                .filter(Boolean);
              if (incoming.length === 0) return;
              const next = [...currentTags];
              for (const t of incoming) {
                if (next.length >= 20) break;
                if (!next.some((existing) => existing.toLowerCase() === t.toLowerCase())) {
                  next.push(t.slice(0, 50));
                }
              }
              update({ tags: next });
              setTagDraft("");
            };
            const removeTag = (tagToRemove: string) => {
              const next = currentTags.filter((t) => t !== tagToRemove);
              update({ tags: next.length > 0 ? next : undefined });
            };
            return (
              <Rows spacing="1u">
                <FormField
                  label={intl.formatMessage({ defaultMessage: "Tags", description: "Optional tags for PiProgram / PiGraphics export" })}
                  labelMarker="optional"
                  value={tagDraft}
                  control={(props) => (
                    <Columns spacing="0.5u" alignY="center">
                      <Column>
                        <TextInput
                          {...props}
                          placeholder={intl.formatMessage({ defaultMessage: "Add tag…", description: "Placeholder for tag input" })}
                          onChange={(val) => {
                            if (val.includes(",")) {
                              addTags(val);
                            } else {
                              setTagDraft(val);
                            }
                          }}
                        />
                      </Column>
                      <Column width="content">
                        <Button variant="secondary" size="small" disabled={!tagDraft.trim()} onClick={() => addTags(tagDraft)}>
                          {intl.formatMessage({ defaultMessage: "Add", description: "Add tag button" })}
                        </Button>
                      </Column>
                    </Columns>
                  )}
                />
                {currentTags.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {currentTags.map((tag) => (
                      <Button key={tag} variant="secondary" size="small" onClick={() => removeTag(tag)}>
                        {intl.formatMessage({ defaultMessage: "{tag} ×", description: "Remove tag chip label" }, { tag })}
                      </Button>
                    ))}
                  </div>
                )}
              </Rows>
            );
          })()}
          {isGraphics && <GraphicsFields value={settings.graphics?.movement ?? "none"} onChange={(movement) => update({ graphics: { movement } })} />}
          <div style={{ position: "relative" }}>
            {isTargetDate && overwriteTarget?.targetDate !== "permanent" && (
              <div style={{ position: "absolute", top: 0, right: 0, zIndex: 1 }}>
                <span title={targetDateTooltip} style={{ display: "inline-flex" }}>
                  <Button
                    variant="tertiary"
                    size="small"
                    ariaLabel={targetDateTooltip}
                    onClick={clearOverwrite}
                    icon={targetCrosshairIcon}
                  />
                </span>
              </div>
            )}
            <Columns spacing="1u">
              <Column>
                <FormField
                  label={intl.formatMessage({ defaultMessage: "Used on", description: "Label of the first (or only) date the slides are used" })}
                  labelMarker="optional"
                  value={fromIso(settings.usage?.from)}
                  error={showErrors && errors.includes("date")}
                  control={(props) => <DateInput {...props} onChange={(d?: DateObj) => update({ usage: { ...settings.usage, from: toIso(d) } })} />}
                />
              </Column>
              <Column>
                <FormField
                  label={intl.formatMessage({ defaultMessage: "Until", description: "Label of the optional last date of a date range" })}
                  labelMarker="optional"
                  value={fromIso(settings.usage?.to)}
                  error={showErrors && errors.includes("date") && Boolean(settings.usage?.to)}
                  control={(props) => (
                    <DateInput {...props} min={fromIso(settings.usage?.from)} onChange={(d?: DateObj) => update({ usage: { ...settings.usage, to: toIso(d) || undefined } })} />
                  )}
                />
              </Column>
            </Columns>
          </div>
        </Rows>
      )}

      {target?.id === "piprogram" && <GoLiveFields value={settings.goLive} onChange={(goLive) => update({ goLive })} />}

      {!isSignage && !isPrint && !isValopankki && !settings.usage?.from && !settings.usage?.to && (
        <Columns spacing="0.5u" alignY="center">
          <Column>
            <Checkbox
              label={intl.formatMessage({ defaultMessage: "No date: this is a permanent asset that stays in church storage until it is deleted", description: "Confirmation shown when no use date is given" })}
              checked={settings.permanent === true}
              onChange={(_, checked) => update({ permanent: checked })}
            />
          </Column>
          {isTargetDate && overwriteTarget?.targetDate === "permanent" && (
            <Column width="content">
              <span title={targetDateTooltip} style={{ display: "inline-flex" }}>
                <Button
                  variant="tertiary"
                  size="small"
                  ariaLabel={targetDateTooltip}
                  onClick={clearOverwrite}
                  icon={targetCrosshairIcon}
                />
              </span>
            </Column>
          )}
        </Columns>
      )}

      {showSettings && (
        <Box background="neutralSubtle" borderRadius="large" padding="1.5u">
          <SettingsForm
            onClose={() => setShowSettings(false)}
            onSaved={() => {
              refreshDiscovery();
            }}
          />
        </Box>
      )}

      <Box background="neutralSubtle" borderRadius="large" padding="1.5u">
        <Rows spacing="1u">
          <Columns spacing="1u" alignY="center">
            <Column>
              <Text variant="bold">
                {intl.formatMessage({ defaultMessage: "Rights check", description: "Title of the rights publishing-permission check before export" })}
              </Text>
            </Column>
            <Column width="content">
              <Button variant="secondary" size="small" loading={rightsRunning} disabled={rightsRunning} onClick={runRights}>
                {intl.formatMessage({ defaultMessage: "Run rights check", description: "Button that checks every asset in the design for publishing permission" })}
              </Button>
            </Column>
          </Columns>
          {rightsRunning ? (
            <Text size="small" tone="secondary">
              {intl.formatMessage({ defaultMessage: "Checking the design's assets…", description: "Shown while the rights check runs" })}
            </Text>
          ) : rightsOk ? (
            <Alert tone="positive">
              {intl.formatMessage({ defaultMessage: "Rights check passed. Export is enabled.", description: "Shown when the rights check passed for the current design" })}
            </Alert>
          ) : rightsStale ? (
            <Alert tone="warn">
              {intl.formatMessage({ defaultMessage: "The design has changed since the last check. Run the rights check again before exporting.", description: "Shown when the design changed after the rights check" })}
            </Alert>
          ) : rightsResult ? (
            <Rows spacing="0.5u">
              <Alert tone="critical">
                {intl.formatMessage({ defaultMessage: "Rights check failed. Export is disabled until every asset is cleared.", description: "Shown when the rights check found assets without publishing permission" })}
              </Alert>
              {rightsResult.assets
                .filter((a) => !a.ok)
                .map((a) => (
                  <Text key={a.id || a.name} size="small" tone="critical">
                    {a.reason
                      ? intl.formatMessage(
                          { defaultMessage: "{name}: {reason}", description: "A blocked asset in the rights check with its reason" },
                          { name: a.name, reason: a.reason },
                        )
                      : a.name}
                  </Text>
                ))}
              {rightsResult.error && (
                <Text size="small" tone="critical">
                  {intl.formatMessage(
                    { defaultMessage: "The rights check could not run: {detail}", description: "Shown when the rights checker threw an error" },
                    { detail: rightsResult.error },
                  )}
                </Text>
              )}
            </Rows>
          ) : (
            <Text size="small" tone="secondary">
              {intl.formatMessage({ defaultMessage: "Run the rights check before exporting.", description: "Shown when no rights check has run yet" })}
            </Text>
          )}
        </Rows>
      </Box>

      {bottomBar}
    </Rows>
  );
}
