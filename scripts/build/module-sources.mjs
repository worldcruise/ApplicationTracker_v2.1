import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { init, parse } from 'es-module-lexer/minimal';
import { extensionRoot, extensionSourceRoot, runtimeImportPrefix } from '../paths.mjs';

const catalog = JSON.parse(await readFile(path.join(extensionRoot, 'config/modules.json'), 'utf8'));
export const features = catalog.features;
export const moduleTargets = new Map();
const outputs = new Set();
for (const [directory, entries] of Object.entries(catalog.modules)) {
  for (const entry of entries) {
    const [target, name] = Array.isArray(entry) ? entry : [entry, path.basename(entry)];
    const source = path.resolve(extensionSourceRoot, directory, name);
    const output = path.resolve(extensionRoot, target);
    if (!source.startsWith(extensionSourceRoot + path.sep) || !output.startsWith(extensionRoot + path.sep)) {
      throw new Error('Module catalog entry is outside its source or package directory: ' + target);
    }
    if (moduleTargets.has(source) || outputs.has(output)) {
      throw new Error('Duplicate module path in catalog: ' + target);
    }
    moduleTargets.set(source, target);
    outputs.add(output);
  }
}

export function modulePaths(runtimeRoot) {
  return new Map([...moduleTargets].map(([source, target]) => [source, path.join(runtimeRoot, target)]));
}

function browserImport(output, target) {
  const relative = path.relative(path.dirname(output), target).split(path.sep).join('/');
  return relative.startsWith('../') ? relative : './' + relative;
}

// The package preserves Chrome entry points and saved URLs.
export async function relocateImports(code, input, output, destinations, runtimeRoot) {
  await init();
  const bom = code.startsWith('\uFEFF') ? '\uFEFF' : '';
  code = code.slice(bom.length);
  const [imports] = parse(code, input);
  for (const { n: specifier, s, e, d } of imports.reverse()) {
    if (!specifier) continue;
    const generatedOrStatic = specifier.startsWith(runtimeImportPrefix);
    if (!generatedOrStatic && !specifier.startsWith('./') && !specifier.startsWith('../')) continue;
    const reference = generatedOrStatic ? specifier.slice(runtimeImportPrefix.length) : specifier;
    const suffixAt = reference.search(/[?#]/);
    const file = suffixAt === -1 ? reference : reference.slice(0, suffixAt);
    const suffix = suffixAt === -1 ? '' : reference.slice(suffixAt);
    const target = generatedOrStatic
      ? path.join(runtimeRoot, file)
      : destinations.get(path.resolve(path.dirname(input), file));
    if (!target) throw new Error('Unregistered browser module ' + specifier + ' imported by ' + input);
    const relative = browserImport(output, target);
    const quoted = d >= 0 && ['"', "'", '`'].includes(code[s]);
    const start = quoted ? s + 1 : s;
    const end = quoted ? e - 1 : e;
    code = code.slice(0, start) + relative + suffix + code.slice(end);
  }
  return bom + code;
}

export async function buildModuleSources(runtimeRoot) {
  const destinations = modulePaths(runtimeRoot);
  for (const [source, output] of destinations) {
    const authored = await readFile(source, 'utf8');
    const compiled = await relocateImports(authored, source, output, destinations, runtimeRoot);
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, compiled, 'utf8');
  }
}

export function externalRuntimeImports(output, runtimeRoot, sharedModules = moduleTargets) {
  const external = target => ({ path: browserImport(output, path.join(runtimeRoot, target)), external: true });
  return {
    name: 'shared-extension-runtime',
    setup(builder) {
      builder.onResolve({ filter: /^#runtime\// }, ({ path: specifier }) =>
        external(specifier.slice(runtimeImportPrefix.length)));
      builder.onResolve({ filter: /^\.\.?\// }, ({ path: specifier, resolveDir, kind }) => {
        if (kind === 'entry-point') return;
        const target = sharedModules.get(path.resolve(resolveDir, specifier));
        if (target) return external(target);
      });
    },
  };
}
