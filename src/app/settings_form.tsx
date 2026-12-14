import { useState } from "react";
import { useIntl } from "react-intl";
import { Alert, Badge, Box, Button, Columns, Column, FormField, Rows, Text, TextInput, Title } from "@canva/app-ui-kit";
import { CONFIG, saveRuntimeSettings, clearRuntimeSettings, normalizeGatewayUrl } from "../config.mjs";
import { discoverAllServices } from "../services/pi-discovery.mjs";
import type { DiscoveryCatalog, DiscoveredService } from "../services/pi-discovery.d.mts";

/**
 * Simplified Discovery-only Settings (Design Intent only).
 * Holds only the Tunnus Discovery URL, a Discover button, and a report of discovered services.
 */
export function SettingsForm({ onClose, onSaved }: { onClose?: () => void; onSaved: () => void }) {
  const intl = useIntl();
  const [tunnusUrl, setTunnusUrl] = useState(CONFIG.tunnusUrl);
  const [piDiscoveryUrl, setPiDiscoveryUrl] = useState(CONFIG.piDiscoveryUrl);
  const [discovering, setDiscovering] = useState(false);
  const [discoveryStatus, setDiscoveryStatus] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<DiscoveryCatalog | null>(null);
  const [error, setError] = useState("");

  const handleDiscover = async () => {
    setDiscovering(true);
    setDiscoveryStatus(null);
    setError("");
    try {
      const result = await discoverAllServices({ discoveryUrl: piDiscoveryUrl });
      setCatalog(result);
      const totalCount = result.all.length;

      const gatewayUrl = normalizeGatewayUrl(result.piGateways[0]?.endpoint_url || result.piGateways[0]?.url) || CONFIG.gatewayUrl;
      const signageUrl = normalizeGatewayUrl(result.signageServices[0]?.endpoint_url || result.signageServices[0]?.url) || CONFIG.signageUrl;
      const valopankkiUrl = normalizeGatewayUrl(result.valopankkiServices[0]?.endpoint_url || result.valopankkiServices[0]?.url) || CONFIG.valopankkiUrl;
      const officialAnno = result.annoOfficialServices[0];
      const annoUrl = normalizeGatewayUrl(officialAnno?.endpoint_url || officialAnno?.url) || CONFIG.annoUrl;

      saveRuntimeSettings({
        tunnusUrl,
        piDiscoveryUrl,
        gatewayUrl,
        gatewayApiKey: CONFIG.gatewayApiKey,
        signageUrl,
        valopankkiUrl,
        annoUrl,
      });

      if (totalCount > 0) {
        setDiscoveryStatus(
          intl.formatMessage(
            { defaultMessage: "Discovered {count} services from Tunnus.", description: "Notice when discovery succeeds" },
            { count: totalCount },
          ),
        );
      } else {
        setDiscoveryStatus(
          intl.formatMessage({
            defaultMessage: "Discovery reached Tunnus, but no active services were registered.",
            description: "Notice when discovery returns 0 services",
          }),
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDiscovering(false);
    }
  };

  const save = () => {
    try {
      saveRuntimeSettings({
        tunnusUrl,
        piDiscoveryUrl,
        gatewayUrl: CONFIG.gatewayUrl,
        gatewayApiKey: CONFIG.gatewayApiKey,
      });
      setError("");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const groups: { title: string; items: DiscoveredService[] }[] = catalog
    ? [
        { title: intl.formatMessage({ defaultMessage: "Pi", description: "Discovery report group" }), items: catalog.piGateways },
        { title: intl.formatMessage({ defaultMessage: "Info screens & Web views (Sissi)", description: "Discovery report group" }), items: catalog.signageServices },
        { title: intl.formatMessage({ defaultMessage: "Print service (SiPSi)", description: "Discovery report group" }), items: catalog.printServices },
        { title: intl.formatMessage({ defaultMessage: "Valopankki", description: "Discovery report group" }), items: catalog.valopankkiServices },
        { title: intl.formatMessage({ defaultMessage: "Church Year (Anno)", description: "Discovery report group" }), items: catalog.annoServices },
        { title: intl.formatMessage({ defaultMessage: "Events (Katrina)", description: "Discovery report group" }), items: catalog.eventsServices },
      ]
    : [];

  return (
    <Rows spacing="1.5u">
      <FormField
        label={intl.formatMessage({ defaultMessage: "Tunnus (OIDC) URL", description: "Label of the Tunnus OIDC provider field" })}
        description={intl.formatMessage({
          defaultMessage: "Address of the Tunnus OpenID Connect identity provider.",
          description: "Help text under Tunnus OIDC field",
        })}
        value={tunnusUrl}
        control={(props) => <TextInput {...props} type="url" onChange={setTunnusUrl} />}
      />

      <FormField
        label={intl.formatMessage({ defaultMessage: "Service Discovery URL", description: "Label of the Service Discovery API field" })}
        description={intl.formatMessage({
          defaultMessage: "Address of Tunnus discovery catalog. Click Discover to find all connected parish services.",
          description: "Help text under discovery field",
        })}
        value={piDiscoveryUrl}
        control={(props) => <TextInput {...props} type="url" onChange={setPiDiscoveryUrl} />}
      />

      <Button variant="primary" onClick={() => void handleDiscover()} loading={discovering} disabled={discovering} stretch>
        {intl.formatMessage({ defaultMessage: "Discover", description: "Button to query Tunnus discovery API" })}
      </Button>

      {discoveryStatus && (
        <Alert tone="info" onDismiss={() => setDiscoveryStatus(null)}>
          {discoveryStatus}
        </Alert>
      )}

      {error && (
        <Alert tone="critical" onDismiss={() => setError("")}>
          {error}
        </Alert>
      )}

      {catalog && (
        <Rows spacing="1u">
          <Title size="small">
            {intl.formatMessage({ defaultMessage: "Discovered services", description: "Heading for discovery report" })}
          </Title>
          {groups.map((g) => (
            <Box key={g.title} padding="1u" background="neutral" borderRadius="standard">
              <Rows spacing="0.5u">
                <Columns spacing="1u" alignY="center">
                  <Column>
                    <Text size="small" variant="bold">{g.title}</Text>
                  </Column>
                  <Column width="content">
                    <Badge tone={g.items.length > 0 ? "positive" : "contrast"} text={String(g.items.length)} />
                  </Column>
                </Columns>
                {g.items.map((svc) => {
                  const svcLabel = `${svc.name || svc.id} (${svc.endpoint_url || svc.url})`;
                  return (
                    <Text key={svc.id} size="small" tone="secondary">
                      {svcLabel}
                    </Text>
                  );
                })}
              </Rows>
            </Box>
          ))}
        </Rows>
      )}

      <Columns spacing="1u">
        <Column>
          <Button variant="secondary" onClick={save} stretch>
            {intl.formatMessage({ defaultMessage: "Save", description: "Save settings button" })}
          </Button>
        </Column>
        <Column width="content">
          <Button
            variant="tertiary"
            onClick={() => {
              clearRuntimeSettings();
              setTunnusUrl(CONFIG.tunnusUrl);
              setPiDiscoveryUrl(CONFIG.piDiscoveryUrl);
              setCatalog(null);
              setDiscoveryStatus(null);
              onSaved();
            }}
          >
            {intl.formatMessage({ defaultMessage: "Reset", description: "Reset settings button" })}
          </Button>
        </Column>
        {onClose && (
          <Column width="content">
            <Button variant="tertiary" onClick={onClose}>
              {intl.formatMessage({ defaultMessage: "Close", description: "Close settings button" })}
            </Button>
          </Column>
        )}
      </Columns>
    </Rows>
  );
}
