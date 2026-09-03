import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";
import picomatch from "picomatch";

import { checkPasswordBlocklist } from "./check-password-blocklist.mjs";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NEXT_OUTPUT_ROOT = join(PROJECT_ROOT, ".next");
const NEXT_CONFIG_PATH = join(PROJECT_ROOT, "next.config.ts");
const POLICY_SOURCE_PATH = join(
  PROJECT_ROOT,
  "src/lib/partner/password-policy.ts",
);
const CONTRACT_SOURCE_PATH = join(
  PROJECT_ROOT,
  "src/lib/partner/password-policy-contract.ts",
);
const ASSET_RELATIVE_PATHS = [
  "src/lib/partner/password-blocklist.sha256.bin",
  "src/lib/partner/password-blocklist.meta.json",
];
const ASSET_PATHS = ASSET_RELATIVE_PATHS.map((path) =>
  resolve(PROJECT_ROOT, path),
);
const BUILD_MARKER_RELATIVE_PATHS = [
  "BUILD_ID",
  "routes-manifest.json",
  "server/app-paths-manifest.json",
];
export const PASSWORD_SETTER_ROUTE_PATHS = Object.freeze([
  "/api/partner/auth/signup",
  "/api/partner/auth/password",
  "/api/partner/auth/enroll",
]);
// The enroll route validates a submitted password before it ever touches the
// database (any non-empty enrollment cookie reaches password screening even
// when the token itself does not exist), so this probe never needs a real
// database. A known blocklisted password lets a fictional, self-contained
// HTTP request tell "the asset failed to load" (password_unavailable) apart
// from "the asset loaded and correctly matched" (weak_password) without
// guessing at a bundler-specific compiled file path.
const RUNTIME_PROBE_ROUTE_PATH = "/api/partner/auth/enroll";
const RUNTIME_PROBE_ENROLLMENT_COOKIE =
  "__Host-lv_zion_enrollment=lv-zion-password-bundle-check-fictional-token";
const RUNTIME_PROBE_BLOCKLISTED_PASSWORD = "passwordpassword";
const RUNTIME_PROBE_FICTIONAL_ENVIRONMENT = Object.freeze({
  ADMIN_PASSCODE: "lv-zion-password-bundle-check-fictional-passcode",
  PARTNER_PIN_PEPPER: "lv-zion-password-bundle-check-fictional-pin-pepper",
  PARTNER_PASSWORD_PEPPER: "lv-zion-password-bundle-check-fictional-password-pepper",
  PARTNER_MINISTRY_ENCRYPTION_KEY_V1: Buffer.alloc(32, 7).toString("base64"),
  PARTNER_EMAIL_LOOKUP_KEY: Buffer.alloc(32, 8).toString("base64"),
  PARTNER_EMAIL_ENCRYPTION_KEY_V1: Buffer.alloc(32, 9).toString("base64"),
  PARTNER_RATE_LIMIT_KEY: "lv-zion-password-bundle-check-fictional-rate-key",
  PARTNER_EMAIL_FROM: "no-reply@example.test",
  PARTNER_EMAIL_FROM_NAME: "LV Zion password bundle check fixture",
});
const EXCLUDED_PASSWORD_ROUTE_PATHS = Object.freeze([
  "/api/partner/recovery/[token]/accept",
]);
const UNRELATED_RECOVERY_ROUTE_PATHS = [
  "/api/partner/recovery",
  "/api/partner/recovery/accept",
  "/api/partner/recovery/other-token/accept",
];
const CLIENT_ASSET_MARKERS = [
  ...ASSET_RELATIVE_PATHS,
  "password-blocklist.sha256.bin",
  "password-blocklist.meta.json",
];
const IGNORED_DIRECTORIES = new Set([
  ".git",
  ".next",
  ".claude",
  "node_modules",
  "coverage",
]);
const SOURCE_EXTENSIONS = new Set([
  ".cjs",
  ".js",
  ".jsx",
  ".mjs",
  ".ts",
  ".tsx",
]);
const BUILD_ROOT_INPUT_NAMES = new Set([
  "jsconfig.json",
  "next-env.d.ts",
  "package-lock.json",
  "package.json",
  "tsconfig.json",
  "vercel.json",
]);

function fail(message) {
  throw new Error(message);
}

export function matchesNextTraceGlob(routeKey, routePath) {
  return picomatch(routeKey, { dot: true, contains: true })(routePath);
}

function propertyName(property) {
  if (!property.name) {
    return undefined;
  }
  if (
    ts.isIdentifier(property.name) ||
    ts.isStringLiteral(property.name) ||
    ts.isNoSubstitutionTemplateLiteral(property.name)
  ) {
    return property.name.text;
  }
  return undefined;
}

