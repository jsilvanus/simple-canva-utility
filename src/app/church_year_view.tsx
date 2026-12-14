import { useCallback, useEffect, useState } from "react";
import { useIntl } from "react-intl";
import {
  Alert,
  Badge,
  Box,
  Button,
  Column,
  Columns,
  DateInput,
  FormField,
  Rows,
  SegmentedControl,
  Select,
  Switch,
  Text,
} from "@canva/app-ui-kit";
import type { DateObj } from "@canva/app-ui-kit";
import { normalizeGatewayUrl } from "../config.mjs";
import { discoverAllServices } from "../services/pi-discovery.mjs";
import type { DiscoveredService } from "../services/pi-discovery.d.mts";
import {
  getDate,
  isLentPeriod,
  liturgicalColorHex,
  resolveEffectiveDate,
  resolveGloriaPatri,
  todayIso,
} from "../services/anno-api.mjs";
import type { AnnoDay, AnnoDayMode, AnnoPassage, AnnoPrayerHour, AnnoReading, AnnoResolvedDate } from "../services/anno-api.mjs";
import {
  autofillDesignWithAnnoTable,
  insertColorSwatchIntoDesign,
  insertTextIntoDesign,
} from "../services/canva-sdk.mjs";
import { buildDayDetailsTable } from "../intents/data_connector/table-builders.mjs";

const toIso = (d?: DateObj) =>
  d ? `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}` : "";

const fromIso = (s?: string): DateObj | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  return m ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) } : undefined;
};

type TextSource = "official" | "local";
type ChurchYearTab = "mass" | "daily";

/**
 * Placeholder resolver for Official vs. Local text source.
 * When the local texts API is added, wire its overrides here.
 */
function resolveDayForSource(day: AnnoDay | null, _source: TextSource): AnnoDay | null {
  return day;
}

function collectReadings(reading?: AnnoReading | null): AnnoReading[] {
  if (!reading) return [];
  return [reading, ...(reading.alternatives ?? [])];
}

function VariantSelector({
  count,
  selectedIndex,
  onSelect,
}: {
  count: number;
  selectedIndex: number;
  onSelect: (index: number) => void;
}) {
  if (count <= 1) return null;
  return (
    <Columns spacing="0.5u" alignY="center">
      {Array.from({ length: count }, (_, idx) => (
        <Column key={idx} width="content">
          <Button
            variant="secondary"
            size="small"
            pressed={idx === selectedIndex}
            onClick={() => onSelect(idx)}
          >
            {String(idx + 1)}
          </Button>
        </Column>
      ))}
    </Columns>
  );
}

function InsertableCard({
  label,
  preview,
  variantCount = 1,
  selectedVariant = 0,
  onSelectVariant,
  onInsert,
  insertLabel,
  extraActions,
}: {
  label: string;
  preview?: string | null;
  variantCount?: number;
  selectedVariant?: number;
  onSelectVariant?: (index: number) => void;
  onInsert: () => void;
  insertLabel: string;
  extraActions?: React.ReactNode;
}) {
  return (
    <Box padding="1u" background="neutralSubtle">
      <Rows spacing="0.5u">
        <Columns spacing="1u" alignY="center">
          <Column>
            <Text size="small">
              <strong>{label}</strong>
            </Text>
            {preview ? (
              <Text size="xsmall" tone="secondary" lineClamp={2}>
                {preview}
              </Text>
            ) : null}
          </Column>
          <Column width="content">
            <Columns spacing="0.5u" alignY="center">
              {extraActions}
              <Column width="content">
                <Button variant="secondary" size="small" onClick={onInsert}>
                  {insertLabel}
                </Button>
              </Column>
            </Columns>
          </Column>
        </Columns>
        {variantCount > 1 && onSelectVariant && (
          <VariantSelector
            count={variantCount}
            selectedIndex={selectedVariant}
            onSelect={onSelectVariant}
          />
        )}
      </Rows>
    </Box>
  );
}

