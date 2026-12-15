import { spawn } from 'node:child_process';
import path from 'node:path';
import { publishExtension, withPreparedExtension } from './build.mjs';
import { features } from './module-sources.mjs';
import { distRoot, isMain, projectRoot } from '../paths.mjs';

function testFiles(runtimeRoot, files = []) {
  const loader = new URL('../verify/register-runtime.mjs', import.meta.url).href;
  return new Promise((resolve, reject) => {
    const command = spawn(process.execPath, ['--import', loader, '--test', '--test-reporter=spec', ...files], {
      cwd: projectRoot,
      env: { ...process.env, APPLICATION_TRACKER_TEST_RUNTIME: runtimeRoot },
      stdio: 'inherit',
      windowsHide: true,
    });
    command.once('error', reject);
    command.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error('Feature verification failed (' + (signal ?? code) + ').'));
    });
  });
}

async function main(selection, files) {
  if (selection === '--list') {
    for (const [name, feature] of Object.entries(features)) console.log(name.padEnd(22) + feature.title);
    return;
  }
  if (!['--test', '--integrated', '--each'].includes(selection) && !Object.hasOwn(features, selection)) {
    throw new Error('Choose a feature from npm run modules, or run npm run build:each.');
  }
  await withPreparedExtension(async result => {
    if (selection === '--test') return testFiles(result.runtimeRoot, files);
    if (selection === '--integrated') {
      await testFiles(result.runtimeRoot);
    } else {
      const names = selection === '--each' ? Object.keys(features) : [selection];
      for (const name of names) {
        console.log('\nVerifying ' + features[name].title);
        await testFiles(result.runtimeRoot, features[name].tests);
        await publishExtension(result, path.join(distRoot, name), name);
      }
      if (selection === '--each') {
        console.log('\nVerifying the integrated extension');
        await testFiles(result.runtimeRoot);
      }
    }
    await publishExtension(result);
  });
}

if (isMain(import.meta.url)) main(process.argv[2], process.argv.slice(3)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
