import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import { isMainThread } from 'node:worker_threads';
import { runtimeImportPrefix, runtimePath } from '../paths.mjs';

// The test subprocess imports the same isolated package that the build validates.
if (isMainThread) register(import.meta.url);

export function resolve(specifier, context, nextResolve) {
  if (!specifier.startsWith(runtimeImportPrefix)) return nextResolve(specifier, context);
  const file = runtimePath(specifier.slice(runtimeImportPrefix.length));
  return { url: pathToFileURL(file).href, shortCircuit: true };
}
