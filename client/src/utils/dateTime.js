export const getBrowserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Kyiv';

export const getDateKeyInTimeZone = (value = new Date(), timeZone = getBrowserTimeZone()) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

export const getDeadlineDateKey = (value, timeZone = getBrowserTimeZone()) => {
  const instant = new Date(value);
  if (!Number.isNaN(instant.getTime()) && instant.getUTCHours() === 0 && instant.getUTCMinutes() === 0 && instant.getUTCSeconds() === 0 && instant.getUTCMilliseconds() === 0) {
    return instant.toISOString().slice(0, 10);
  }
  return getDateKeyInTimeZone(value, timeZone);
};

export const formatDateInTimeZone = (value, options, timeZone = getBrowserTimeZone()) =>
  new Intl.DateTimeFormat('uk-UA', { ...options, timeZone }).format(new Date(value));

export const toDateTimeLocalInTimeZone = (value, timeZone = getBrowserTimeZone()) => {
  if (!value) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
};

export const dayDifference = (firstDateKey, secondDateKey) => {
  const first = new Date(`${firstDateKey}T12:00:00.000Z`).getTime();
  const second = new Date(`${secondDateKey}T12:00:00.000Z`).getTime();
  return Math.round((first - second) / 86_400_000);
};
