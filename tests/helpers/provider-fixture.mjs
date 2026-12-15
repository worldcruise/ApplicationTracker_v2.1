import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { providerAdapterScripts } from '#runtime/ai-apply/src/ai-tabs.mjs';
import { runtimePath } from '../../scripts/paths.mjs';

export async function providerContext(window, provider, globals = {}) {
  const context = vm.createContext({
    window, document: window.document, location: window.location,
    HTMLElement: window.HTMLElement, HTMLTextAreaElement: window.HTMLTextAreaElement,
    HTMLFormElement: window.HTMLFormElement, HTMLButtonElement: window.HTMLButtonElement,
    Node: window.Node, NodeFilter: window.NodeFilter, MutationObserver: window.MutationObserver,
    getComputedStyle: window.getComputedStyle.bind(window),
    ...globals,
  });
  for (const file of providerAdapterScripts(provider)) {
    vm.runInContext(await readFile(runtimePath(file), 'utf8'), context, { filename: file });
  }
  return context;
}