function findNextConfigObject(sourceFile) {
  let configObject;
  function visit(node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "nextConfig" &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      configObject = node.initializer;
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return configObject;
}

function stringArrayProperty(property, label) {
  if (!property.initializer || !ts.isArrayLiteralExpression(property.initializer)) {
    fail(`${label} must be a literal array so its trace boundary is auditable.`);
  }
  const values = [];
  for (const element of property.initializer.elements) {
    if (
      !ts.isStringLiteral(element) &&
      !ts.isNoSubstitutionTemplateLiteral(element)
    ) {
      fail(`${label} contains a non-literal trace pattern.`);
    }
    values.push(element.text);
  }
  return values;
}

function checkTracingConfig() {
  if (!existsSync(NEXT_CONFIG_PATH)) {
    fail("next.config.ts is missing, so the server trace guarantee is absent.");
  }
  const source = readFileSync(NEXT_CONFIG_PATH, "utf8");
  const sourceFile = ts.createSourceFile(
    NEXT_CONFIG_PATH,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  if (sourceFile.parseDiagnostics.length > 0) {
    fail("next.config.ts could not be parsed for its trace guarantee.");
  }
  const configObject = findNextConfigObject(sourceFile);
  if (!configObject) {
    fail("next.config.ts does not expose an auditable nextConfig object.");
  }
  const includesProperty = configObject.properties.find(
    (property) => propertyName(property) === "outputFileTracingIncludes",
  );
  if (!includesProperty || !includesProperty.initializer || !ts.isObjectLiteralExpression(includesProperty.initializer)) {
    fail("outputFileTracingIncludes is missing or is not a literal object.");
  }

  const routeIncludes = new Map();
  for (const property of includesProperty.initializer.properties) {
    const routeKey = propertyName(property);
    if (!routeKey) {
      fail("outputFileTracingIncludes contains a non-literal route key.");
    }
    if (routeKey === "/*") {
      fail("The global /* trace include is too broad for the password asset; use password setter route globs.");
    }
    const patterns = stringArrayProperty(
      property,
      `outputFileTracingIncludes[${JSON.stringify(routeKey)}]`,
    );
    routeIncludes.set(routeKey, patterns);
  }
  if (routeIncludes.size === 0) {
    fail("outputFileTracingIncludes has no route-specific server trace entries.");
  }

  const routeMatchers = [];
  for (const [routeKey, patterns] of routeIncludes) {
    let matcher;
    try {
      matcher = picomatch(routeKey, { dot: true, contains: true });
    } catch {
      fail(`outputFileTracingIncludes has an invalid route glob: ${routeKey}.`);
    }
    routeMatchers.push({ routeKey, patterns, matcher });
  }
  for (const routePath of PASSWORD_SETTER_ROUTE_PATHS) {
    const matchingIncludes = routeMatchers.filter(({ matcher }) => matcher(routePath));
    if (matchingIncludes.length === 0) {
      fail(`No server trace include covers planned password setter ${routePath}.`);
    }
    if (
      !matchingIncludes.some(({ patterns }) =>
        ASSET_RELATIVE_PATHS.every((assetPath) => patterns.includes(assetPath)),
      )
    ) {
      fail(`Server trace includes covering ${routePath} omit a password screening asset.`);
    }
  }
  for (const routePath of UNRELATED_RECOVERY_ROUTE_PATHS) {
    if (routeMatchers.some(({ matcher }) => matcher(routePath))) {
      fail(`A recovery trace glob also covers unrelated route ${routePath}.`);
    }
  }
  for (const routePath of EXCLUDED_PASSWORD_ROUTE_PATHS) {
    if (routeMatchers.some(({ matcher }) => matcher(routePath))) {
      fail(`An excluded password route has a screening asset trace include: ${routePath}.`);
    }
  }

  const excludesProperty = configObject.properties.find(
    (property) => propertyName(property) === "outputFileTracingExcludes",
  );
  if (excludesProperty && (!excludesProperty.initializer || !ts.isObjectLiteralExpression(excludesProperty.initializer))) {
    fail("outputFileTracingExcludes is not a literal object, so asset exclusion cannot be audited.");
  }
  if (excludesProperty) {
    const excludesText = excludesProperty.initializer.getText(sourceFile);
    if (CLIENT_ASSET_MARKERS.some((marker) => excludesText.includes(marker))) {
      fail("outputFileTracingExcludes names a password screening asset.");
    }
  }

  return {
    routeKeys: [...routeIncludes.keys()],
    assetCount: ASSET_RELATIVE_PATHS.length,
    routeMatchers,
  };
}

function collectFiles(root, predicate) {
  if (!existsSync(root)) {
    return [];
  }
  const files = [];
  const stack = [root];
  while (stack.length > 0) {
    const directory = stack.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && !IGNORED_DIRECTORIES.has(entry.name)) {
        stack.push(join(directory, entry.name));
      } else if (entry.isFile()) {
        const entryPath = join(directory, entry.name);
        if (predicate(entryPath, entry.name)) {
          files.push(entryPath);
        }
      }
    }
  }
  return files.sort();
}

