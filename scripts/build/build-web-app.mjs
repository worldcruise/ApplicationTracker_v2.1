import { build } from 'esbuild';
import path from 'node:path';
import { extensionSourceRoot } from '../paths.mjs';
import { externalRuntimeImports } from './module-sources.mjs';

export async function buildWebApp(runtimeRoot) {
  const common = { bundle: true, format: 'esm', platform: 'browser', target: 'chrome116' };
  await build({
    ...common,
    entryPoints: [path.join(extensionSourceRoot, 'shared/react.js')],
    outfile: path.join(runtimeRoot, 'vendor/react.js'),
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    legalComments: 'eof',
  });
  const outfile = path.join(runtimeRoot, 'web-app.js');
  await build({
    ...common,
    entryPoints: [path.join(extensionSourceRoot, 'apps/web/web-app.jsx')],
    outfile,
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
    plugins: [externalRuntimeImports(outfile, runtimeRoot)],
  });
}
