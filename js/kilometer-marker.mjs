export const KILOMETER_MARKER_COLORS = {
  national: { background: '#000000', foreground: '#ffffff' },
  departmental: { background: '#1767a5', foreground: '#000000' },
  provincial: { background: '#21864a', foreground: '#000000' }
};

export function formatKilometerMarker(station) {
  return String(Math.floor(Math.abs(station) / 1000));
}

export function parseKilometerMarkerRouteCode(routeCode) {
  const match = String(routeCode || '').trim().toUpperCase().match(/^([A-Z]{2})\s*-?\s*(\d{1,3}[A-Z]?)$/);
  if (!match) return null;
  return { prefix: match[1], number: match[2] };
}

export function normalizeKilometerMarkerRouteCode(routeCode) {
  const parts = parseKilometerMarkerRouteCode(routeCode);
  return parts ? `${parts.prefix} ${parts.number}` : '';
}

export function normalizeKilometerMarkerNumber(value) {
  return String(value || '').replace(/\D/g, '').slice(0, 4);
}
