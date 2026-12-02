// Href + label for a lore record of this service.
export const RECORD_KIND_LABEL = { location: 'Локація', region: 'Регіон' };

export function recordHref(kind, id) {
  return kind === 'region' ? `/regions/${id}` : `/locations/${id}`;
}