function sourceStartsWithUseClient(source) {
  let remaining = source.replace(/^\uFEFF/, "");
  while (true) {
    remaining = remaining.trimStart();
    if (remaining.startsWith("//")) {
      const newline = remaining.indexOf("\n");
      remaining = newline === -1 ? "" : remaining.slice(newline + 1);
      continue;
    }
    if (remaining.startsWith("/*")) {
      const end = remaining.indexOf("*/", 2);
      remaining = end === -1 ? "" : remaining.slice(end + 2);
      continue;
    }
    return /^(['"])use client\1\s*;?/.test(remaining);
  }
}

function isPasswordPolicySpecifier(specifier) {
  const normalized = specifier.replaceAll("\\", "/");
  return /(?:^|\/)password-policy(?:\.(?:c|m)?[jt]sx?)?$/.test(normalized);
}

function isSourceFile(filePath, fileName) {
  return (
    SOURCE_EXTENSIONS.has(fileName.slice(fileName.lastIndexOf("."))) &&
    !/\.(?:test|spec)\.[^.]+$/.test(fileName)
  );
}

function isBuildRootInput(fileName) {
  return (
    BUILD_ROOT_INPUT_NAMES.has(fileName) ||
    /^\.env(?:\..+)?$/.test(fileName) ||
    /^(?:next|postcss|tailwind)\.config\.(?:cjs|js|mjs|ts)$/.test(fileName) ||
    /^tsconfig(?:\.[^.]+)*\.json$/.test(fileName)
  );
}

function sourceFiles() {
  const sourceRoot = join(PROJECT_ROOT, "src");
  return collectFiles(sourceRoot, isSourceFile);
}

function literalImportSpecifiers(source) {
  const importRegex = /\b(?:from|import|require)\s*(?:\(\s*)?["']([^"']+)["']/g;
  const specifiers = [];
  let match;
  while ((match = importRegex.exec(source)) !== null) {
    specifiers.push(match[1]);
  }
  return [...new Set(specifiers)];
}

function resolveSourceImport(importerPath, specifier, sourceFileSet) {
  let importBase;
  if (specifier.startsWith(".")) {
    importBase = resolve(dirname(importerPath), specifier);
  } else if (specifier.startsWith("@/")) {
    importBase = resolve(PROJECT_ROOT, "src", specifier.slice(2));
  } else {
    return undefined;
  }
  const candidates = [
    importBase,
    ...[...SOURCE_EXTENSIONS].map((extension) => `${importBase}${extension}`),
    ...[...SOURCE_EXTENSIONS].map((extension) =>
      join(importBase, `index${extension}`),
    ),
  ];
  return candidates.find((candidate) => sourceFileSet.has(candidate));
}

function buildSourceGraph() {
  const files = sourceFiles();
  const sourceFileSet = new Set(files);
  const edges = new Map();
  const directSpecifiers = new Map();
  for (const filePath of files) {
    const specifiers = literalImportSpecifiers(readFileSync(filePath, "utf8"));
    directSpecifiers.set(filePath, specifiers);
    edges.set(
      filePath,
      specifiers
        .map((specifier) =>
          resolveSourceImport(filePath, specifier, sourceFileSet),
        )
        .filter((resolvedPath) => resolvedPath !== undefined),
    );
  }
  return { files, edges, directSpecifiers };
}

function pathToPolicy(graph, startPath) {
  const queue = [{ filePath: startPath, path: [startPath] }];
  const visited = new Set([startPath]);
  while (queue.length > 0) {
    const current = queue.shift();
    if (current.filePath === POLICY_SOURCE_PATH) {
      return current.path;
    }
    for (const importedPath of graph.edges.get(current.filePath) ?? []) {
      if (visited.has(importedPath)) {
        continue;
      }
      visited.add(importedPath);
      queue.push({
        filePath: importedPath,
        path: [...current.path, importedPath],
      });
    }
  }
  return undefined;
}

function policyImporters() {
  const graph = buildSourceGraph();
  const serverImporters = [];
  const clientImporters = [];
  for (const filePath of graph.files) {
    const specifiers = graph.directSpecifiers.get(filePath) ?? [];
    if (!specifiers.some(isPasswordPolicySpecifier)) {
      continue;
    }
    const importer = relative(PROJECT_ROOT, filePath);
    if (sourceStartsWithUseClient(readFileSync(filePath, "utf8"))) {
      clientImporters.push(importer);
    } else {
      serverImporters.push(importer);
    }
  }
  const clientReachability = [];
  for (const filePath of graph.files) {
    const source = readFileSync(filePath, "utf8");
    if (!sourceStartsWithUseClient(source)) {
      continue;
    }
    const path = pathToPolicy(graph, filePath);
    if (path) {
      clientReachability.push({
        importer: relative(PROJECT_ROOT, filePath),
        path: path.map((pathEntry) => relative(PROJECT_ROOT, pathEntry)),
      });
    }
  }
  const clientAssetReferences = directClientSourceAssetReferences(graph);
  return {
    serverImporters,
    clientImporters,
    clientReachability,
    clientAssetReferences,
    graph,
  };
}

function buildMarkerPaths(nextOutputRoot) {
  return BUILD_MARKER_RELATIVE_PATHS.map((path) =>
    resolve(nextOutputRoot, path),
  );
}

function buildInputPaths(projectRoot) {
  const rootInputs = readdirSync(projectRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isBuildRootInput(entry.name))
    .map((entry) => join(projectRoot, entry.name));
  return [
    ...rootInputs,
    ...collectFiles(resolve(projectRoot, "src"), () => true),
    ...collectFiles(resolve(projectRoot, "public"), () => true),
  ].filter((filePath) => existsSync(filePath));
}

export function checkCurrentBuildArtifactAt(projectRoot, nextOutputRoot) {
  const resolvedProjectRoot = resolve(projectRoot);
  const resolvedNextOutputRoot = resolve(nextOutputRoot);
  const markerPaths = buildMarkerPaths(resolvedNextOutputRoot);
  const missingMarkers = markerPaths.filter((filePath) => !existsSync(filePath));
  if (missingMarkers.length > 0) {
    fail(
      `A current Next build is required; missing build marker(s): ${missingMarkers
        .map((filePath) => relative(resolvedProjectRoot, filePath))
        .join(", ")}.`,
    );
  }

  const staticRoot = join(resolvedNextOutputRoot, "static");
  const staticFiles = collectFiles(staticRoot, () => true);
  if (staticFiles.length === 0) {
    fail("A current Next build is required; the client static artifact is missing.");
  }

  const traceFiles = collectFiles(
    join(resolvedNextOutputRoot, "server"),
    (_filePath, fileName) => fileName.endsWith(".nft.json"),
  );
  if (traceFiles.length === 0) {
    fail("A current Next build is required; no server route traces were found.");
  }

  const markerMtime = Math.min(
    ...markerPaths.map((filePath) => statSync(filePath).mtimeMs),
  );
  const staleInputs = buildInputPaths(resolvedProjectRoot).filter(
    (filePath) => statSync(filePath).mtimeMs > markerMtime,
  );
  if (staleInputs.length > 0) {
    fail(
      `The Next build is stale; rebuild after changed input(s): ${staleInputs
        .map((filePath) => relative(resolvedProjectRoot, filePath))
        .join(", ")}.`,
    );
  }

  return {
    status: "current",
    markerPaths: markerPaths.map((filePath) => relative(resolvedProjectRoot, filePath)),
    staticFileCount: staticFiles.length,
    traceFileCount: traceFiles.length,
  };
}

function protectedAssetContents() {
  return ASSET_PATHS.map((assetPath) => {
    if (!existsSync(assetPath)) {
      fail(`Protected password screening asset is missing: ${relative(PROJECT_ROOT, assetPath)}.`);
    }
    const bytes = readFileSync(assetPath);
    return {
      path: assetPath,
      bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  });
}

export function findDirectClientAssetMarkers(source) {
  return CLIENT_ASSET_MARKERS.filter((marker) => source.includes(marker));
}

function clientReachableSourceFiles(graph) {
  const roots = graph.files.filter((filePath) =>
    sourceStartsWithUseClient(readFileSync(filePath, "utf8")),
  );
  const queue = [...roots];
  const visited = new Set(roots);
  while (queue.length > 0) {
    const filePath = queue.shift();
    for (const importedPath of graph.edges.get(filePath) ?? []) {
      if (visited.has(importedPath)) {
        continue;
      }
      visited.add(importedPath);
      queue.push(importedPath);
    }
  }
  return [...visited];
}

function directClientSourceAssetReferences(graph) {
  return clientReachableSourceFiles(graph).flatMap((filePath) => {
    const markers = findDirectClientAssetMarkers(readFileSync(filePath, "utf8"));
    return markers.length > 0
      ? [{ importer: relative(PROJECT_ROOT, filePath), markers }]
      : [];
  });
}

function scanBrowserServedFiles(files, resolvedProjectRoot, protectedAssets, label) {
  for (const filePath of files) {
    if (CLIENT_ASSET_MARKERS.includes(basename(filePath))) {
      fail(`A password screening asset was emitted into a ${label}: ${relative(resolvedProjectRoot, filePath)}.`);
    }
    const bytes = readFileSync(filePath);
    for (const marker of CLIENT_ASSET_MARKERS) {
      if (bytes.includes(Buffer.from(marker, "utf8"))) {
        fail(`A ${label} contains the password screening asset marker ${marker}.`);
      }
    }
    const clientHash = createHash("sha256").update(bytes).digest("hex");
    for (const asset of protectedAssets) {
      if (clientHash === asset.sha256 || bytes.includes(asset.bytes)) {
        fail(
          `A ${label} contains protected password screening asset bytes: ${relative(resolvedProjectRoot, filePath)}.`,
        );
      }
    }
  }
}

export function checkClientBundlesAt(nextOutputRoot, projectRoot = PROJECT_ROOT) {
  const resolvedNextOutputRoot = resolve(nextOutputRoot);
  const resolvedProjectRoot = resolve(projectRoot);
  const staticRoot = join(resolvedNextOutputRoot, "static");
  if (!existsSync(staticRoot)) {
    fail("A current Next build is required; the client static artifact is missing.");
  }
  const clientFiles = collectFiles(
    staticRoot,
    () => true,
  );
  if (clientFiles.length === 0) {
    fail("A current Next build is required; the client static artifact is empty.");
  }
  scanBrowserServedFiles(
    clientFiles,
    resolvedProjectRoot,
    protectedAssetContents(),
    "client bundle",
  );
  return { status: "scanned", fileCount: clientFiles.length };
}

function checkClientBundles() {
  return checkClientBundlesAt(NEXT_OUTPUT_ROOT, PROJECT_ROOT);
}

export function checkPublicAssetsAt(projectRoot = PROJECT_ROOT) {
  const resolvedProjectRoot = resolve(projectRoot);
  const publicRoot = join(resolvedProjectRoot, "public");
  const publicFiles = collectFiles(publicRoot, () => true);
  scanBrowserServedFiles(
    publicFiles,
    resolvedProjectRoot,
    protectedAssetContents(),
    "public browser asset",
  );
  return { status: "scanned", fileCount: publicFiles.length };
}

function routeInfoForSource(filePath) {
  const projectRelative = relative(PROJECT_ROOT, filePath).replaceAll("\\", "/");
  const fileName = basename(filePath);
  if (projectRelative.startsWith("src/app/") && /^route\.[^.]+$/.test(fileName)) {
    const routeDirectory = relative(
      join(PROJECT_ROOT, "src/app"),
      dirname(filePath),
    ).replaceAll("\\", "/");
    const routeSegments = routeDirectory === "."
      ? []
      : routeDirectory
        .split("/")
        .filter((segment) => segment && !/^\([^/]+\)$/.test(segment));
    return {
      kind: "app",
      sourcePath: filePath,
      routePath: routeSegments.length > 0 ? `/${routeSegments.join("/")}` : "/",
      tracePath: join(
        NEXT_OUTPUT_ROOT,
        "server/app",
        ...routeSegments,
        "route.js.nft.json",
      ),
    };
  }
  if (projectRelative.startsWith("src/pages/") && !fileName.startsWith("_")) {
    const pageRelative = relative(
      join(PROJECT_ROOT, "src/pages"),
      filePath,
    ).replaceAll("\\", "/");
    const pageSegments = pageRelative.split("/");
    const leaf = pageSegments.pop().replace(/\.[^.]+$/, "");
    if (!leaf) {
      return undefined;
    }
    const routeSegments = leaf === "index"
      ? pageSegments
      : [...pageSegments, leaf];
    return {
      kind: "pages",
      sourcePath: filePath,
      routePath: routeSegments.length > 0 ? `/${routeSegments.join("/")}` : "/",
      tracePath: join(
        NEXT_OUTPUT_ROOT,
        "server/pages",
        ...pageSegments,
        `${leaf}.js.nft.json`,
      ),
    };
  }
  return undefined;
}

function routePathForTrace(nextOutputRoot, tracePath) {
  const resolvedTracePath = resolve(tracePath);
  const appRoot = resolve(nextOutputRoot, "server/app");
  const appRelative = relative(appRoot, resolvedTracePath).replaceAll("\\", "/");
  if (appRelative !== ".." && !appRelative.startsWith("../") && appRelative.endsWith("/route.js.nft.json")) {
    const routeDirectory = appRelative.slice(0, -"/route.js.nft.json".length);
    return routeDirectory ? `/${routeDirectory}` : "/";
  }

  const pagesRoot = resolve(nextOutputRoot, "server/pages");
  const pagesRelative = relative(pagesRoot, resolvedTracePath).replaceAll("\\", "/");
  if (pagesRelative !== ".." && !pagesRelative.startsWith("../") && pagesRelative.endsWith(".js.nft.json")) {
    const routePath = pagesRelative.slice(0, -".js.nft.json".length);
    return routePath ? `/${routePath}` : "/";
  }
  return undefined;
}

function readTraceRecord(tracePath) {
  let trace;
  try {
    trace = JSON.parse(readFileSync(tracePath, "utf8"));
  } catch {
    fail(`Generated server trace is not valid JSON: ${relative(PROJECT_ROOT, tracePath)}.`);
  }
  if (
    !trace ||
    !Array.isArray(trace.files) ||
    trace.files.some((file) => typeof file !== "string")
  ) {
    fail(`Generated server trace has no auditable file list: ${relative(PROJECT_ROOT, tracePath)}.`);
  }
  return trace;
}

export function checkGeneratedRouteTraceRecords(records) {
  const assetTraceRoutes = [];
  for (const record of records) {
    const includedAssets = ASSET_PATHS.filter((assetPath) =>
      record.files.some((filePath) => resolve(record.traceDirectory, filePath) === assetPath),
    );
    if (includedAssets.length === 0) {
      continue;
    }
    if (!PASSWORD_SETTER_ROUTE_PATHS.includes(record.routePath)) {
      fail(
        `A password screening asset appears in an unintended route trace or an unmapped route trace: ${record.routePath ?? "<unmapped>"}.`,
      );
    }
    if (includedAssets.length !== ASSET_PATHS.length) {
      fail(
        `Password setter trace ${record.routePath} must include both password screening assets.`,
      );
    }
    if (assetTraceRoutes.some(({ routePath }) => routePath === record.routePath)) {
      fail(`Multiple password screening traces map to the same setter route: ${record.routePath}.`);
    }
    assetTraceRoutes.push({
      routePath: record.routePath,
      assets: includedAssets.map((assetPath) => relative(PROJECT_ROOT, assetPath)),
    });
  }
  const actualRoutes = new Set(
    assetTraceRoutes.map(({ routePath }) => routePath),
  );
  const missingRoutes = PASSWORD_SETTER_ROUTE_PATHS.filter(
    (routePath) => !actualRoutes.has(routePath),
  );
  const extraRoutes = [...actualRoutes].filter(
    (routePath) => !PASSWORD_SETTER_ROUTE_PATHS.includes(routePath),
  );
  if (missingRoutes.length > 0 || extraRoutes.length > 0) {
    fail(
      `Password screening asset trace set must equal the three setter routes; missing: ${missingRoutes.join(", ") || "none"}; extra: ${extraRoutes.join(", ") || "none"}.`,
    );
  }
  return {
    status: "checked",
    assetTraceCount: assetTraceRoutes.length,
    assetTraceRoutes,
  };
}

export function checkGeneratedRouteTracesAt(nextOutputRoot) {
  const resolvedNextOutputRoot = resolve(nextOutputRoot);
  const traceFiles = collectFiles(
    join(resolvedNextOutputRoot, "server"),
    (_filePath, fileName) => fileName.endsWith(".nft.json"),
  );
  if (traceFiles.length === 0) {
    fail("A current Next build is required; no server route traces were found.");
  }
  const records = traceFiles
    .map((tracePath) => ({
      tracePath,
      routePath: routePathForTrace(resolvedNextOutputRoot, tracePath),
      traceDirectory: dirname(tracePath),
      files: readTraceRecord(tracePath).files,
    }));
  if (!records.some((record) => record.routePath !== undefined)) {
    fail("A current Next build contains no auditable application route traces.");
  }
  return {
    traceFileCount: traceFiles.length,
    ...checkGeneratedRouteTraceRecords(records),
  };
}

function relevantPolicyRoutes(graph) {
  const routes = [];
  for (const filePath of graph.files) {
    const route = routeInfoForSource(filePath);
    if (!route || !pathToPolicy(graph, filePath)) {
      continue;
    }
    routes.push(route);
  }
  return routes.sort((left, right) => left.routePath.localeCompare(right.routePath));
}

function routeHasAssetInclude(routePath, routeMatchers) {
  return routeMatchers.some(({ matcher, patterns }) =>
    matcher(routePath) &&
    ASSET_RELATIVE_PATHS.every((assetPath) => patterns.includes(assetPath)),
  );
}

function checkServerTraces(importers, traceConfig, generatedTraceEvidence) {
  if (importers.serverImporters.length === 0) {
    return {
      status: "preintegration-no-real-password-policy-importers",
      traceCount: generatedTraceEvidence.assetTraceCount,
      relevantRoutes: generatedTraceEvidence.assetTraceRoutes.map(
        ({ routePath }) => routePath,
      ),
    };
  }
  const routes = relevantPolicyRoutes(importers.graph);
  if (routes.length === 0) {
    fail("Password policy importers exist, but no server route reaches the policy module.");
  }
  const outOfBoundary = routes.filter(
    ({ routePath }) => !routeHasAssetInclude(routePath, traceConfig.routeMatchers),
  );
  if (outOfBoundary.length > 0) {
    fail(
      `A server route reaches password-policy.ts outside the configured setter trace globs: ${outOfBoundary
        .map(({ routePath }) => routePath)
        .join(", ")}.`,
    );
  }
  for (const { routePath, tracePath } of routes) {
    if (!existsSync(tracePath)) {
      fail(
        `Password policy route ${routePath} has no generated server trace: ${relative(
          PROJECT_ROOT,
          tracePath,
        )}.`,
      );
    }
    let trace;
    try {
      trace = JSON.parse(readFileSync(tracePath, "utf8"));
    } catch {
      fail(`Generated server trace is not valid JSON: ${relative(PROJECT_ROOT, tracePath)}.`);
    }
    if (!trace || !Array.isArray(trace.files) || trace.files.some((file) => typeof file !== "string")) {
      fail(`Generated server trace has no auditable file list: ${relative(PROJECT_ROOT, tracePath)}.`);
    }
    const resolvedFiles = new Set(
      trace.files.map((file) => resolve(dirname(tracePath), file)),
    );
    for (const assetPath of ASSET_PATHS) {
      if (!resolvedFiles.has(assetPath)) {
        fail(`Generated server trace omits ${relative(PROJECT_ROOT, assetPath)}: ${relative(PROJECT_ROOT, tracePath)}.`);
      }
    }
  }
  return {
    status: "checked",
    traceCount: routes.length,
    relevantRoutes: routes.map(({ routePath }) => routePath),
  };
}

function transpile(sourcePath, targetPath) {
  const result = ts.transpileModule(readFileSync(sourcePath, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      sourceMap: false,
    },
    fileName: sourcePath,
    reportDiagnostics: true,
  });
  if (result.diagnostics && result.diagnostics.length > 0) {
    fail(`The isolated server loader could not transpile ${relative(PROJECT_ROOT, sourcePath)}.`);
  }
  writeFileSync(targetPath, result.outputText, "utf8");
}

async function checkIsolatedServerLoader() {
  const temporaryRoot = mkdtempSync(join(tmpdir(), "lv-zion-password-policy-bundle-"));
  const temporaryModuleDirectory = join(temporaryRoot, "src/lib/partner");
  const temporaryServerOnlyDirectory = join(temporaryRoot, "node_modules/server-only");
  // password-policy.ts resolves its default asset paths with
  // `path.join(process.cwd(), "src/lib/partner", <fileName>)`, not
  // `import.meta.url`, so true isolation from the real project tree
  // requires actually changing the working directory to the temporary root
  // (which mirrors that same "src/lib/partner" layout) before importing the
  // transpiled module, and restoring it afterward no matter what happens.
  const originalCwd = process.cwd();
  try {
    mkdirSync(temporaryModuleDirectory, { recursive: true });
    mkdirSync(temporaryServerOnlyDirectory, { recursive: true });
    writeFileSync(
      join(temporaryRoot, "package.json"),
      JSON.stringify({ type: "module" }) + "\n",
      "utf8",
    );
    writeFileSync(
      join(temporaryServerOnlyDirectory, "package.json"),
      JSON.stringify({
        name: "server-only",
        type: "module",
        exports: "./index.js",
      }) + "\n",
      "utf8",
    );
    writeFileSync(
      join(temporaryServerOnlyDirectory, "index.js"),
      "export {};\n",
      "utf8",
    );

    const temporaryContractPath = join(
      temporaryModuleDirectory,
      "password-policy-contract.js",
    );
    const temporaryPolicyPath = join(
      temporaryModuleDirectory,
      "password-policy.js",
    );
    transpile(CONTRACT_SOURCE_PATH, temporaryContractPath);
    transpile(POLICY_SOURCE_PATH, temporaryPolicyPath);
    const policySource = readFileSync(temporaryPolicyPath, "utf8").replace(
      /from ["']\.\/password-policy-contract["']/g,
      'from "./password-policy-contract.js"',
    );
    writeFileSync(temporaryPolicyPath, policySource, "utf8");
    copyFileSync(ASSET_PATHS[0], join(temporaryModuleDirectory, basename(ASSET_PATHS[0])));
    copyFileSync(ASSET_PATHS[1], join(temporaryModuleDirectory, basename(ASSET_PATHS[1])));

    process.chdir(temporaryRoot);
    const loaded = await import(
      `${pathToFileURL(temporaryPolicyPath).href}?bundle-check=${Date.now()}`,
    );
    const expectedIsolatedAssetPath = realpathSync(
      join(temporaryModuleDirectory, basename(ASSET_PATHS[0])),
    );
    if (realpathSync(loaded.DEFAULT_PASSWORD_BLOCKLIST_PATH) !== expectedIsolatedAssetPath) {
      fail("The isolated server loader did not resolve its default asset path against the isolated root.");
    }
    loaded.resetPasswordPolicyForTests();
    const sample = String.fromCodePoint(0x1f642).repeat(15);
    const result = loaded.screenNewPassword(sample);
    if (
      !result ||
      result.ok !== true ||
      result.password !== sample ||
      result.scalarCount !== 15 ||
      loaded.getPasswordPolicyLoadCountForTests() !== 1
    ) {
      fail("The isolated server loader did not preserve or screen a valid password as expected.");
    }
    return "passed";
  } finally {
    process.chdir(originalCwd);
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
}

function allocateLoopbackPort() {
  return new Promise((resolvePort, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (!address || typeof address === "string") {
        probe.close();
        reject(new Error("Password policy bundle check could not allocate a loopback port."));
        return;
      }
      const { port } = address;
      probe.close(() => resolvePort(port));
    });
  });
}

function waitForRuntimeProbeServer(port, child, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolveReady, reject) => {
    let settled = false;
    const onExit = (code, signal) => {
      if (settled) return;
      settled = true;
      reject(
        new Error(
          `The runtime password-screening probe server exited before it was ready (code ${code}, signal ${signal}).`,
        ),
      );
    };
    child.once("exit", onExit);
    const attempt = () => {
      if (settled) return;
      if (Date.now() > deadline) {
        settled = true;
        child.off("exit", onExit);
        reject(new Error("The runtime password-screening probe server did not become ready in time."));
        return;
      }
      const socket = net.connect({ host: "127.0.0.1", port }, () => {
        socket.end();
        if (settled) return;
        settled = true;
        child.off("exit", onExit);
        resolveReady();
      });
      socket.once("error", () => {
        socket.destroy();
        setTimeout(attempt, 100);
      });
    };
    attempt();
  });
}

async function terminateRuntimeProbeServer(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  child.kill("SIGTERM");
  await new Promise((resolveTermination) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
      resolveTermination();
    }, 5000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolveTermination();
    });
  });
}

