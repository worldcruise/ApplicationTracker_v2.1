import { cp, lstat, mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { build } from 'esbuild';
import { checkExtension } from './check.mjs';
import { buildPrompts } from './build-prompts.mjs';
import { buildReferenceDashboard } from './build-reference-dashboard.mjs';
import { buildJobRecords } from './build-job-records.mjs';
import { buildApplyDock } from './build-apply-dock.mjs';
import { buildAIApply } from './build-ai-apply.mjs';
import { buildPanelSettings } from './build-panel-settings.mjs';
import { buildModuleSources, externalRuntimeImports } from './module-sources.mjs';
import {
  distRoot, extensionPublicRoot, extensionRoot, extensionSourceRoot, isMain, outputRoot, projectRoot, scratchRoot,
} from '../paths.mjs';

async function ensureLocalDirectory(directory) {
  await mkdir(directory, { recursive: true });
  if (path.relative(directory, await realpath(directory))) {
    throw new Error('Refusing to write through a linked build directory: ' + directory);
  }
}

async function copyRuntimeFiles(runtimeRoot) {
  const directories = [
    [extensionPublicRoot, runtimeRoot],
    [path.join(extensionSourceRoot, 'compat'), runtimeRoot],
    [path.join(extensionRoot, 'vendor/pdfjs'), path.join(runtimeRoot, 'pdfjs')],
    [path.join(extensionRoot, 'vendor/apply-documents'), path.join(runtimeRoot, 'ai-apply/vendor')],
    [path.join(extensionPublicRoot, 'thumbnails'), path.join(runtimeRoot, 'ai-apply/assets/resume-templates')],
  ];
  for (const [source, target] of directories) await cp(source, target, { recursive: true });
  for (const name of ['NotoSans-Bold.ttf', 'NotoSans-Regular.ttf']) {
    await cp(path.join(extensionPublicRoot, 'fonts', name), path.join(runtimeRoot, 'ai-apply/assets/fonts', name));
  }
  await cp(path.join(extensionRoot, 'manifest.json'), path.join(runtimeRoot, 'manifest.json'));
}

export async function withPreparedExtension(use, options) {
  await ensureLocalDirectory(scratchRoot);
  const runtimeRoot = await mkdtemp(path.join(scratchRoot, 'extension-'));
  try {
    await copyRuntimeFiles(runtimeRoot);
    await buildModuleSources(runtimeRoot);
    const connectionOutput = path.join(runtimeRoot, 'studio/supabase-connection.js');
    await build({
      entryPoints: [path.join(extensionSourceRoot, 'services/supabase/connection.js')],
      outfile: connectionOutput,
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'chrome116',
      minify: true,
      legalComments: 'eof',
      plugins: [externalRuntimeImports(connectionOutput, runtimeRoot)],
    });
    await buildPrompts(runtimeRoot);
    await buildReferenceDashboard(runtimeRoot);
    await buildJobRecords(runtimeRoot);
    await buildApplyDock(runtimeRoot);
    await buildPanelSettings(runtimeRoot);
    await buildAIApply(runtimeRoot);
    const checked = await checkExtension(runtimeRoot, { quiet: true, ...options });
    return await use({ ...checked, runtimeRoot });
  } finally {
    await rm(runtimeRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}

export async function publishExtension(result, target = outputRoot, label) {
  await ensureLocalDirectory(distRoot);
  const relative = path.relative(distRoot, target);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('Refusing to replace a directory outside dist: ' + target);
  }
  const existing = await lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (existing && !existing.isDirectory()) throw new Error('Invalid package directory: ' + target);
  const staged = await mkdtemp(path.join(distRoot, '.package-'));
  const backup = path.join(distRoot, '.previous-' + randomUUID());
  const manifest = label ? {
    ...result.manifest,
    name: result.manifest.name + ' (' + label + ')',
    action: { ...result.manifest.action, default_title: result.manifest.action.default_title + ' (' + label + ')' },
  } : result.manifest;
  try {
    await cp(result.runtimeRoot, staged, { recursive: true });
    await writeFile(path.join(staged, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    let hadPrevious = true;
    try { await rename(target, backup); }
    catch (error) { if (error.code !== 'ENOENT') throw error; hadPrevious = false; }
    try { await rename(staged, target); }
    catch (error) { if (hadPrevious) await rename(backup, target); throw error; }
    if (hadPrevious) await rm(backup, { recursive: true, force: true });
  } finally {
    await rm(staged, { recursive: true, force: true });
  }
  console.log(`Built ${result.files} files into ${path.relative(projectRoot, target)}.`);
  return { ...result, manifest };
}

export async function buildExtension() {
  return withPreparedExtension(publishExtension);
}

if (isMain(import.meta.url)) {
  const run = ['--check', '--prepare'].includes(process.argv[2])
    ? () => withPreparedExtension(result => result, { quiet: false })
    : buildExtension;
  run().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
