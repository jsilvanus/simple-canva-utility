/**
 * Source label such as "SiEvE (Katrina: Riihimäki)". Built from the source Sieve advertises on each
 * event, so the Canva app does not hard-code any tenant. Undefined for events without source info.
 * @param {{ _sourceName?: string, source?: { upstream_label?: string, tenant_label?: string } }} ev
 * @returns {string | undefined}
 */
export function eventSourceLabel(ev) {
  const s = ev?.source;
  if (!s?.upstream_label || !s.tenant_label) return undefined;
  return `${ev._sourceName || "Sieve"} (${s.upstream_label}: ${s.tenant_label})`;
}
