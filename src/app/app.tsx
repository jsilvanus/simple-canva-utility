import { useCallback, useEffect, useRef, useState } from "react";
import { useIntl } from "react-intl";
import {
  Alert,
  Box,
  Button,
  ProgressBar,
  Rows,
  SegmentedControl,
  Text,
} from "@canva/app-ui-kit";
import { CONFIG } from "../config.mjs";
import { loadConnectionSummary } from "../services/connection-status.mjs";
import type { ConnectionItem } from "../services/connection-status.mjs";
import { readDesignPageText } from "../services/canva-sdk.mjs";
import { loadAccount, signIn, signOut } from "../services/auth.mjs";
import type { Account } from "../services/auth.mjs";
import type { NoticeTone } from "./types";
import { ChurchYearView } from "./church_year_view";
import { PiProgramLibraryView } from "./piprogram_library_view";
import { ValopankkiView } from "./valopankki_view";
import { EventsTab } from "./events_tab";
import { SettingsForm } from "./settings_form";
import { ConnectionIndicator } from "./connection_indicator";

const HEALTH_INTERVAL_MS = 15000;

export type AppCollectionMode = "kirkkovuosi" | "piprogram" | "valopankki" | "events";

/** The design panel: 3 church collections (Kirkkovuosi, PiProgram, Valopankki). */
export function App({
  initialCollection = "kirkkovuosi",
  initialShowSettings = false,
}: {
  initialCollection?: AppCollectionMode;
  initialShowSettings?: boolean;
} = {}) {
  const intl = useIntl();
  const [collection, setCollection] = useState<AppCollectionMode>(initialCollection);
  const [connections, setConnections] = useState<ConnectionItem[]>([
    { key: "pi", symbol: "🖥", label: intl.formatMessage({ defaultMessage: "Pi Library", description: "Connection label for Pi Library" }), count: 0, connected: false },
    { key: "events", symbol: "📅", label: intl.formatMessage({ defaultMessage: "Events (Katrina)", description: "Connection label for Katrina events" }), count: 0, connected: false },
    { key: "anno", symbol: "⛪", label: intl.formatMessage({ defaultMessage: "Church Year (Anno)", description: "Connection label for Anno church year" }), count: 0, connected: false },
    { key: "valopankki", symbol: "🖼", label: intl.formatMessage({ defaultMessage: "Valopankki", description: "Connection label for Valopankki media bank" }), count: 0, connected: false },
  ]);
  const [notice, setNotice] = useState<{ message: string; tone: NoticeTone } | null>(null);
  const [progress, setProgress] = useState<{ percent: number; label: string } | null>(null);
  const [account, setAccount] = useState<Account>({ state: "off", name: "", rights: [], canWrite: true, canOperate: true });
  const [signingIn, setSigningIn] = useState(false);
  const [showSettings, setShowSettings] = useState(initialShowSettings);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((message: string, tone: NoticeTone = "info", durationMs = 4000) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice({ message, tone });
    noticeTimer.current = setTimeout(() => setNotice(null), durationMs);
  }, []);

  const showProgress = useCallback((percent: number, label: string) => {
    setProgress({ percent: Math.min(100, Math.max(0, Math.round(percent))), label });
  }, []);
  const clearProgress = useCallback(() => setProgress(null), []);

  const checkConnections = useCallback(async () => {
    try {
      const items = await loadConnectionSummary({ intent: "design" });
      setConnections(items);
    } catch {
      // Keep previous connection state
    }
  }, []);

  useEffect(() => {
    void checkConnections();
    const timer = setInterval(checkConnections, HEALTH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [checkConnections]);

  const refreshAccount = useCallback(async () => {
    setAccount(await loadAccount());
  }, []);
  useEffect(() => {
    void refreshAccount();
  }, [refreshAccount]);

  useEffect(() => {
    void readDesignPageText().catch(() => {});
  }, []);

  const onSignIn = async () => {
    setSigningIn(true);
    try {
      const done = await signIn();
      if (!done) notify(intl.formatMessage({ defaultMessage: "Sign-in was cancelled.", description: "Notice when the person closes the sign-in window" }));
      await refreshAccount();
      await checkConnections();
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), "critical", 8000);
    } finally {
      setSigningIn(false);
    }
  };

  const onSignOut = async () => {
    try {
      await signOut();
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), "critical", 8000);
    }
    await refreshAccount();
  };

  const shared = {
    notify,
    showProgress,
    clearProgress,
    busy: Boolean(progress),
    canWrite: account.canWrite,
    canOperate: account.canOperate,
  };

  return (
    <Box padding="2u">
      <Rows spacing="2u">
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
              placement="top-right"
              account={account}
              signingIn={signingIn}
              signInLabel={CONFIG.signInLabel}
              onSignIn={() => void onSignIn()}
              onSignOut={() => void onSignOut()}
            />
          </div>
        </div>

        {showSettings ? (
          <Box padding="1.5u" background="neutralSubtle">
            <SettingsForm
              onClose={() => setShowSettings(false)}
              onSaved={() => {
                setShowSettings(false);
                void checkConnections();
                notify(intl.formatMessage({ defaultMessage: "Settings saved.", description: "Settings saved confirmation" }), "positive");
              }}
            />
          </Box>
        ) : (
          <>
            {account.state === "no-access" && (
              <Alert tone="warn">
                {intl.formatMessage({ defaultMessage: "Your account has no access to this app. Ask the church admin to add you to a group.", description: "Shown when the signed-in person has no rights" })}
              </Alert>
            )}

            {notice && (
              <Alert tone={notice.tone} onDismiss={() => setNotice(null)}>
                {notice.message}
              </Alert>
            )}

            <SegmentedControl
              value={collection}
              onChange={setCollection}
              options={[
                {
                  value: "kirkkovuosi",
                  label: intl.formatMessage({ defaultMessage: "Word", description: "Church year lectionary collection" }),
                },
                {
                  value: "events",
                  label: intl.formatMessage({ defaultMessage: "Events", description: "Events and calendar collection" }),
                },
                {
                  value: "valopankki",
                  label: intl.formatMessage({ defaultMessage: "Library", description: "Valopankki media and branding collection" }),
                },
                {
                  value: "piprogram",
                  label: intl.formatMessage({ defaultMessage: "Active", description: "Active systems and deployments collection" }),
                },
              ]}
            />

            {progress && (
              <Rows spacing="0.5u">
                <Text size="small">{progress.label}</Text>
                <ProgressBar value={progress.percent} ariaLabel={progress.label} />
              </Rows>
            )}

            <Box>
              <Box display={collection === "kirkkovuosi" ? "block" : "none"}>
                <ChurchYearView notify={notify} />
              </Box>
              <Box display={collection === "piprogram" ? "block" : "none"}>
                <PiProgramLibraryView {...shared} />
              </Box>
              <Box display={collection === "valopankki" ? "block" : "none"}>
                <ValopankkiView notify={notify} />
              </Box>
              <Box display={collection === "events" ? "block" : "none"}>
                <EventsTab notify={notify} />
              </Box>
            </Box>
          </>
        )}
      </Rows>
    </Box>
  );
}
