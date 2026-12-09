import { fileURLToPath } from "node:url";

export const DEFAULT_PREACHING_ROOT = fileURLToPath(new URL("..", import.meta.url));
export const DEFAULT_WORSHIP_DUTY_ROOT = process.env.WORSHIP_DUTY_APP_ROOT
  || fileURLToPath(new URL("../../worship-duty-app", import.meta.url));
