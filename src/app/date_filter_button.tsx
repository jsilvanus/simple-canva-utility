import { useEffect, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { Box, Button, Column, Columns, Rows, Switch, Text, TextInput } from "@canva/app-ui-kit";
import { EMPTY_DATE_FILTER, isDateFilterActive } from "./date_filter_utils.mjs";
import type { DateTimeFilter } from "./date_filter_utils.d.mts";

type Props = {
  value: DateTimeFilter;
  onChange: (next: DateTimeFilter) => void;
  showPermanents?: boolean;
  showUploadDate?: boolean;
  uploadDateOnly?: boolean;
};

export function DateFilterButton({ value, onChange, showPermanents = true, showUploadDate = false, uploadDateOnly = false }: Props) {
  const intl = useIntl();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateTimeFilter>(value);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const active = isDateFilterActive(value);

  useEffect(() => {
    if (open) {
      setDraft(value);
    }
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (ev: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  const handleSave = () => {
    onChange(
      draft.permanentOnly
        ? {
            start: "",
            end: "",
            permanentOnly: true,
            uploadStart: (draft.uploadStart ?? "").trim(),
            uploadEnd: (draft.uploadEnd ?? "").trim(),
          }
        : {
            start: draft.start.trim(),
            end: draft.end.trim(),
            permanentOnly: false,
            uploadStart: (draft.uploadStart ?? "").trim(),
            uploadEnd: (draft.uploadEnd ?? "").trim(),
          },
    );
    setOpen(false);
  };

  const handleClear = () => {
    setDraft(EMPTY_DATE_FILTER);
    onChange(EMPTY_DATE_FILTER);
    setOpen(false);
  };

  const buttonLabel = intl.formatMessage({
    defaultMessage: "Filter by date",
    description: "Aria label for date filter button",
  });

  const placeholder = intl.formatMessage({
    defaultMessage: "YYYY-MM-DDTHH:mm",
    description: "Datetime placeholder",
  });

  const calendarIcon = () => (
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
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );

  return (
    <div ref={containerRef} style={{ position: "relative", display: "inline-block", zIndex: open ? 2000 : "auto" }}>
      {active ? (
        <Button
          variant="primary"
          size="medium"
          ariaLabel={buttonLabel}
          icon={calendarIcon}
          onClick={() => setOpen((prev) => !prev)}
        />
      ) : (
        <Button
          variant="secondary"
          size="medium"
          ariaLabel={buttonLabel}
          icon={calendarIcon}
          onClick={() => setOpen((prev) => !prev)}
        />
      )}

      {open && (
        <div
          role="dialog"
          aria-label={buttonLabel}
          style={{
            position: "absolute",
            right: 0,
            top: "calc(100% + 6px)",
            zIndex: 2000,
            width: 264,
            border: "1px solid rgba(0, 0, 0, 0.14)",
            borderRadius: 10,
            boxShadow: "0 8px 24px rgba(0, 0, 0, 0.16)",
            padding: 12,
          }}
        >
          <Box background="neutralLow" borderRadius="standard">
          <Rows spacing="1u">
            <Text size="small">
              <strong>
                {uploadDateOnly
                  ? intl.formatMessage({ defaultMessage: "Upload date filter", description: "Upload date filter popover title" })
                  : intl.formatMessage({ defaultMessage: "Date & time filter", description: "Date filter popover title" })}
              </strong>
            </Text>

            {showUploadDate && !uploadDateOnly && (
              <Text size="xsmall" tone="secondary">
                <strong>
                  {intl.formatMessage({ defaultMessage: "Usage date", description: "Usage date section label" })}
                </strong>
              </Text>
            )}

            <Rows spacing="0.5u">
              <Text size="xsmall" tone="secondary">
                {intl.formatMessage({ defaultMessage: "Start", description: "Start datetime label" })}
              </Text>
              <TextInput
                value={draft.start}
                disabled={draft.permanentOnly}
                placeholder={placeholder}
                onChange={(val) => setDraft((prev) => ({ ...prev, start: val }))}
              />
            </Rows>

            <Rows spacing="0.5u">
              <Text size="xsmall" tone="secondary">
                {intl.formatMessage({ defaultMessage: "End", description: "End datetime label" })}
              </Text>
              <TextInput
                value={draft.end}
                disabled={draft.permanentOnly}
                placeholder={placeholder}
                onChange={(val) => setDraft((prev) => ({ ...prev, end: val }))}
              />
            </Rows>

            {showPermanents && (
              <Columns spacing="1u" alignY="center">
                <Column>
                  <Text size="xsmall">
                    {intl.formatMessage({ defaultMessage: "Permanents only", description: "Toggle for permanent undated items" })}
                  </Text>
                </Column>
                <Column width="content">
                  <Switch
                    value={draft.permanentOnly}
                    onChange={(checked) => setDraft((prev) => ({ ...prev, permanentOnly: checked }))}
                  />
                </Column>
              </Columns>
            )}

            {showUploadDate && !uploadDateOnly && (
              <>
                <Text size="xsmall" tone="secondary">
                  <strong>
                    {intl.formatMessage({ defaultMessage: "Upload date", description: "Upload date section label" })}
                  </strong>
                </Text>
                <Rows spacing="0.5u">
                  <Text size="xsmall" tone="secondary">
                    {intl.formatMessage({ defaultMessage: "Uploaded from", description: "Upload start datetime label" })}
                  </Text>
                  <TextInput
                    value={draft.uploadStart ?? ""}
                    placeholder={placeholder}
                    onChange={(val) => setDraft((prev) => ({ ...prev, uploadStart: val }))}
                  />
                </Rows>
                <Rows spacing="0.5u">
                  <Text size="xsmall" tone="secondary">
                    {intl.formatMessage({ defaultMessage: "Uploaded until", description: "Upload end datetime label" })}
                  </Text>
                  <TextInput
                    value={draft.uploadEnd ?? ""}
                    placeholder={placeholder}
                    onChange={(val) => setDraft((prev) => ({ ...prev, uploadEnd: val }))}
                  />
                </Rows>
              </>
            )}

            <Columns spacing="1u" alignY="center">
              <Column>
                <Button variant="secondary" size="small" stretch onClick={handleSave}>
                  {intl.formatMessage({ defaultMessage: "Save", description: "Save date filter" })}
                </Button>
              </Column>
              <Column>
                <Button variant="tertiary" size="small" stretch onClick={handleClear}>
                  {intl.formatMessage({ defaultMessage: "Clear", description: "Clear date filter" })}
                </Button>
              </Column>
            </Columns>
          </Rows>
          </Box>
        </div>
      )}
    </div>
  );
}
