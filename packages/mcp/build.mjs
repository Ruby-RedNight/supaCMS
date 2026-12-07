import { rm, copyFile, chmod, readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const dist = new URL('./dist/', import.meta.url);
await rm(dist, { recursive: true, force: true });
const result = spawnSync(
  process.execPath,
  [
    fileURLToPath(new URL('node_modules/typescript/bin/tsc', root)),
    '-p',
    fileURLToPath(new URL('./tsconfig.json', import.meta.url)),
  ],
  { stdio: 'inherit' },
);
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

const requireFromRoot = createRequire(new URL('package.json', root));
const ts = requireFromRoot('typescript');
const mcpPkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
const allowedDependencies = new Set(Object.keys(mcpPkg.dependencies ?? {}));
const distPath = fileURLToPath(dist);

async function collectJsFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectJsFiles(fullPath)));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(fullPath);
    }
  }
  return files;
}

function extractModuleSpecifiers(filePath, source) {
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, false);
  const specifiers = [];
  function visit(node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return specifiers;
}

function barePackageName(specifier) {
  if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('node:')) {
    return null;
  }
  if (specifier.startsWith('@')) {
    const [scope, name] = specifier.split('/');
    return scope && name ? `${scope}/${name}` : specifier;
  }
  return specifier.split('/')[0];
}

const disallowed = [];
for (const filePath of await collectJsFiles(distPath)) {
  const source = await readFile(filePath, 'utf8');
  for (const specifier of extractModuleSpecifiers(filePath, source)) {
    const pkgName = barePackageName(specifier);
    if (pkgName && !allowedDependencies.has(pkgName)) {
      disallowed.push(`${relative(distPath, filePath)} imports "${specifier}" (package "${pkgName}" is not in packages/mcp/package.json dependencies)`);
    }
  }
}
if (disallowed.length > 0) {
  throw new Error(`Disallowed bare imports in @supacms/mcp build output:\n- ${disallowed.join('\n- ')}`);
}

await copyFile(new URL('openapi.json', root), new URL('openapi.json', dist));
await chmod(new URL('packages/mcp/src/cli.js', dist), 0o755);