type Props = {
  notify: (msg: string, tone?: "info" | "positive" | "warn" | "critical") => void;
};

export function ChurchYearView({ notify }: Props) {
  const intl = useIntl();
  const [date, setDate] = useState<string>(todayIso());
  const [dayMode, setDayMode] = useState<AnnoDayMode>("selected");
  const [resolved, setResolved] = useState<AnnoResolvedDate | null>(null);
  const [selectedSlug, setSelectedSlug] = useState<string>("");
  const [autoUpdate, setAutoUpdate] = useState<boolean>(false);
  const [textSource, setTextSource] = useState<TextSource>("official");
  const [activeTab, setActiveTab] = useState<ChurchYearTab>("mass");
  const [selections, setSelections] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Local church-year providers come from Tunnus discovery (church_year_local); there is no fixed local URL.
  const [localSources, setLocalSources] = useState<DiscoveredService[]>([]);
  const [localSourceId, setLocalSourceId] = useState<string>("");
  useEffect(() => {
    void discoverAllServices()
      .then((catalog) => setLocalSources(catalog.annoLocalServices ?? []))
      .catch(() => setLocalSources([]));
  }, []);
  const selectedLocal = localSources.find((s) => s.id === localSourceId) ?? localSources[0];
  const localBaseUrl = selectedLocal
    ? normalizeGatewayUrl(selectedLocal.endpoint_url || selectedLocal.url) || undefined
    : undefined;

  const loadDate = useCallback(async (targetDate: string, source: TextSource, localBase?: string) => {
    setLoading(true);
    setError(null);
    try {
      const useLocal = source === "local" && Boolean(localBase);
      const data = await getDate(targetDate, { local: useLocal, baseUrl: useLocal ? localBase : undefined });
      setResolved(data);
      setSelectedSlug(data.holyDay?.slug || "");
      setSelections({});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const effectiveDate = resolveEffectiveDate(date, dayMode);

  useEffect(() => {
    void loadDate(effectiveDate, textSource, localBaseUrl);
  }, [effectiveDate, textSource, localBaseUrl, loadDate]);

  const rawDay: AnnoDay | null =
    (resolved?.additionalServices ?? []).find((s) => s.slug === selectedSlug) ||
    resolved?.holyDay ||
    resolved?.weekdayMaterial ||
    null;

  const activeDay = resolveDayForSource(rawDay, textSource);

  const getIndex = (key: string, length: number) => {
    const idx = selections[key] ?? 0;
    return idx >= 0 && idx < length ? idx : 0;
  };
  const setIndex = (key: string, idx: number) =>
    setSelections((prev) => ({ ...prev, [key]: idx }));

  const colorName = activeDay?.liturgicalColor?.color || resolved?.liturgicalColor?.color || "";
  const colorHex = colorName ? liturgicalColorHex(colorName) : "#7E003E";
  const candlesText = activeDay?.altarCandles || "";

  const handleInsert = async (opts: { title?: string; reference?: string; body?: string; fieldKey: string }) => {
    try {
      const res = await insertTextIntoDesign({
        ...opts,
        autoUpdate,
        date: effectiveDate,
      });
      if (res.status === "completed" || res.status === "simulated") {
        notify(
          autoUpdate
            ? intl.formatMessage({ defaultMessage: "Inserted automatic-fill element.", description: "Notice when inserting dynamic text" })
            : intl.formatMessage({ defaultMessage: "Inserted generated text into design.", description: "Notice when inserting standard text" }),
          "positive",
        );
      } else {
        notify(intl.formatMessage({ defaultMessage: "Could not insert text.", description: "Notice when inserting text fails" }), "warn");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), "critical");
    }
  };

  const handleInsertColorSwatch = async () => {
    try {
      await insertColorSwatchIntoDesign({ hex: colorHex, label: colorName });
      notify(intl.formatMessage({ defaultMessage: "Inserted liturgical color swatch.", description: "Notice when inserting color swatch" }), "positive");
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), "critical");
    }
  };

  const handleAutofillPage = async () => {
    if (!resolved) return;
    try {
      const table = buildDayDetailsTable(resolved, { slug: selectedSlug });
      const res = await autofillDesignWithAnnoTable(table);
      if (res.status === "success" || res.status === "simulated") {
        notify(intl.formatMessage({ defaultMessage: "Autofilled page elements with church year data.", description: "Notice on successful page autofill" }), "positive");
      } else {
        notify(intl.formatMessage({ defaultMessage: "No matching tagged fields found on this page.", description: "Notice when no autofill tags match" }), "info");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), "critical");
    }
  };

  const dayOptions = [
    ...(resolved?.holyDay ? [{ value: resolved.holyDay.slug, label: resolved.holyDay.name }] : []),
    ...(resolved?.additionalServices ?? []).map((s) => ({ value: s.slug, label: s.name })),
  ];

  const insertLabel = intl.formatMessage({ defaultMessage: "Insert", description: "Insert button" });

  // Mass variants
  const antiphons = [
    ...(activeDay?.psalm?.antiphon ? [activeDay.psalm.antiphon] : []),
    ...(activeDay?.psalm?.alternativeAntiphons ?? []),
  ];
  const antiphonIdx = getIndex("antiphon", antiphons.length);
  const selectedAntiphon = antiphons[antiphonIdx] ?? "";

  const psalms = [
    ...(activeDay?.psalm?.text || activeDay?.psalm?.reference
      ? [{ reference: activeDay.psalm.reference || "", text: activeDay.psalm.text || "" }]
      : []),
    ...(activeDay?.psalm?.alternativePsalm
      ? [{ reference: activeDay.psalm.alternativePsalm.reference || "", text: activeDay.psalm.alternativePsalm.text || "" }]
      : []),
  ];
  const psalmIdx = getIndex("psalm", psalms.length);
  const selectedPsalm = psalms[psalmIdx] ?? null;

  const isLent = isLentPeriod(resolved, activeDay);
  const gloriaPatriText = resolveGloriaPatri(resolved, activeDay);

  const firstReadings = collectReadings(activeDay?.texts?.firstReading);
  const firstReadingIdx = getIndex("firstReading", firstReadings.length);
  const selectedFirstReading = firstReadings[firstReadingIdx] ?? null;

  const secondReadings = collectReadings(activeDay?.texts?.secondReading);
  const secondReadingIdx = getIndex("secondReading", secondReadings.length);
  const selectedSecondReading = secondReadings[secondReadingIdx] ?? null;

  const gospels = collectReadings(activeDay?.texts?.gospel);
  const gospelIdx = getIndex("gospel", gospels.length);
  const selectedGospel = gospels[gospelIdx] ?? null;

  const kertosaeObj = activeDay?.propers?.kertosae ?? null;
  const kertosaakeet = kertosaeObj
    ? [
        kertosaeObj.title,
        ...(kertosaeObj.alternatives ?? []).map((a) =>
          typeof a === "string" ? a : a?.text || a?.title || "",
        ),
      ].filter(Boolean)
    : [];
  const kertosaeIdx = getIndex("kertosae", kertosaakeet.length);
  const selectedKertosae = kertosaakeet[kertosaeIdx] ?? "";

  const kyrieLitaniat = activeDay?.propers?.kyrieLitania?.texts ?? [];
  const kyrieIdx = getIndex("kyrieLitania", kyrieLitaniat.length);
  const selectedKyrie = kyrieLitaniat[kyrieIdx] ?? "";

  const prayers = activeDay?.prayers ?? [];
  const prayerIdx = getIndex("collectPrayer", prayers.length);
  const selectedPrayer = prayers[prayerIdx] ?? null;

  const preface = activeDay?.propers?.prefaatio ?? null;
  const kiitosrukoukset = activeDay?.propers?.postCommunionPrayer?.texts ?? [];
  const kiitosIdx = getIndex("kiitosrukous", kiitosrukoukset.length);
  const selectedKiitosrukous = kiitosrukoukset[kiitosIdx] ?? "";

  const explanationText = activeDay?.description || activeDay?.theme || "";

  // Daily variants
  const baseVerse = activeDay?.hallelujah?.text
    ? activeDay.hallelujah
    : activeDay?.psalmVerse?.text
      ? activeDay.psalmVerse
      : null;
  const verses = baseVerse
    ? [{ text: baseVerse.text || "", reference: baseVerse.reference || "" }, ...(baseVerse.alternatives ?? []).map((a) => ({ text: a.text || "", reference: a.reference || "" }))]
    : [];
  const verseIdx = getIndex("verseOfDay", verses.length);
  const selectedVerse = verses[verseIdx] ?? null;

  const lec = activeDay?.dailyLectionary;
  const dailyHours: {
    key: string;
    heading: string;
    hour: AnnoPrayerHour | undefined;
  }[] = [
    { key: "morning", heading: intl.formatMessage({ defaultMessage: "Morning", description: "Morning prayer heading" }), hour: lec?.morning },
    { key: "noon", heading: intl.formatMessage({ defaultMessage: "Midday", description: "Midday prayer heading" }), hour: lec?.noon },
    { key: "evening", heading: intl.formatMessage({ defaultMessage: "Evening", description: "Evening prayer heading" }), hour: lec?.evening },
    {
      key: "endOfDay",
      heading: intl.formatMessage({ defaultMessage: "End of day", description: "End of day prayer heading" }),
      hour: lec?.endOfDay || lec?.nextDayFirstVespers || lec?.firstVespers,
    },
  ];

  return (
    <Rows spacing="1.5u">
      {/* Official / Local source */}
      <Rows spacing="0.5u">
        <Columns spacing="1u" alignY="center">
          <Column width="content">
            <Text size="xsmall" tone="secondary">
              {intl.formatMessage({ defaultMessage: "Source", description: "Label for Official vs Local text source" })}
            </Text>
          </Column>
          <Column>
            <SegmentedControl
              value={textSource}
              onChange={(v) => setTextSource(v as TextSource)}
              options={[
                { value: "official", label: intl.formatMessage({ defaultMessage: "Official", description: "Official church texts" }) },
                { value: "local", label: intl.formatMessage({ defaultMessage: "Local", description: "Local parish texts" }) },
              ]}
            />
          </Column>
        </Columns>
        {textSource === "local" && localSources.length === 0 && (
          <Alert tone="info">
            {intl.formatMessage({ defaultMessage: "No local church-year provider discovered. Showing official texts.", description: "Notice when no local church-year provider is discovered" })}
          </Alert>
        )}
        {textSource === "local" && localSources.length > 1 && (
          <Select
            value={selectedLocal?.id ?? ""}
            onChange={(v) => setLocalSourceId(String(v))}
            options={localSources.map((s) => ({ value: s.id, label: s.name || s.id }))}
          />
        )}
      </Rows>

      {/* Date + small Today button on the right */}
      <Columns spacing="1u" alignY="end">
        <Column>
          <FormField
            label={intl.formatMessage({ defaultMessage: "Date", description: "Church year date selector" })}
            value={fromIso(date)}
            control={(props) => (
              <DateInput
                {...props}
                onChange={(d?: DateObj) => {
                  if (d) setDate(toIso(d));
                }}
              />
            )}
          />
        </Column>
        <Column width="content">
          <Button variant="secondary" size="small" onClick={() => setDate(todayIso())}>
            {intl.formatMessage({ defaultMessage: "Today", description: "Button setting date to today" })}
          </Button>
        </Column>
      </Columns>

      {/* Previous Sunday | Selected Day | Next Sunday selector */}
      <Rows spacing="0.5u">
        <SegmentedControl
          value={dayMode}
          onChange={(v) => setDayMode(v as AnnoDayMode)}
          options={[
            { value: "prevSunday", label: intl.formatMessage({ defaultMessage: "Prev Sunday", description: "Select previous Sunday texts" }) },
            { value: "selected", label: intl.formatMessage({ defaultMessage: "Selected Day", description: "Select chosen date texts" }) },
            { value: "nextSunday", label: intl.formatMessage({ defaultMessage: "Next Sunday", description: "Select next Sunday texts" }) },
          ]}
        />
        {dayMode !== "selected" && (
          <Text size="xsmall" tone="secondary" alignment="center" lineClamp={1}>
            {intl.formatMessage(
              { defaultMessage: "{date} — {name}", description: "Resolved effective date and day name" },
              { date: effectiveDate, name: activeDay?.name || "" },
            )}
          </Text>
        )}
      </Rows>

      {dayOptions.length > 1 && (
        <FormField
          label={intl.formatMessage({ defaultMessage: "Service", description: "Select between multiple services on the same date" })}
          value={selectedSlug}
          control={(props) => (
            <Select
              {...props}
              stretch
              value={selectedSlug}
              onChange={(v) => {
                setSelectedSlug(v);
                setSelections({});
              }}
              options={dayOptions}
            />
          )}
        />
      )}

      {error && <Alert tone="critical">{error}</Alert>}

      {/* Toggle: Automatic fill vs generated text */}
      <Box padding="1u" background="neutralSubtle">
        <Rows spacing="1u">
          <Columns spacing="1u" alignY="center">
            <Column>
              <Text size="small">
                <strong>
                  {intl.formatMessage({ defaultMessage: "Automatic fill", description: "Toggle for automatic fill vs generated text" })}
                </strong>
              </Text>
              <Text size="xsmall" tone="secondary">
                {autoUpdate
                  ? intl.formatMessage({ defaultMessage: "On: automatic fill (data-bound)", description: "Automatic fill enabled" })
                  : intl.formatMessage({ defaultMessage: "Off: generated text (editable)", description: "Generated text enabled" })}
              </Text>
            </Column>
            <Column width="content">
              <Switch value={autoUpdate} onChange={setAutoUpdate} />
            </Column>
          </Columns>
          {autoUpdate && (
            <Button variant="secondary" size="small" stretch loading={loading} onClick={() => void handleAutofillPage()}>
              {intl.formatMessage({ defaultMessage: "Autofill page fields for this date", description: "Button to autofill tagged fields on page" })}
            </Button>
          )}
        </Rows>
      </Box>

      {/* Mass / Daily tabs */}
      <SegmentedControl
        value={activeTab}
        onChange={(v) => setActiveTab(v as ChurchYearTab)}
        options={[
          { value: "mass", label: intl.formatMessage({ defaultMessage: "Mass", description: "Mass tab" }) },
          { value: "daily", label: intl.formatMessage({ defaultMessage: "Daily", description: "Daily prayer tab" }) },
        ]}
      />

      {/* MASS TAB */}
      {activeTab === "mass" && (
        <Rows spacing="1u">
          {/* 1. Holy day name */}
          {activeDay && (
            <InsertableCard
              label={activeDay.name}
              preview={activeDay.theme}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  title: activeDay.name,
                  body: activeDay.theme || "",
                  fieldKey: "dayTitle",
                })
              }
            />
          )}

          {/* 2. Color and candles */}
          {activeDay && (
            <Box padding="1u" background="neutralSubtle">
              <Columns spacing="1u" alignY="center">
                <Column>
                  <Columns spacing="0.5u" alignY="center">
                    <Column width="content">
                      <Text size="small">
                        <strong>{intl.formatMessage({ defaultMessage: "Color & candles", description: "Liturgical color and altar candles" })}</strong>
                      </Text>
                    </Column>
                    <Column width="content">
                      <Badge
                        tone="info"
                        text={colorName || intl.formatMessage({ defaultMessage: "No color", description: "No liturgical color" })}
                      />
                    </Column>
                  </Columns>
                  <Text size="xsmall" tone="secondary">
                    {candlesText ||
                      intl.formatMessage(
                        { defaultMessage: "{season} • {period}", description: "Season and period fallback" },
                        { season: resolved?.season || "", period: resolved?.period || "" },
                      )}
                  </Text>
                </Column>
                <Column width="content">
                  <Columns spacing="0.5u" alignY="center">
                    <Column width="content">
                      <Button variant="tertiary" size="small" onClick={handleInsertColorSwatch}>
                        {intl.formatMessage({ defaultMessage: "Swatch", description: "Insert liturgical color swatch" })}
                      </Button>
                    </Column>
                    <Column width="content">
                      <Button
                        variant="secondary"
                        size="small"
                        onClick={() =>
                          handleInsert({
                            body: [colorName, candlesText].filter(Boolean).join(" — "),
                            fieldKey: "colorAndCandles",
                          })
                        }
                      >
                        {insertLabel}
                      </Button>
                    </Column>
                  </Columns>
                </Column>
              </Columns>
            </Box>
          )}

          {/* 3. Explanation */}
          {explanationText && (
            <InsertableCard
              label={intl.formatMessage({ defaultMessage: "Explanation", description: "Explanation of the holy day" })}
              preview={explanationText}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  body: explanationText,
                  fieldKey: "explanation",
                })
              }
            />
          )}

          {/* 4. Antiphon */}
          {antiphons.length > 0 && (
            <InsertableCard
              label={intl.formatMessage({ defaultMessage: "Antiphon", description: "Mass antiphon" })}
              preview={selectedAntiphon}
              variantCount={antiphons.length}
              selectedVariant={antiphonIdx}
              onSelectVariant={(idx) => setIndex("antiphon", idx)}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  reference: activeDay?.psalm?.antiphonReference || "",
                  body: selectedAntiphon,
                  fieldKey: "psalmAntiphon",
                })
              }
            />
          )}

          {/* 5. Psalm of mass */}
          {selectedPsalm && (
            <InsertableCard
              label={intl.formatMessage(
                { defaultMessage: "Psalm of mass{ref}", description: "Psalm of mass label" },
                { ref: selectedPsalm.reference ? ` — ${selectedPsalm.reference}` : "" },
              )}
              preview={selectedPsalm.text}
              variantCount={psalms.length}
              selectedVariant={psalmIdx}
              onSelectVariant={(idx) => setIndex("psalm", idx)}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  reference: selectedPsalm.reference || "",
                  body: selectedPsalm.text || "",
                  fieldKey: "psalmText",
                })
              }
            />
          )}

          {/* 6. Gloria patri (empty during Lent) */}
          <InsertableCard
            label={intl.formatMessage({ defaultMessage: "Gloria Patri", description: "Gloria Patri label" })}
            preview={
              isLent || !gloriaPatriText
                ? intl.formatMessage({ defaultMessage: "Empty during Lent", description: "Gloria Patri omitted during Lent" })
                : gloriaPatriText
            }
            insertLabel={insertLabel}
            onInsert={() =>
              handleInsert({
                body: gloriaPatriText,
                fieldKey: "gloriaPatri",
              })
            }
          />

          {/* 7. Kertosäe (Psalm refrain) */}
          {kertosaakeet.length > 0 && (
            <InsertableCard
              label={intl.formatMessage({ defaultMessage: "Refrain", description: "Psalm refrain label" })}
              preview={selectedKertosae}
              variantCount={kertosaakeet.length}
              selectedVariant={kertosaeIdx}
              onSelectVariant={(idx) => setIndex("kertosae", idx)}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  body: selectedKertosae,
                  fieldKey: "kertosae",
                })
              }
            />
          )}

          {/* 8. Kyrie litany */}
          {kyrieLitaniat.length > 0 && (
            <InsertableCard
              label={intl.formatMessage({ defaultMessage: "Kyrie litany", description: "Seasonal Kyrie litany label" })}
              preview={selectedKyrie}
              variantCount={kyrieLitaniat.length}
              selectedVariant={kyrieIdx}
              onSelectVariant={(idx) => setIndex("kyrieLitania", idx)}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  body: selectedKyrie,
                  fieldKey: "kyrieLitania",
                })
              }
            />
          )}

          {/* 9. Collect prayer (Päivän rukous) */}
          {selectedPrayer && (
            <InsertableCard
              label={intl.formatMessage({ defaultMessage: "Collect prayer", description: "Collect prayer label" })}
              preview={selectedPrayer.text}
              variantCount={prayers.length}
              selectedVariant={prayerIdx}
              onSelectVariant={(idx) => setIndex("collectPrayer", idx)}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  body: selectedPrayer.text,
                  fieldKey: "collectPrayer",
                })
              }
            />
          )}

          {/* 7. First reading */}
          {selectedFirstReading && (
            <InsertableCard
              label={intl.formatMessage(
                { defaultMessage: "1st Reading{ref}", description: "First reading label" },
                { ref: selectedFirstReading.reference ? ` — ${selectedFirstReading.reference}` : "" },
              )}
              preview={selectedFirstReading.text}
              variantCount={firstReadings.length}
              selectedVariant={firstReadingIdx}
              onSelectVariant={(idx) => setIndex("firstReading", idx)}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  reference: selectedFirstReading.reference || "",
                  body: selectedFirstReading.text || "",
                  fieldKey: "firstReadingText",
                })
              }
            />
          )}

          {/* 8. Second reading */}
          {selectedSecondReading && (
            <InsertableCard
              label={intl.formatMessage(
                { defaultMessage: "2nd Reading{ref}", description: "Second reading label" },
                { ref: selectedSecondReading.reference ? ` — ${selectedSecondReading.reference}` : "" },
              )}
              preview={selectedSecondReading.text}
              variantCount={secondReadings.length}
              selectedVariant={secondReadingIdx}
              onSelectVariant={(idx) => setIndex("secondReading", idx)}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  reference: selectedSecondReading.reference || "",
                  body: selectedSecondReading.text || "",
                  fieldKey: "secondReadingText",
                })
              }
            />
          )}

          {/* Hallelujasäe / Psalmilause */}
          {selectedVerse && (
            <InsertableCard
              label={intl.formatMessage(
                { defaultMessage: "Alleluia / Psalm verse{ref}", description: "Mass hallelujah or psalm verse label" },
                { ref: selectedVerse.reference ? ` — ${selectedVerse.reference}` : "" },
              )}
              preview={selectedVerse.text}
              variantCount={verses.length}
              selectedVariant={verseIdx}
              onSelectVariant={(idx) => setIndex("verseOfDay", idx)}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  reference: selectedVerse.reference || "",
                  body: selectedVerse.text || "",
                  fieldKey: "hallelujahText",
                })
              }
            />
          )}

          {/* Gospel */}
          {selectedGospel && (
            <InsertableCard
              label={intl.formatMessage(
                { defaultMessage: "Gospel{ref}", description: "Gospel section label" },
                { ref: selectedGospel.reference ? ` — ${selectedGospel.reference}` : "" },
              )}
              preview={selectedGospel.text}
              variantCount={gospels.length}
              selectedVariant={gospelIdx}
              onSelectVariant={(idx) => setIndex("gospel", idx)}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  reference: selectedGospel.reference || "",
                  body: selectedGospel.text || "",
                  fieldKey: "gospelText",
                })
              }
            />
          )}

          {/* 10. Preface */}
          {preface && (
            <InsertableCard
              label={intl.formatMessage(
                { defaultMessage: "Preface — {title}", description: "Preface label" },
                { title: preface.title },
              )}
              preview={preface.text}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  title: preface.title,
                  body: preface.text,
                  fieldKey: "preface",
                })
              }
            />
          )}

          {/* 11. Kiitosrukous (prayer after eucharist) */}
          {kiitosrukoukset.length > 0 && (
            <InsertableCard
              label={intl.formatMessage({ defaultMessage: "Prayer of thanksgiving", description: "Prayer after eucharist" })}
              preview={selectedKiitosrukous}
              variantCount={kiitosrukoukset.length}
              selectedVariant={kiitosIdx}
              onSelectVariant={(idx) => setIndex("kiitosrukous", idx)}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  body: selectedKiitosrukous,
                  fieldKey: "kiitosrukous",
                })
              }
            />
          )}
        </Rows>
      )}

      {/* DAILY TAB */}
      {activeTab === "daily" && (
        <Rows spacing="1.5u">
          {/* Verse of the day */}
          {selectedVerse && (
            <InsertableCard
              label={intl.formatMessage(
                { defaultMessage: "Verse of the day{ref}", description: "Verse of the day label" },
                { ref: selectedVerse.reference ? ` — ${selectedVerse.reference}` : "" },
              )}
              preview={selectedVerse.text}
              variantCount={verses.length}
              selectedVariant={verseIdx}
              onSelectVariant={(idx) => setIndex("verseOfDay", idx)}
              insertLabel={insertLabel}
              onInsert={() =>
                handleInsert({
                  reference: selectedVerse.reference || "",
                  body: selectedVerse.text || "",
                  fieldKey: "verseOfDay",
                })
              }
            />
          )}

          {/* Morning, Midday, Evening, End of day */}
          {dailyHours.map(({ key, heading, hour }) => {
            const readings: AnnoPassage[] = hour?.readings ?? [];
            const hourPsalms: AnnoPassage[] = hour?.psalms ?? [];
            const rIdx = getIndex(`${key}Reading`, readings.length);
            const pIdx = getIndex(`${key}Psalm`, hourPsalms.length);
            const selectedReading = readings[rIdx] ?? null;
            const selectedHourPsalm = hourPsalms[pIdx] ?? null;

            return (
              <Rows key={key} spacing="0.5u">
                <Text size="small" tone="secondary">
                  <strong>{heading}</strong>
                </Text>
                {selectedReading && (
                  <InsertableCard
                    label={intl.formatMessage(
                      { defaultMessage: "Reading{ref}", description: "Daily prayer reading label" },
                      { ref: selectedReading.reference ? ` — ${selectedReading.reference}` : "" },
                    )}
                    preview={selectedReading.text}
                    variantCount={readings.length}
                    selectedVariant={rIdx}
                    onSelectVariant={(idx) => setIndex(`${key}Reading`, idx)}
                    insertLabel={insertLabel}
                    onInsert={() =>
                      handleInsert({
                        reference: selectedReading.reference || "",
                        body: selectedReading.text || "",
                        fieldKey: `${key}Reading`,
                      })
                    }
                  />
                )}
                {selectedHourPsalm && (
                  <InsertableCard
                    label={intl.formatMessage(
                      { defaultMessage: "Psalm{ref}", description: "Daily prayer psalm label" },
                      { ref: selectedHourPsalm.reference ? ` — ${selectedHourPsalm.reference}` : "" },
                    )}
                    preview={selectedHourPsalm.text}
                    variantCount={hourPsalms.length}
                    selectedVariant={pIdx}
                    onSelectVariant={(idx) => setIndex(`${key}Psalm`, idx)}
                    insertLabel={insertLabel}
                    onInsert={() =>
                      handleInsert({
                        reference: selectedHourPsalm.reference || "",
                        body: selectedHourPsalm.text || "",
                        fieldKey: `${key}Psalm`,
                      })
                    }
                  />
                )}
                {!selectedReading && !selectedHourPsalm && (
                  <Text size="xsmall" tone="tertiary">
                    {intl.formatMessage({ defaultMessage: "No texts for this prayer hour.", description: "Empty daily prayer hour" })}
                  </Text>
                )}
              </Rows>
            );
          })}
        </Rows>
      )}
    </Rows>
  );
}
