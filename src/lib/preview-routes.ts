import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isPreviewRequestAllowed } from "./preview-route-policy";

export {
  isLoopbackHost,
  isPreviewRequestAllowed,
  isPreviewRouteAllowed,
  isVercelPreviewHost,
  isVercelRuntime,
} from "./preview-route-policy";
export type { PreviewRuntimeEnvironment } from "./preview-route-policy";

export async function assertPreviewRouteAvailable(): Promise<void> {
  const requestHeaders = await headers();
  if (!isPreviewRequestAllowed(requestHeaders)) notFound();
}
