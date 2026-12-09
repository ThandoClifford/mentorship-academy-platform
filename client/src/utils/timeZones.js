function getSupportedTimeZones() {
  if (typeof Intl.supportedValuesOf !== 'function') return [];
  return Intl.supportedValuesOf('timeZone');
}

export const IANA_TIME_ZONES = Array.from(new Set([
  ...getSupportedTimeZones(),
  Intl.DateTimeFormat().resolvedOptions().timeZone,
  'Africa/Johannesburg',
  'UTC',
].filter(Boolean))).sort();

export function normalizeIanaTimeZone(value) {
  if (typeof value !== 'string') return null;

  const timeZone = value.trim();
  if (!timeZone) return '';

  try {
    return new Intl.DateTimeFormat('en-US', { timeZone })
      .resolvedOptions()
      .timeZone || null;
  } catch {
    return null;
  }
}
