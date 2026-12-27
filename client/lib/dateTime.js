const SCHEDULE_DATE_FIELDS = [
  'candidate_apply_start',
  'candidate_apply_end',
  'voter_register_start',
  'voter_register_end',
  'voting_start',
  'voting_end',
];

const hasTimezoneSuffix = (str) => /([zZ]|[+-]\d{2}:\d{2})$/.test(str);

/**
 * Converts a <input type="datetime-local"> value (e.g. "2026-12-27T22:25")
 * from the browser's LOCAL timezone into a UTC ISO-8601 string ("2026-12-27T17:25:00.000Z").
 * If the string already carries a timezone offset/Z, normalizes it without shifting.
 */
export const localInputToIso = (value) => {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;

  if (hasTimezoneSuffix(trimmed)) {
    return parsed.toISOString();
  }
  return parsed.toISOString();
};

/**
 * Converts a stored ISO/UTC timestamp into "YYYY-MM-DDTHH:mm" in the browser's LOCAL timezone
 * so <input type="datetime-local"> displays the exact local date and time.
 */
export const isoToLocalInput = (value) => {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';

  // Already a naive datetime-local string from user typing
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    return trimmed;
  }

  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return '';

  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * Converts all known election schedule fields in a payload from local input strings to UTC ISO strings.
 */
export const convertScheduleFieldsToIso = (payload = {}) => {
  const out = { ...payload };
  for (const field of SCHEDULE_DATE_FIELDS) {
    if (field in out) {
      out[field] = out[field] ? localInputToIso(out[field]) : '';
    }
  }
  return out;
};
