// Layer rules for the Rust crate: which paths each layer may use.

export const rustRoot = "apps/windows-client/src-tauri/src";

const topLevelModules = new Set([
  "application",
  "bin",
  "build_config.rs",
  "domain",
  "error.rs",
  "infrastructure",
  "interface",
  "lib.rs",
  "main.rs",
  "qualification",
  "qualification.rs",
  "self_check.rs",
]);

/** A new top-level module would get no layer rule until it is added here. */
export function unknownRustModuleFailures(names) {
  return names
    .filter((name) => !name.startsWith(".") && !topLevelModules.has(name))
    .map((name) => `${rustRoot}/${name} is not a known top-level module`);
}

export function rustSourceFailures(relativePath, source) {
  const failures = [];
  const code = rustCode(source);
  const crate = [
    ...rustPaths(code, "crate"),
    ...relativeRustPaths(code, modulePath(relativePath)),
  ];
  const layers = new Set(crate.map(([layer]) => layer));
  verifyRustGlobImports(failures, relativePath, code);
  verifyRustRenames(failures, relativePath, code, crate);
  verifyPureDomainBoundary(failures, relativePath, code, layers);
  verifyInterfaceDependencies(failures, relativePath, layers);
  verifyRelutionDtoBoundary(failures, relativePath, code, crate);
  verifyInfrastructureBoundary(failures, relativePath, layers);
  verifyInterfaceBoundary(failures, relativePath, code, layers);
  verifyRelutionAdapterBoundary(failures, relativePath, code, crate);
  verifyTypedErrorClassification(failures, relativePath, source);
  return failures;
}

const impureDomainCrates = ["tauri", "reqwest", "windows", "rusqlite", "tokio"];
const impureDomainStd = [["fs"], ["net"], ["process"], ["time", "SystemTime"]];

