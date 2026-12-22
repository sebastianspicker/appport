// Import rules for the React client, read with the TypeScript parser.

import { posix } from "node:path";
import ts from "typescript";

export const frontendRoot = "apps/windows-client/src";
export const features = Object.freeze(["catalog", "session", "support"]);
const bridgeModules = new Set([
  "@tauri-apps/api/core",
  "@tauri-apps/plugin-clipboard-manager",
]);

export function frontendNativeImportFailures(relativePath, source) {
  const inBridge = relativePath.startsWith(`${frontendRoot}/native-bridge/`);
  return importSpecifiers(source, relativePath)
    .filter(
      (specifier) =>
        specifier.startsWith("@tauri-apps/") &&
        !(inBridge && bridgeModules.has(specifier)),
    )
    .map(
      (specifier) =>
        `${relativePath} imports ${specifier}; only native-bridge may import Tauri's core and clipboard modules`,
    );
}

export function frontendFeatureImportFailures(relativePath, source) {
  const feature = features.find((candidate) =>
    relativePath.startsWith(`${frontendRoot}/${candidate}/`),
  );
  if (!feature || relativePath.includes(".test.")) return [];
  return importSpecifiers(source, relativePath)
    .filter((specifier) => reachesOther(feature, relativePath, specifier))
    .map(
      (specifier) =>
        `${relativePath} imports ${specifier}; feature implementation modules must remain independent`,
    );
}

/** Whether a path, or any path that a glob pattern can match, is in another feature. */
function reachesOther(feature, importer, specifier) {
  if (!/^\.{0,2}\//.test(specifier)) return false;
  const [fixed, ...pattern] = specifier.split(/(?=[*?{[])/);
  const target = fixed.startsWith("/")
    ? posix.join(posix.dirname(frontendRoot), fixed)
    : posix.join(posix.dirname(importer), fixed);
  const inside = (name) =>
    `${target}/`.startsWith(`${frontendRoot}/${name}/`) ||
    (pattern.length > 0 && `${frontendRoot}/${name}/`.startsWith(target));
  return features.some((name) => name !== feature && inside(name));
}

/**
 * Module specifiers of static imports, re-exports, type imports, dynamic
 * imports, and `import.meta.glob` patterns. A template literal with a
 * substitution, or a joined string, counts with its leading text.
 */
export function importSpecifiers(source, fileName = "module.tsx") {
  const specifiers = [];
  const visit = (node) => {
    for (const literal of specifierNodes(node)) {
      const text = literalText(literal);
      if (text !== undefined) specifiers.push(text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true));
  return specifiers;
}

function specifierNodes(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return [node.moduleSpecifier];
  }
  if (ts.isExternalModuleReference(node)) return [node.expression];
  if (ts.isImportTypeNode(node)) return [node.argument.literal];
  return ts.isCallExpression(node) ? callSpecifierNodes(node) : [];
}

function callSpecifierNodes(call) {
  const [first] = call.arguments;
  if (call.expression.kind === ts.SyntaxKind.ImportKeyword) return [first];
  if (call.expression.getText() !== "import.meta.glob") return [];
  return first && ts.isArrayLiteralExpression(first)
    ? [...first.elements]
    : [first];
}

function literalText(node) {
  if (!node) return undefined;
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text;
  if (ts.isBinaryExpression(node)) return literalText(node.left);
  const wrapped =
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node);
  return wrapped ? literalText(node.expression) : undefined;
}
