const pad = value => String(value).padStart(2, '0');

export function parseDateValue(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value?.toDate === 'function') return parseDateValue(value.toDate());
  if (typeof value?.toMillis === 'function') return parseDateValue(new Date(value.toMillis()));
  if (Number.isFinite(value?.seconds)) return parseDateValue(new Date(value.seconds * 1000 + (Number(value.nanoseconds) || 0) / 1000000));
  if (Number.isFinite(value?._seconds)) return parseDateValue(new Date(value._seconds * 1000 + (Number(value._nanoseconds) || 0) / 1000000));
  if (typeof value !== 'string') return null;

  const naive = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/);
  if (naive) {
    const [, year, month, day, hour = '0', minute = '0', second = '0'] = naive;
    const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function localDayKey(value = new Date()) {
  const date = parseDateValue(value) || new Date();
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function toLocalDateTimeInput(value) {
  const date = parseDateValue(value);
  if (!date) return '';
  return `${localDayKey(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function localDateTimeInputToIso(value) {
  const date = parseDateValue(value);
  return date ? date.toISOString() : null;
}

export function formatDisplayDate(value, dateFormat = 'iso') {
  const date = parseDateValue(value);
  if (!date) return '';
  if (dateFormat === 'local') return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  return localDayKey(date);
}

export function formatDisplayTime(value, timeFormat = '12') {
  const date = parseDateValue(value);
  if (!date) return '';
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: String(timeFormat) !== '24' });
}

export function formatDisplayDateTime(value, { dateFormat = 'iso', timeFormat = '12' } = {}) {
  const date = parseDateValue(value);
  if (!date) return '';
  return `${formatDisplayDate(date, dateFormat)} · ${formatDisplayTime(date, timeFormat)}`;
}
