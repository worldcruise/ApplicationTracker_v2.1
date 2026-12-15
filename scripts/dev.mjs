import { watch } from 'node:fs';
import { buildExtension } from './build/build.mjs';
import { extensionRoot } from './paths.mjs';

let timer;
let running = false;
let pending = false;
let closed = false;

async function rebuild() {
  if (running) { pending = true; return; }
  running = true;
  try { await buildExtension(); }
  catch (error) { console.error(error.message); }
  finally {
    running = false;
    if (pending && !closed) { pending = false; await rebuild(); }
  }
}

try {
  await buildExtension();
  const watcher = watch(extensionRoot, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => { rebuild(); }, 200);
  });
  watcher.on('error', error => {
    console.error(`Watch failed: ${error.message}`);
    process.exitCode = 1;
    close();
  });
  function close() {
    closed = true;
    clearTimeout(timer);
    watcher.close();
  }
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  console.log('Watching extension/. Reload the unpacked extension after each build.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
