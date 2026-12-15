import { build } from 'esbuild';
import path from 'node:path';
import { extensionSourceRoot } from '../paths.mjs';

export async function buildApplyDock(runtimeRoot) {
  const entries = [
    ['dock-apply.js', 'dock-apply.js'],
    ['workday-network.js', 'apply-network.js'],
  ];
  for (const [source, target] of entries) {
    await build({
      entryPoints: [path.join(extensionSourceRoot, 'content', source)],
      outfile: path.join(runtimeRoot, 'content-scripts', target),
      bundle: true,
      format: 'iife',
      target: 'chrome116',
      legalComments: 'none',
    });
  }
}