function verifyRustGlobImports(failures, relativePath, code) {
  if (useStatements(code).some((use) => /(?:::|\{|,)\s*\*/.test(use))) {
    failures.push(`${relativePath} contains a glob import`);
  }
}

function useStatements(code) {
  return code.match(/\b(?:use(?!<)|extern\s+crate)\s+[^;]*;/g) ?? [];
}

const restrictedCrates = ["std", ...impureDomainCrates, "winreg"];
const directRename = new RegExp(
  `(?<![\\w:])(?:::\\s*)?(?:crate|${restrictedCrates.join("|")})\\s+as\\s`,
);

const rootRename = /^(?:use|extern\s+crate)\s+(?:self|super)\s+as\s/;

/** A renamed crate would hide its paths from every rule below. */
function verifyRustRenames(failures, relativePath, code, crate) {
  // A path that is only `self as x` or `as x` renames its root.
  const renamesRoot = (path) =>
    path[0] === "as" || (path[0] === "self" && path[1] === "as");
  if (
    useStatements(code).some(
      (use) => directRename.test(use) || rootRename.test(use),
    ) ||
    crate.some(renamesRoot) ||
    restrictedCrates.some((name) => rustPaths(code, name).some(renamesRoot))
  ) {
    failures.push(`${relativePath} renames the crate or a restricted crate`);
  }
}

function verifyPureDomainBoundary(failures, relativePath, code, layers) {
  if (!inRustLayer(relativePath, ["domain"])) return;
  const std = rustPaths(code, "std");
  if (
    ["application", "infrastructure", "interface"].some((layer) =>
      layers.has(layer),
    ) ||
    impureDomainCrates.some((name) => rustPaths(code, name).length > 0) ||
    std.some(isBareTimeImport) ||
    impureDomainStd.some((prefix) =>
      std.some((path) =>
        prefix.every((segment, index) => path[index] === segment),
      ),
    )
  ) {
    failures.push(`${relativePath} crosses the pure domain boundary`);
  }
}

/** `use std::time;` would let `time::SystemTime` pass the prefix check. */
function isBareTimeImport([module, next]) {
  return module === "time" && [undefined, "self", "as"].includes(next);
}

function verifyInterfaceDependencies(failures, relativePath, layers) {
  if (!inRustLayer(relativePath, ["application", "domain"])) return;
  if (layers.has("interface")) {
    failures.push(`${relativePath} depends on the outer interface layer`);
  }
}

function verifyRelutionDtoBoundary(failures, relativePath, code, crate) {
  if (!inRustLayer(relativePath, ["application", "qualification"])) return;
  if (
    /(?<![\w:])dto::/.test(code) ||
    crate.some((path) =>
      path.some(
        (segment, index) => segment === "relution" && path[index + 1] === "dto",
      ),
    )
  ) {
    failures.push(
      `${relativePath} references Relution DTOs; consume domain values from the adapter`,
    );
  }
}

function verifyInfrastructureBoundary(failures, relativePath, layers) {
  if (!inRustLayer(relativePath, ["infrastructure"])) return;
  if (layers.has("application") || layers.has("interface")) {
    failures.push(
      `${relativePath} depends on the application or interface layer`,
    );
  }
}

const adapterCrates = ["reqwest", "rusqlite", "windows", "winreg"];

function verifyInterfaceBoundary(failures, relativePath, code, layers) {
  if (!inRustLayer(relativePath, ["interface"])) return;
  if (
    layers.has("infrastructure") ||
    adapterCrates.some((name) => rustPaths(code, name).length > 0)
  ) {
    failures.push(
      `${relativePath} depends on infrastructure; call an application service`,
    );
  }
}

function inRustLayer(relativePath, layers) {
  return layers.some(
    (layer) =>
      relativePath.startsWith(`${rustRoot}/${layer}/`) ||
      relativePath === `${rustRoot}/${layer}.rs`,
  );
}

function verifyRelutionAdapterBoundary(failures, relativePath, code, crate) {
  if (!relativePath.startsWith(`${rustRoot}/infrastructure/relution/`)) return;
  if (
    crate.some(
      ([layer, adapter]) =>
        layer === "infrastructure" &&
        (adapter === "journal" || adapter === "windows"),
    )
  ) {
    failures.push(`${relativePath} crosses the Relution adapter boundary`);
  }
  if (
    /\bfn\s+(?:bootstrap|list_apps|request_action|get_action|icon)\s*\(/.test(
      code,
    )
  ) {
    failures.push(`${relativePath} contains an application workflow facade`);
  }
}

export const errorKindNames = Object.freeze([
  "offline",
  "session-expired",
  "authorization",
  "device_match_failed",
  "token_too_long",
  "not_found",
  "server",
  "support",
  "configuration",
  "unknown",
]);

const kindName = `(?:${errorKindNames.join("|")})`;
const rawOrPlain = String.raw`(?:r#*)?"`;
const textTest = String.raw`\.(?:starts_with|contains|strip_prefix)\(\s*${rawOrPlain}`;
const messagePrefix = new RegExp(`${textTest}[a-z_-]+:`);
const bareKind = new RegExp(`${textTest}${kindName}"`);
const comparedKind = new RegExp(
  `(?:[=!]=\\s*(?:Some\\(\\s*)?"${kindName}"|"${kindName}"(?:\\s*,\\s*_\\s*\\)+)?\\s*(?:[=!]=|=>|\\|))`,
);

/**
 * A textual guard, not a type check: a prefix held in a constant, `split`,
 * `find`, or a helper that compares elsewhere is not detected.
 */
function verifyTypedErrorClassification(failures, relativePath, source) {
  if (
    messagePrefix.test(source) ||
    bareKind.test(source) ||
    (/\.split_once\(/.test(source) && comparedKind.test(source))
  ) {
    failures.push(
      `${relativePath} classifies errors by message text; match the typed error kind`,
    );
  }
}

/** Module segments of a source file below the crate root. */
function modulePath(relativePath) {
  const segments = relativePath
    .slice(rustRoot.length + 1)
    .replace(/\.rs$/, "")
    .split("/");
  return ["mod", "lib", "main"].includes(segments.at(-1))
    ? segments.slice(0, -1)
    : segments;
}

/**
 * Returns every path rooted at `root` (for example `crate`) as its segments,
 * expanding grouped and nested `{ ... }` imports into one path per leaf. A
 * leading `::` or `$` does not change the root.
 */
function rustPaths(code, root) {
  return rootedPaths(code, root).map(({ path }) => path);
}

function rootedPaths(code, root) {
  const start = new RegExp(`(?<![\\w:$])(?:::\\s*|\\$)?${root}\\s*::`, "g");
  return [...code.matchAll(start)].flatMap((match) => {
    const tree = { code, index: match.index + match[0].length };
    skipWhitespace(tree);
    return aliased(tree, useTree(tree)).map((path) => ({
      index: match.index,
      path,
    }));
  });
}

/** `self::` and `super::` paths, rewritten to start at the crate root. */
function relativeRustPaths(code, fileModule) {
  const relative = ["self", "super"].flatMap((root) =>
    rootedPaths(code, root).map(({ index, path }) => ({
      index,
      path: [root, ...path],
    })),
  );
  // `use super::super as app;` has no `::` after its last segment.
  return relative.map(({ index, path }) => {
    const module = [...fileModule, ...inlineModules(code, index)];
    let start = 0;
    for (; ["self", "super"].includes(path[start]); start += 1) {
      if (path[start] === "super") module.pop();
    }
    return [...module, ...path.slice(start)];
  });
}

/** Names of the inline `mod x { ... }` blocks that enclose a position. */
function inlineModules(code, position) {
  const blocks = [];
  for (const [token, name] of code
    .slice(0, position)
    .matchAll(/\bmod\s+(\w+)\s*\{|[{}]/g)) {
    if (token === "}") blocks.pop();
    else blocks.push(name);
  }
  return blocks.filter(Boolean);
}

/** Marks a path that is followed by `as name` with a trailing "as" segment. */
function aliased(tree, paths) {
  const alias = /^\s*(?<![\w])as\s+\w+/.exec(tree.code.slice(tree.index));
  if (!alias) return paths;
  tree.index += alias[0].length;
  return paths.length > 0 ? paths.map((path) => [...path, "as"]) : [["as"]];
}

function useTree(tree) {
  skipWhitespace(tree);
  return tree.code[tree.index] === "{" ? useGroup(tree) : usePath(tree);
}

function useGroup(tree) {
  tree.index += 1;
  const paths = [];
  for (;;) {
    skipWhitespace(tree);
    const next = tree.code[tree.index];
    if (next === undefined) return paths;
    if (next === "}" || next === ",") {
      tree.index += 1;
      if (next === "}") return paths;
      continue;
    }
    const before = tree.index;
    paths.push(...aliased(tree, useTree(tree)));
    if (tree.index === before) tree.index += 1;
  }
}

function usePath(tree) {
  const segment = /^(?:\w+|\*)/.exec(tree.code.slice(tree.index))?.[0];
  if (!segment) return [];
  tree.index += segment.length;
  const separator = /^\s*::/.exec(tree.code.slice(tree.index));
  if (!separator) return [[segment]];
  tree.index += separator[0].length;
  const rest = useTree(tree);
  return rest.length > 0 ? rest.map((path) => [segment, ...path]) : [[segment]];
}

function skipWhitespace(tree) {
  while (/\s/.test(tree.code[tree.index] ?? "")) tree.index += 1;
}

const rustLiterals = [
  /\/\/[^\n]*/y,
  /\/\*[\s\S]*?\*\//y,
  /(?<!\w)b?r(#*)"[\s\S]*?"\1/y,
  /b?"(?:\\[\s\S]|[^"\\])*"/y,
  /b?'(?:\\(?:'|[^']{1,10})|[^'\\])'/y,
];

/** Removes comments and replaces string and character literals with `""`. */
function rustCode(source) {
  let code = "";
  let index = 0;
  while (index < source.length) {
    const literal = rustLiterals
      .map((pattern) => {
        pattern.lastIndex = index;
        return pattern.exec(source)?.[0];
      })
      .find(Boolean);
    if (literal) {
      code += literal.startsWith("/") ? " " : '""';
      index += literal.length;
    } else {
      code += source[index];
      index += 1;
    }
  }
  return code;
}
