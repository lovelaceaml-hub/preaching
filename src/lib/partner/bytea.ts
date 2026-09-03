import "server-only";

/**
 * PGlite accepts Uint8Array for bytea parameters, but Node Buffer values can
 * cross a runtime boundary as an incompatible subclass. Copying into a plain
 * Uint8Array keeps the same bytes for Postgres and the embedded test database.
 */
export function bytea(value: Uint8Array): Uint8Array {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError("A bytea parameter must be a Uint8Array.");
  }
  return new Uint8Array(value);
}

export function nullableBytea(value: Uint8Array | null | undefined): Uint8Array | null {
  return value == null ? null : bytea(value);
}

export function byteaParams(values: readonly unknown[]): unknown[] {
  return values.map((value) => value instanceof Uint8Array ? bytea(value) : value);
}
