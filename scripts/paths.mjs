import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = fileURLToPath(new URL('../', import.meta.url));
export const extensionRoot = path.join(projectRoot, 'extension');
export const extensionSourceRoot = path.join(extensionRoot, 'src');
export const extensionPublicRoot = path.join(extensionRoot, 'public');
export const distRoot = path.join(projectRoot, 'dist');
export const scratchRoot = path.join(projectRoot, '.tmp');
export const integratedPackage = 'autofill_test';
export const outputRoot = path.join(distRoot, integratedPackage);
export const runtimeImportPrefix = '#runtime/';

export function runtimePath(...parts) {
  const root = process.env.APPLICATION_TRACKER_TEST_RUNTIME ?? outputRoot;
  return path.join(root, ...parts);
}

export function isMain(moduleUrl) {
  return Boolean(process.argv[1]) &&
    path.resolve(process.argv[1]) === fileURLToPath(moduleUrl);
}

export async function listFiles(directory) {
  const files = [];

  async function visit(current) {
    const entries = await readdir(current, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const target = path.join(current, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error(`Extension files must not be symlinks: ${target}`);
      }
      if (entry.isDirectory()) await visit(target);
      else if (entry.isFile()) files.push(target);
    }
  }

  await visit(directory);
  return files;
}
