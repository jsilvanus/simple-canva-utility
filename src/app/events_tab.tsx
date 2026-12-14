import { useState } from "react";
import { useIntl } from "react-intl";
import { Rows, SegmentedControl } from "@canva/app-ui-kit";
import { EventsView } from "./events_view";
import { MapsView } from "./maps_view";

type Props = {
  notify: (msg: string, tone?: "info" | "positive" | "warn" | "critical") => void;
};

/** The Events tab: an inner selector between the event list and the map views. */
export function EventsTab({ notify }: Props) {
  const intl = useIntl();
  const [mode, setMode] = useState<"events" | "map">("events");

  return (
    <Rows spacing="2u">
      <SegmentedControl
        value={mode}
        onChange={(v) => setMode(v as "events" | "map")}
        options={[
          {
            value: "events",
            label: intl.formatMessage({ defaultMessage: "Events", description: "Events tab inner selector: event list" }),
          },
          {
            value: "map",
            label: intl.formatMessage({ defaultMessage: "Map", description: "Events tab inner selector: map views" }),
          },
        ]}
      />
      {mode === "events" ? <EventsView notify={notify} /> : <MapsView notify={notify} />}
    </Rows>
  );
}
