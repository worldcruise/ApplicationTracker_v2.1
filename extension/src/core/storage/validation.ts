
type ObjectRecord = Record<string, unknown>;

/**
 * Checks whether a value is a non-null, non-array object.
 */
export function object(value: unknown): value is ObjectRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

/**
 * Splits a whitespace-separated property list.
 */
function propertyNames(keys: string): string[] {
  const trimmed = keys.trim();

  if (!trimmed) {
    return [];
  }

  return trimmed.split(/\s+/);
}

/**
 * Checks that an object owns every specified string property.
 * Additional properties are allowed.
 */
export function strings(
  value: unknown,
  keys: string,
): boolean {
  if (!object(value)) {
    return false;
  }

  const properties = propertyNames(keys);

  if (new Set(properties).size !== properties.length) {
    return false;
  }

  return properties.every(
    (key) =>
      Object.hasOwn(value, key) &&
      typeof value[key] === "string",
  );
}

/**
 * Checks that an object contains exactly the specified
 * enumerable own properties.
 */
export function exact(
  value: unknown,
  keys: string,
): boolean {
  if (!object(value)) {
    return false;
  }

  const expected = propertyNames(keys);

  if (new Set(expected).size !== expected.length) {
    return false;
  }

  const actual = Object.keys(value);

  return (
    actual.length === expected.length &&
    expected.every((key) => Object.hasOwn(value, key))
  );
}

/**
 * Validates an ISO 8601 timestamp with an explicit timezone.
 * Supports UTC, timezone offsets and fractional seconds.
 */
export function date(value: unknown): boolean {
  if (typeof value !== "string") {
    return false;
  }

  const match =
    /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})T(?<hour>\d{2}):(?<minute>\d{2}):(?<second>\d{2})(?:\.(?<fraction>\d{1,9}))?(?<zone>Z|[+-](?<offsetHour>\d{2}):(?<offsetMinute>\d{2}))$/i.exec(
      value,
    );

  if (!match?.groups) {
    return false;
  }

  const {
    year,
    month,
    day,
    hour,
    minute,
    second,
    zone,
    offsetHour,
    offsetMinute,
  } = match.groups;

  const y = Number(year);
  const m = Number(month);
  const d = Number(day);

  if (y < 1 || m < 1 || m > 12) {
    return false;
  }

  const leapYear =
    y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);

  const daysInMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];

  if (d < 1 || d > daysInMonth[m - 1]) {
    return false;
  }

  if (
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59
  ) {
    return false;
  }

  if (
    zone.toUpperCase() !== "Z" &&
    (Number(offsetHour) > 23 ||
      Number(offsetMinute) > 59)
  ) {
    return false;
  }

  return Number.isFinite(Date.parse(value));
}
