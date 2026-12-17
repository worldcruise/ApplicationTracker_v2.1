import './deepseek-routes.js';

const { conversation: deepseekConversation } = globalThis.AiAgentDeepseekRoutes;
const CHATGPT_ORIGIN = 'https://chatgpt.com';

function conversationUrl(value) {
  try {
    const url = new URL(value);
    if (url.origin !== CHATGPT_ORIGIN || url.username || url.password) return null;
    if (!/^\/(?:c\/[\w-]+|g\/[\w-]+(?:\/c\/[\w-]+)?)?\/?$/.test(url.pathname)) return null;
    return url.origin + url.pathname;
  } catch {
    return null;
  }
}

export function linkedConversationUrl(value) {
  const url = conversationUrl(value);
  return url?.includes('/c/') ? url : null;
}

export function savedChatUrl(value) {
  return linkedConversationUrl(value) || deepseekConversation(value) || null;
}
export function requestChatUrl(request) {
  return savedChatUrl(request?.manualChatUrl) || linkedConversationUrl(request?.sourceChatUrl);
}
export function chatProviderForUrl(value) {
  return deepseekConversation(value) ? 'deepseek' : 'chatgpt';
}
