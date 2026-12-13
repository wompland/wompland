import { DAY, MINUTE } from '../time.ts';
import type { IsoDate } from '../types.ts';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ZONE_HOURS: Record<string, number> = {
  GMT: 0,
  UT: 0,
  UTC: 0,
  Z: 0,
  EST: -5,
  EDT: -4,
  CST: -6,
  CDT: -5,
  MST: -7,
  MDT: -6,
  PST: -8,
  PDT: -7,
};
const ISO =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i;
const RFC822 =
  /^(?:[a-z]+,?\s*)?(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{2}|\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(.*)$/i;
const NUMERIC_ZONE = /^(?:GMT|UTC?)?\s*([+-])(\d{1,2})(?::?(\d{2}))?$/i;

interface Fields {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millis: number;
  offsetMinutes: number;
}

/**
 * Parses an RFC 822, ISO 8601 or RDF `dc:date` timestamp into ISO 8601 UTC.
 * Undefined when unparseable or more than a day in the future: never a guess.
 */
export function parseDate(value: string | undefined): IsoDate | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  const fields = parseIsoFields(trimmed) ?? parseRfc822Fields(trimmed);
  const ms = fields && toEpochMs(fields);
  if (ms === undefined || ms > Date.now() + DAY) return undefined;
  return new Date(ms).toISOString();
}

function parseIsoFields(value: string): Fields | undefined {
  const m = ISO.exec(value);
  if (!m) return undefined;
  const offsetMinutes = parseZone(m[8] ?? 'Z');
  if (offsetMinutes === undefined) return undefined;
  return {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    hour: Number(m[4] ?? 0),
    minute: Number(m[5] ?? 0),
    second: Number(m[6] ?? 0),
    millis: Math.round(Number(`0${m[7] ?? ''}`) * 1000),
    offsetMinutes,
  };
}

function parseRfc822Fields(value: string): Fields | undefined {
  const m = RFC822.exec(value);
  if (!m) return undefined;
  const month = MONTHS.indexOf(String(m[2]).toLowerCase()) + 1;
  const offsetMinutes = parseZone(
    String(m[7])
      .replace(/\(.*\)$/, '')
      .trim(),
  );
  if (month === 0 || offsetMinutes === undefined) return undefined;
  return {
    year: fullYear(String(m[3])),
    month,
    day: Number(m[1]),
    hour: Number(m[4]),
    minute: Number(m[5]),
    second: Number(m[6] ?? 0),
    millis: 0,
    offsetMinutes,
  };
}

function fullYear(year: string): number {
  if (year.length === 4) return Number(year);
  const twoDigit = Number(year);
  return twoDigit < 50 ? 2000 + twoDigit : 1900 + twoDigit;
}

/** Minutes east of UTC. A missing zone is read as UTC; an unknown name is unparseable. */
function parseZone(zone: string): number | undefined {
  if (zone === '') return 0;
  const named = ZONE_HOURS[zone.toUpperCase()];
  if (named !== undefined) return named * 60;
  const m = NUMERIC_ZONE.exec(zone);
  if (!m) return undefined;
  const minutes = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === '-' ? -minutes : minutes;
}

function toEpochMs(f: Fields): number | undefined {
  if (!fieldsInRange(f)) return undefined;
  const local = Date.UTC(f.year, f.month - 1, f.day, f.hour, f.minute, f.second, f.millis);
  if (new Date(local).getUTCDate() !== f.day) return undefined;
  return local - f.offsetMinutes * MINUTE;
}

function fieldsInRange(f: Fields): boolean {
  const dateOk = f.month >= 1 && f.month <= 12 && f.day >= 1;
  return dateOk && f.hour < 24 && f.minute < 60 && f.second < 61;
}
