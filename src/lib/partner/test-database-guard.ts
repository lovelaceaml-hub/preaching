/**
 * Integration tests must never attach to a real or production-like database.
 * Keep this guard independent from the database client so it can run before a
 * test allocates any connection.
 */
export type TestDatabaseGuardEnvironment = Readonly<Record<string, string | undefined>>;

const PRODUCTION_HOSTNAMES = new Set([
  "lvzion.vercel.app",
  "www.lvzion.vercel.app",
]);

function hostnameFrom(value: string | undefined): string | null {
  if (!value) return null;
  const candidate = value.trim();
  if (!candidate) return null;
  try {
    return new URL(candidate.includes("://") ? candidate : `https://${candidate}`).hostname.toLowerCase();
  } catch {
    return candidate.toLowerCase().split("/")[0]?.split(":")[0] || null;
  }
}

function productionHostFrom(environment: TestDatabaseGuardEnvironment): string | null {
  for (const key of [
    "LV_ZION_TEST_TARGET_HOST",
    "LV_ZION_TEST_BASE_URL",
    "TEST_TARGET_HOST",
    "PLAYWRIGHT_BASE_URL",
    "BASE_URL",
    "TARGET_HOST",
    "NEXT_PUBLIC_APP_URL",
    "NEXT_PUBLIC_SITE_URL",
    "NEXT_PUBLIC_VERCEL_URL",
    "VERCEL_PROJECT_PRODUCTION_URL",
    "APP_URL",
    "VERCEL_URL",
    "HOST",
  ]) {
    const hostname = hostnameFrom(environment[key]);
    if (hostname && PRODUCTION_HOSTNAMES.has(hostname)) return hostname;
  }
  return null;
}

function hasProductionVercelMarker(environment: TestDatabaseGuardEnvironment): boolean {
  return [
    environment.VERCEL_ENV,
    environment.VERCEL_ENVIRONMENT,
    environment.VERCEL_TARGET_ENV,
    environment.NEXT_PUBLIC_VERCEL_ENV,
  ].some((value) => value?.trim().toLowerCase() === "production")
    || (
      environment.VERCEL?.trim() === "1"
      && environment.NODE_ENV?.trim().toLowerCase() === "production"
    );
}

export function assertNonProductionTestDatabase(
  environment: TestDatabaseGuardEnvironment = process.env,
): void {
  if (Object.prototype.hasOwnProperty.call(environment, "DATABASE_URL")) {
    throw new Error("Integration tests require DATABASE_URL to be unset.");
  }
  const productionHost = productionHostFrom(environment);
  if (productionHost) {
    throw new Error(`Integration tests refuse the production host ${productionHost}.`);
  }
  if (hasProductionVercelMarker(environment)) {
    throw new Error("Integration tests refuse a Vercel production environment.");
  }
}

export const assertSafeTestDatabase = assertNonProductionTestDatabase;
