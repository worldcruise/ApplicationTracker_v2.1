import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isMain, projectRoot } from './paths.mjs';

export function validateVersion(version) {
  if (typeof version !== 'string' || !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version) ||
    version === '0.0.0' || version.split('.').some(part => Number(part) > 65535)) {
    throw new Error('Use a nonzero MAJOR.MINOR.PATCH version with numbers from 0 to 65535.');
  }
  return version;
}

export async function setProjectVersion(requested, root = projectRoot) {
  const files = ['package.json', 'package-lock.json', 'extension/manifest.json'];
  const [pkg, lock, manifest] = await Promise.all(files.map(async file => JSON.parse(await readFile(path.join(root, file), 'utf8'))));
  let version = requested;
  if (!version) {
    const [major, minor, patch] = validateVersion(pkg.version).split('.');
    version = [major, minor, Number(patch) + 1].join('.');
  }
  validateVersion(version);
  if (!lock.packages?.['']) throw new Error('The package lock is missing its root package.');
  pkg.version = lock.version = lock.packages[''].version = manifest.version = manifest.version_name = version;
  for (const [index, value] of [pkg, lock, manifest].entries()) {
    await writeFile(path.join(root, files[index]), JSON.stringify(value, null, 2) + '\n');
  }
  return version;
}

if (isMain(import.meta.url)) {
  setProjectVersion(process.argv[2]).then(version => console.log(`Application Tracker version ${version}`))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
