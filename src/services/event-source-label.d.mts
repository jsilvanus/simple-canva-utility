import type { EventItem } from "./katrina-api.mjs";

export function eventSourceLabel(ev: Pick<EventItem, "_sourceName" | "source">): string | undefined;
