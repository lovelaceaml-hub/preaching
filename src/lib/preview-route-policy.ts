/**
 * Pure request policy shared by the preview page defense-in-depth check and
 * the request-boundary proxy. Keep this module free of Next.js server APIs so
 * it is safe to bundle into Proxy.
 */
export type PreviewRuntimeEnvironment = {
  [key: string]: string | undefined;
  VERCEL?: string;
  VERCEL_ENV?: string;
};

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(?::([0-9]{1,5}))?$/i;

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

export function isPreviewRouteAllowed(
  host: string | null,
  environment: PreviewRuntimeEnvironment = process.env,
): boolean {
  return isLoopbackHost(host) && !isVercelRuntime(environment);
}

export function isPreviewRequestAllowed(
  requestHeaders: { get(name: string): string | null },
  environment: PreviewRuntimeEnvironment = process.env,
): boolean {
  return isPreviewRouteAllowed(requestHeaders.get("host"), environment);
}
