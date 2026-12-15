import { build } from 'esbuild';
import path from 'node:path';
import { extensionSourceRoot, isMain, projectRoot, scratchRoot } from '../paths.mjs';
import { externalRuntimeImports, moduleTargets } from './module-sources.mjs';

export async function buildPrompts(runtimeRoot) {
  const root = path.join(extensionSourceRoot, 'settings');
  const storage = path.join(extensionSourceRoot, 'platform/chrome/storage.js');
  const sharedModules = new Map([[storage, moduleTargets.get(storage)]]);
  const common = { absWorkingDir: projectRoot, bundle: true, format: 'esm', platform: 'browser', target: 'chrome116' };
  const outfile = path.join(runtimeRoot, 'studio/prompt-settings.js');
  await build({
    ...common,
    entryPoints: [path.join(root, 'index.ts')],
    outfile,
    jsx: 'automatic',
    plugins: [
      externalRuntimeImports(outfile, runtimeRoot, sharedModules),
      {
        name: 'host-react',
        setup(builder) {
          builder.onResolve({ filter: /^react$/ }, () => ({ path: path.join(root, 'react-host.ts') }));
          builder.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: path.join(root, 'jsx-host.ts') }));
          builder.onResolve({ filter: /\.css$/ }, () => ({ path: 'styles', namespace: 'styles' }));
          builder.onLoad({ filter: /.*/, namespace: 'styles' }, () => ({ contents: '', loader: 'js' }));
        },
      },
    ],
  });
  for (const [source, target] of [['prompt-templates.ts', 'prompt-repository.js'], ['prompt-builder.ts', 'resume-prompt-builder.js']]) {
    await build({ ...common, entryPoints: [path.join(root, source)], outfile: path.join(runtimeRoot, 'studio', target) });
  }
}

if (isMain(import.meta.url)) {
  const destination = path.join(scratchRoot, 'prompt-bundles');
  await buildPrompts(destination);
  console.log('Built the prompt bundles in ' + path.relative(projectRoot, destination) + '.');
}