/**
 * Boots the just-built production server straight from the `.next` output
 * that the rest of this file already checked, and asks a real password
 * setter route to screen a password known to be in the pinned blocklist.
 *
 * This is deliberately the one check in this file that resolves the asset
 * the same way the Next.js runtime resolves it: by running that runtime,
 * rather than re-deriving a path or reverse-engineering a bundler-specific
 * compiled chunk id (which is exactly the kind of thing that silently
 * differs between Turbopack and webpack). It exists because every other
 * check here, including the isolated-source loader and the generated
 * server-trace file contents, already passed on a build that returned 503
 * "Password setup is temporarily unavailable" on every real request:
 * `password-policy.ts`'s two `new URL(..., import.meta.url)` asset paths
 * silently resolved to the SAME wrong bundled module under Turbopack's
 * Next 16 default build, and nothing else here noticed.
 *
 * The enroll route validates a submitted password before it ever reads the
 * database (any non-empty enrollment cookie reaches password screening even
 * when the token itself does not exist there), so this probe needs no real
 * database and no production secret; it uses the same kind of fictional,
 * self-contained credentials the LV Zion E2E launchers use.
 */
export async function checkRuntimeAssetResolutionAt(projectRoot, nextOutputRoot) {
  const resolvedProjectRoot = resolve(projectRoot);
  const resolvedNextOutputRoot = resolve(nextOutputRoot);
  if (!existsSync(join(resolvedNextOutputRoot, "BUILD_ID"))) {
    fail("A current Next build is required for the runtime password-screening probe.");
  }
  const nextBinary = join(resolvedProjectRoot, "node_modules/next/dist/bin/next");
  if (!existsSync(nextBinary)) {
    fail("The runtime password-screening probe could not find the Next binary.");
  }
  const port = await allocateLoopbackPort();
  const temporaryRoot = mkdtempSync(join(tmpdir(), "lv-zion-password-policy-runtime-probe-"));
  const environment = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: "production",
    LV_ZION_TEST_MODE: "true",
    NEXT_TELEMETRY_DISABLED: "1",
    __NEXT_PROCESSED_ENV: "true",
    npm_config_cache: process.env.npm_config_cache ?? join(temporaryRoot, "npm-cache"),
    SQLITE_PATH: join(temporaryRoot, "runtime-probe.sqlite"),
    ...RUNTIME_PROBE_FICTIONAL_ENVIRONMENT,
    NEXT_PUBLIC_APP_URL: `http://127.0.0.1:${port}`,
  };
  const child = spawn(
    process.execPath,
    [nextBinary, "start", "--hostname", "127.0.0.1", "--port", String(port)],
    { cwd: resolvedProjectRoot, env: environment, stdio: ["ignore", "pipe", "pipe"] },
  );
  let stderr = "";
  child.stderr?.on("data", (chunk) => {
    stderr += chunk.toString("utf8");
  });
  try {
    await waitForRuntimeProbeServer(port, child);
    let response;
    try {
      response = await fetch(`http://127.0.0.1:${port}${RUNTIME_PROBE_ROUTE_PATH}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: RUNTIME_PROBE_ENROLLMENT_COOKIE,
        },
        body: JSON.stringify({
          password: RUNTIME_PROBE_BLOCKLISTED_PASSWORD,
          confirmPassword: RUNTIME_PROBE_BLOCKLISTED_PASSWORD,
        }),
      });
    } catch (error) {
      fail(
        `The runtime password-screening probe could not reach the built server: ${error instanceof Error ? error.message : String(error)}${stderr ? `\n${stderr}` : ""}`,
      );
    }
    let body;
    try {
      body = await response.json();
    } catch {
      fail(
        `The runtime password-screening probe returned a non-JSON response (status ${response.status}).${stderr ? `\n${stderr}` : ""}`,
      );
    }
    const code = body?.error?.code;
    if (code === "password_unavailable") {
      fail(
        "The built server cannot read the password screening asset at runtime " +
          `(status ${response.status}, code ${code}). Check how password-policy.ts resolves ` +
          "DEFAULT_PASSWORD_BLOCKLIST_PATH and DEFAULT_PASSWORD_BLOCKLIST_METADATA_PATH under this bundler.",
      );
    }
    if (response.status !== 400 || code !== "weak_password") {
      fail(
        "The runtime password-screening probe did not reject the known blocklisted password as expected " +
          `(status ${response.status}, code ${code ?? "<none>"}).`,
      );
    }
    return { status: "probed", port, code };
  } finally {
    await terminateRuntimeProbeServer(child);
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
}

function checkRuntimeAssetResolution() {
  return checkRuntimeAssetResolutionAt(PROJECT_ROOT, NEXT_OUTPUT_ROOT);
}

export async function checkPasswordPolicyBundle() {
  const assetResult = checkPasswordBlocklist();
  const traceConfig = checkTracingConfig();
  const buildArtifact = checkCurrentBuildArtifactAt(
    PROJECT_ROOT,
    NEXT_OUTPUT_ROOT,
  );
  const policySource = readFileSync(POLICY_SOURCE_PATH, "utf8");
  if (!policySource.startsWith('import "server-only";')) {
    fail("password-policy.ts must begin with the server-only boundary.");
  }
  const importers = policyImporters();
  if (
    importers.clientImporters.length > 0 ||
    importers.clientReachability.length > 0 ||
    importers.clientAssetReferences.length > 0
  ) {
    fail("A client source imports the server-only password policy or references its screening assets.");
  }
  const clientBundles = checkClientBundles();
  const publicAssets = checkPublicAssetsAt(PROJECT_ROOT);
  const generatedTraceEvidence = checkGeneratedRouteTracesAt(NEXT_OUTPUT_ROOT);
  const isolatedLoader = await checkIsolatedServerLoader();
  const traces = checkServerTraces(
    importers,
    traceConfig,
    generatedTraceEvidence,
  );
  const runtimeAssetResolution = await checkRuntimeAssetResolution();
  return {
    assetCount: assetResult.outputCount,
    traceConfig,
    buildArtifact,
    isolatedLoader,
    serverImporterCount: importers.serverImporters.length,
    generatedTraceEvidence,
    traces,
    clientBundles,
    publicAssets,
    runtimeAssetResolution,
  };
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : "";
if (invokedPath === import.meta.url) {
  try {
    const result = await checkPasswordPolicyBundle();
    console.log(
      [
        "Password policy bundle check passed.",
        `Configured password setter trace globs: ${result.traceConfig.routeKeys.length}, ${result.traceConfig.assetCount} assets each.`,
        `Current build artifact: ${result.buildArtifact.status} (${result.buildArtifact.traceFileCount} route traces, ${result.buildArtifact.staticFileCount} client files).`,
        `Isolated server loader: ${result.isolatedLoader}.`,
        `Real server password-policy importers: ${result.serverImporterCount}.`,
        `Generated route traces: ${result.traces.status}${result.traces.traceCount ? ` (${result.traces.traceCount})` : ""}.`,
        `Client bundle scan: ${result.clientBundles.status}${result.clientBundles.fileCount ? ` (${result.clientBundles.fileCount} files)` : ""}.`,
        `Public asset scan: ${result.publicAssets.status}${result.publicAssets.fileCount ? ` (${result.publicAssets.fileCount} files)` : ""}.`,
        `Runtime password-screening probe: ${result.runtimeAssetResolution.status} (code ${result.runtimeAssetResolution.code}).`,
      ].join("\n"),
    );
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : "Password policy bundle check failed.",
    );
    process.exitCode = 1;
  }
}
