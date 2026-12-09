/** SQLite stores boolean flags as integers. PostgreSQL returns actual booleans. */
export function databaseBoolean(value: unknown): boolean {
  return value === true || value === 1 || value === "1";
}

export function databaseTimestamp(value: unknown): string {
  return new Date(String(value)).toISOString();
}

export function databaseDate(value: unknown): string {
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(text)
    ? text
    : databaseTimestamp(text).slice(0, 10);
}
