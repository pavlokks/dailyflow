const dateKeyPattern = /^\d{4}-\d{2}-\d{2}$/;
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

const assertTimeZone = (timeZone) => {
  try { new Intl.DateTimeFormat('en-US', { timeZone }); } catch { throw new TypeError('timeZone must be a valid IANA timezone'); }
};

export const localDateTimeToInstant = (dateKey, time, timeZone) => {
  if (typeof dateKey !== 'string' || !dateKeyPattern.test(dateKey) || typeof time !== 'string' || !timePattern.test(time)) {
    throw new TypeError('A valid YYYY-MM-DD date and HH:mm local time are required.');
  }
  assertTimeZone(timeZone);
  const [year, month, day] = dateKey.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() !== month - 1 || calendarDate.getUTCDate() !== day) {
    throw new TypeError('date must be a real calendar date.');
  }
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let guess = target;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(guess)).map(({ type, value }) => [type, value]));
    const represented = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
    const delta = target - represented;
    if (delta === 0) return new Date(guess);
    guess += delta;
  }
  throw new TypeError(`Local time ${dateKey} ${time} is invalid in ${timeZone}.`);
};

export const parseUserDateTime = (value, timeZone) => {
  if (typeof value !== 'string' || !value) throw new TypeError('A date is required.');
  // datetime-local values are wall-clock values; explicit offsets/UTC values are instants.
  const localDateTime = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
  if (localDateTime) {
    const [, dateKey, time, seconds = '0', fraction = '0'] = localDateTime;
    const instant = localDateTimeToInstant(dateKey, time, timeZone);
    instant.setUTCSeconds(Number(seconds), Number(fraction.padEnd(3, '0')));
    return instant;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new TypeError('Date must be valid.');
  return parsed;
};

export const parseUserDeadline = (value, timeZone) => {
  if (typeof value === 'string' && dateKeyPattern.test(value)) {
    const nextDate = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(nextDate.getTime()) || nextDate.toISOString().slice(0, 10) !== value) throw new TypeError('Deadline must be a real calendar date.');
    nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    const nextKey = nextDate.toISOString().slice(0, 10);
    return new Date(localDateTimeToInstant(nextKey, '00:00', timeZone).getTime() - 1);
  }
  return parseUserDateTime(value, timeZone);
};

// The former date input stored YYYY-MM-DD as UTC midnight. Treat those legacy values
// as calendar-day deadlines so they remain valid through that date in the user's zone.
export const normalizeLegacyDateOnlyDeadline = (value, timeZone) => {
  const instant = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(instant.getTime())) return value;
  if (instant.getUTCHours() || instant.getUTCMinutes() || instant.getUTCSeconds() || instant.getUTCMilliseconds()) return value;
  return parseUserDeadline(instant.toISOString().slice(0, 10), timeZone);
};
