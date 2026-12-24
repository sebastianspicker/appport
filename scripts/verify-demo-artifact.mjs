#!/usr/bin/env node

import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";

const textExtensions = new Set([
  ".css",
  ".html",
  ".js",
  ".json",
  ".svg",
  ".txt",
]);
const allowedExtensions = new Set([".css", ".html", ".js", ".woff2"]);
// The OFL requires its notice with every copy of the fonts.
const fontLicense = "licenses/atkinson-hyperlegible-OFL.txt";
// The only image file. A browser runs scripts in an SVG that is opened directly, outside the
// page's policy, so the icon may hold nothing but plain shapes.
const favicon = "favicon.svg";
const plainShape =
  /<(?:svg|rect|path)(?:\s+(?:xmlns|width|height|viewBox|x|y|rx|fill|fill-rule|stroke|stroke-width|d)="[\w\s.:/#-]*")*\s*\/?>|<\/svg>/g;
export const expectedDemoPolicy =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'; manifest-src 'none'";
export const expectedClientPolicy =
  "default-src 'self'; connect-src 'none'; img-src 'self' data:; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";
// Text patterns over source and compiled output. An aliased `fetch` is not
// matched; only the Content-Security-Policy stops that one.
const forbidden = [
  [/@tauri-apps/i, "Tauri package reference"],
  [/__TAURI/i, "Tauri runtime reference"],
  [/APPPORT_RELUTION_/i, "Relution environment reference"],
  [/X-User-Access-Token/i, "Relution credential header"],
  [
    /\b(?:initial_view|list_apps|load_catalog|load_app_icon|request_action|get_action|sign_out|support_details|generate_support_bundle|open_support_folder|open_relution_portal)\b/,
    "native command name",
  ],
  [
    /\btype["']?\s*[:=]\s*["'`]password["'`]|\btype=password\b/i,
    "password field",
  ],
  [
    /\bname["']?\s*[:=]\s*["'`][^"'`]*(?:token(?!iz)|secret(?!ar))/i,
    "credential-named field",
  ],
  [/\bfetch\s*\(/, "Fetch API call"],
  [
    /\b(?:XMLHttpRequest|WebSocket|EventSource|sendBeacon|RTCPeerConnection|WebTransport)\b/,
    "network API",
  ],
  [
    /\b(?:localStorage|sessionStorage|serviceWorker|SharedWorker|indexedDB|cookieStore)\b|\bdocument(?:\.|\[["'`])cookie\b|\bcaches\.\w+\s*\(|\bnavigator\.storage\b/,
    "persistent browser API",
  ],
];

export function demoArtifactFailures(root) {
  const failures = [];
  const artifactRoot = join(root, "apps/web-demo/dist");
  if (!existsSync(artifactRoot)) {
    return ["apps/web-demo/dist is missing"];
  }
  const paths = walk(artifactRoot);
  verifyArtifactFiles(failures, root, paths);
  if (!existsSync(join(artifactRoot, fontLicense))) {
    failures.push(`apps/web-demo/dist/${fontLicense} is missing`);
  }
  verifyIndex(failures, artifactRoot, paths);
  verifyProductionCsp(failures, root);
  return failures;
}

function walk(directory) {
  const paths = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    paths.push(path);
    if (entry.isDirectory()) paths.push(...walk(path));
  }
  return paths;
}

function verifyArtifactFiles(failures, root, paths) {
  for (const path of paths) {
    const stats = lstatSync(path);
    const display = relative(root, path);
    if (stats.isSymbolicLink()) {
      failures.push(`${display} is a symbolic link`);
      continue;
    }
    if (!stats.isFile()) continue;
    const extension = extname(path).toLowerCase();
    const fault = fileTypeFault(path, display, extension);
    if (fault) failures.push(`${display} ${fault}`);
    if (!textExtensions.has(extension)) continue;
    const contents = readFileSync(path, "utf8");
    for (const [pattern, label] of forbidden) {
      if (pattern.test(contents)) failures.push(`${display} contains ${label}`);
    }
  }
}

function fileTypeFault(path, display, extension) {
  if (extension === ".map") return "is a source map";
  if (isArtifact(display, favicon))
    return isPlainDrawing(path) ? undefined : "holds more than plain shapes";
  return allowedExtensions.has(extension) || isArtifact(display, fontLicense)
    ? undefined
    : "has an unexpected file type";
}

function isArtifact(display, name) {
  return display.replaceAll("\\", "/") === `apps/web-demo/dist/${name}`;
}

function isPlainDrawing(path) {
  return readFileSync(path, "utf8").replace(plainShape, "").trim() === "";
}

function verifyIndex(failures, artifactRoot, paths) {
  const indexPath = join(artifactRoot, "index.html");
  let index = "";
  try {
    index = readFileSync(indexPath, "utf8");
  } catch {
    failures.push("apps/web-demo/dist/index.html is missing");
  }
  const policies = contentPolicies(index);
  if (policies.length !== 1 || policies[0] !== expectedDemoPolicy) {
    failures.push("demo CSP differs from the expected policy");
  }
  if (
    !index.includes('data-demo-build="appport-synthetic-demo"') &&
    !allText(paths).includes("appport-synthetic-demo")
  ) {
    failures.push("demo build marker is missing");
  }
  for (const value of assetUrls(index)) {
    if (!value.startsWith("./") && !value.startsWith("#")) {
      failures.push(`index.html contains non-relative asset ${value}`);
    }
  }
}

/** Everything that may stand before the policy. Any other markup closes or fills the head. */
const headStart =
  /^(?:\s|<!doctype[^>]*>|<title>[^<]*<\/title>|<(?:html|head|meta|link)\b(?:[^>"']|"[^"]*"|'[^']*')*>)*/i;

/**
 * The `content` of every CSP meta element that a browser applies to the whole page: in the
 * head, before the first script.
 */
function contentPolicies(html) {
  const [markup] = headStart.exec(html.replace(/<!--[\s\S]*?(?:-->|$)/g, ""));
  return [...markup.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)]
    .map(([tag]) => attributes(tag))
    .filter(
      (meta) =>
        meta.get("http-equiv")?.toLowerCase() === "content-security-policy",
    )
    .map((meta) => meta.get("content"));
}

/** Of repeated attributes, browsers use the first, so the last one read here wins. */
function attributes(tag) {
  return new Map(
    [...tag.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
      .map(([, name, double, single]) => [name.toLowerCase(), double ?? single])
      .reverse(),
  );
}

function assetUrls(html) {
  const pattern =
    /\b(src|href|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
  return [...html.matchAll(pattern)].flatMap(
    ([, name, double, single, bare]) => {
      const value = double ?? single ?? bare;
      return name.toLowerCase() === "srcset"
        ? value.split(",").map((entry) => entry.trim().split(/\s+/)[0])
        : [value];
    },
  );
}

function verifyProductionCsp(failures, root) {
  const configurationPath = join(
    root,
    "apps/windows-client/src-tauri/tauri.conf.json",
  );
  let configuration = {};
  try {
    configuration = JSON.parse(readFileSync(configurationPath, "utf8"));
  } catch {
    failures.push("production Tauri configuration is missing");
  }
  if (configuration.app?.security?.csp !== expectedClientPolicy) {
    failures.push("production Tauri CSP differs from the expected policy");
  }
}

function allText(paths) {
  return paths
    .filter(
      (path) =>
        lstatSync(path).isFile() &&
        textExtensions.has(extname(path).toLowerCase()),
    )
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");
}

function run() {
  const root = resolve(import.meta.dirname, "..");
  const failures = demoArtifactFailures(root);
  if (failures.length) {
    console.error(failures.map((failure) => `- ${failure}`).join("\n"));
    process.exitCode = 1;
  } else {
    console.log("GitHub Pages demo artifact isolation verified.");
  }
}

if (import.meta.main) run();
