import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";

// Inline links are found by their "](target)" end, which also covers wrapped
// link text and images nested in links. Targets may hold one pair of parentheses.
const linkPatterns = [
  /\]\(((?:[^()\r\n]|\([^()\r\n]*\))*)\)/g,
  /^ {0,3}\[(?!\^)[^\]\r\n]+\]:[ \t]*(<[^>\r\n]*>|\S+)/gm,
  /<img\b[^>]*?\ssrc\s*=\s*["']([^"']*)["']/g,
];

export function documentationLinkFailures(root, path, markdownContents) {
  const failures = [];
  for (const target of linkTargets(markdownContents.get(path))) {
    try {
      verifyLink(root, failures, path, target, markdownContents);
    } catch (error) {
      if (!(error instanceof URIError)) throw error;
      failures.push(`${relative(root, path)} links to malformed ${target}`);
    }
  }
  return failures;
}

/**
 * Existing link targets that are not published: neither a tracked file nor a
 * directory with tracked files. `trackedPaths` are `git ls-files` entries.
 */
export function trackedTargetFailures(
  root,
  path,
  markdownContents,
  trackedPaths,
) {
  return linkTargets(markdownContents.get(path))
    .filter((target) => !isExternalTarget(target))
    .map((target) => resolveTarget(root, path, target).target)
    .filter((target) => existsSync(target))
    .map((target) => relative(root, target).replaceAll("\\", "/"))
    .filter(
      (display) =>
        display !== "" &&
        !display.startsWith("..") &&
        !trackedPaths.some(
          (tracked) => tracked === display || tracked.startsWith(`${display}/`),
        ),
    )
    .map((display) => `${relative(root, path)} links to untracked ${display}`);
}

function linkTargets(contents) {
  return linkPatterns.flatMap((pattern) =>
    [...contents.matchAll(pattern)].map((match) =>
      match[1].trim().replace(/^<|>$/g, ""),
    ),
  );
}

function verifyLink(root, failures, path, rawTarget, markdownContents) {
  if (isExternalTarget(rawTarget)) return;
  const { rawFile, rawAnchor, target } = resolveTarget(root, path, rawTarget);
  if (relative(root, target).startsWith("..")) {
    failures.push(`${relative(root, path)} links outside the repository`);
    return;
  }
  if (!existsSync(target)) {
    failures.push(
      `${relative(root, path)} links to missing ${rawFile || rawTarget}`,
    );
    return;
  }
  verifyAnchor(root, failures, path, target, rawAnchor, markdownContents);
}

function isExternalTarget(rawTarget) {
  return !rawTarget || /^(?:https?:|mailto:|data:|\/\/)/i.test(rawTarget);
}

/** A leading "/" is relative to the repository root, as on GitHub. */
function resolveTarget(root, path, rawTarget) {
  const [rawFile, rawAnchor] = rawTarget.split("#", 2);
  if (!rawFile) return { rawFile, rawAnchor, target: path };
  const file = decodeURIComponent(rawFile);
  const target = file.startsWith("/")
    ? resolve(root, `.${file}`)
    : resolve(dirname(path), file);
  return { rawFile, rawAnchor, target };
}

function verifyAnchor(
  root,
  failures,
  path,
  target,
  rawAnchor,
  markdownContents,
) {
  if (!rawAnchor || extname(target) !== ".md") return;
  const anchors = markdownAnchors(
    markdownContents.get(target) ?? readFileSync(target, "utf8"),
  );
  if (anchors.has(decodeURIComponent(rawAnchor).toLowerCase())) return;
  failures.push(
    `${relative(root, path)} links to missing anchor #${rawAnchor} in ${relative(root, target)}`,
  );
}

function markdownAnchors(contents) {
  const anchors = new Set();
  const counts = new Map();
  for (const line of linesOutsideFences(contents)) {
    const match = /^(?:#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (!match) continue;
    const base = headingAnchor(match[1]);
    const storedCount = counts.get(base);
    const count = storedCount === undefined ? 0 : storedCount;
    counts.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  return anchors;
}

function linesOutsideFences(contents) {
  let fence;
  return contents.split("\n").filter((line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence) {
      fence = marker?.[1];
      return !marker;
    }
    if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
    return false;
  });
}

/** Keeps underscores inside words and one hyphen for every space. */
function headingAnchor(heading) {
  return heading
    .trim()
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(?<![\p{L}\p{N}])_+([^_]+)_+(?![\p{L}\p{N}])/gu, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replaceAll(" ", "-");
}
