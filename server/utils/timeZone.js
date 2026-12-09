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
