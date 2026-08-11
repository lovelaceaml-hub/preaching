import { cp, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = await mkdtemp(join(tmpdir(), "preaching-partner-preview-"));

await cp(join(projectRoot, "preview-deploy-template"), target, { recursive: true });

const componentTarget = join(target, "src", "components", "partner", "preview");
await mkdir(componentTarget, { recursive: true });
await cp(
  join(projectRoot, "src", "components", "partner", "preview", "PartnerPreviewApp.tsx"),
  join(componentTarget, "PartnerPreviewApp.tsx"),
);
await cp(
  join(projectRoot, "src", "components", "partner", "preview", "sample-data.ts"),
  join(componentTarget, "sample-data.ts"),
);

const sampleWeekTarget = join(target, "src", "lib", "partner", "preview");
await mkdir(sampleWeekTarget, { recursive: true });
await cp(
  join(projectRoot, "src", "lib", "partner", "preview", "sample-week.ts"),
  join(sampleWeekTarget, "sample-week.ts"),
);

console.log(target);
