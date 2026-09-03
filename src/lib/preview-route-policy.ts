/**
 * Pure request policy shared by the preview page defense-in-depth check and
 * the request-boundary proxy. Keep this module free of Next.js server APIs so
 * it is safe to bundle into Proxy.
 */
export type PreviewRuntimeEnvironment = {
  [key: string]: string | undefined;
  VERCEL?: string;
  VERCEL_ENV?: string;
  LV_ZION_UI_PREVIEW?: string;
};

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(?::([0-9]{1,5}))?$/i;
const VERCEL_PREVIEW_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.vercel\.app(?::([0-9]{1,5}))?$/i;
const LV_ZION_PRODUCTION_HOST = /^lvzion\.vercel\.app(?::([0-9]{1,5}))?$/i;

export function isLoopbackHost(host: string | null): boolean {
  const match = LOOPBACK_HOST.exec(host?.trim() ?? "");
  if (!match) return false;
  if (match[2] === undefined) return true;
  return Number(match[2]) <= 65_535;
}

export function isVercelRuntime(
  environment: PreviewRuntimeEnvironment = process.env,
): boolean {
  return environment.VERCEL === "1" || environment.VERCEL_ENV === "production";
}

export function isVercelPreviewHost(host: string | null): boolean {
  const normalizedHost = host?.trim() ?? "";
  if (LV_ZION_PRODUCTION_HOST.test(normalizedHost)) return false;
  const match = VERCEL_PREVIEW_HOST.exec(normalizedHost);
  if (!match) return false;
  return match[1] === undefined || Number(match[1]) <= 65_535;
}

export function isPreviewRouteAllowed(
  host: string | null,
  environment: PreviewRuntimeEnvironment = process.env,
): boolean {
  if (isLoopbackHost(host)) return !isVercelRuntime(environment);
  return isVercelPreviewHost(host) &&
    environment.VERCEL_ENV === "preview" &&
    environment.LV_ZION_UI_PREVIEW === "true";
}

export function isPreviewRequestAllowed(
  requestHeaders: { get(name: string): string | null },
  environment: PreviewRuntimeEnvironment = process.env,
): boolean {
  return isPreviewRouteAllowed(requestHeaders.get("host"), environment);
}
