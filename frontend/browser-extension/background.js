const API = 'https://southamerica-east1-sergio-6ceff.cloudfunctions.net/crmApi/v1/messaging/bridge';
const CRM_ORIGINS = new Set([
  'https://sergio-6ceff-homologacao.web.app',
  'https://sergio-6ceff-homologacao.firebaseapp.com',
]);
let running = false;
let nextPoll = 0;
let storageWrites = Promise.resolve();
function store(action) {
  storageWrites = storageWrites.catch(() => {}).then(action);
  return storageWrites;
}
async function report(notice) {
  await chrome.storage.local.set({ notice });
}
async function api(credentials, body) {
  const response = await fetch(API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bridge ${credentials.id}.${credentials.secret}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    if (response.status === 401 || response.status === 403)
      await chrome.storage.local.remove('credentials');
    const error = new Error(
      problem.title || 'O CRM não respondeu. A operação será retomada após reconectar.',
    );
    error.status = response.status;
    throw error;
  }
  return response.json();
}
async function flushPending(credentials) {
  const { pending } = await chrome.storage.local.get('pending');
  if (!pending) return;
  const result = pending.result || {
    kind: 'failed',
    message: 'A extensão foi interrompida. Confira a conversa antes de reenviar.',
  };
  try {
    await api(credentials, {
      operation: 'complete',
      id: pending.command.id,
      token: pending.command.token,
      result,
    });
  } catch (error) {
    if (error.status !== 409) throw error;
    await report('Uma tentativa expirou. Confira o resultado na conversa do CRM.');
  }
  await chrome.storage.local.remove('pending');
}
async function poll() {
  if (running || Date.now() < nextPoll) return;
  running = true;
  nextPoll = Date.now() + 3500;
  try {
    const { credentials } = await chrome.storage.local.get('credentials');
    if (!credentials) return;
    const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
    const tab = tabs[0];
    await flushPending(credentials);
    const status = tab
      ? await chrome.tabs.sendMessage(tab.id, { type: 'status' }).catch(() => null)
      : null;
    const heartbeat = status?.state ? status : { state: 'stopped', account: null };
    const { observed = [] } = await chrome.storage.local.get('observed');
    const messages = observed.slice(0, 30);
    const response = await api(credentials, {
      operation: 'poll',
      heartbeat: { ...heartbeat, messages, pendingMessages: observed.length > messages.length },
    });
    if (messages.length)
      await store(async () => {
        const saved = await chrome.storage.local.get('observed');
        const delivered = new Set(messages.map((message) => message.id));
        await chrome.storage.local.set({
          observed: (saved.observed || []).filter((message) => !delivered.has(message.id)),
        });
      });
    await chrome.storage.local.set({
      connection: heartbeat.state,
      lastSeen: new Date().toISOString(),
      notice: tab ? '' : 'Abra o WhatsApp Web neste navegador.',
    });
    if (!response.command || !tab) {
      nextPoll = Date.now() + (heartbeat.state === 'connected' ? 10000 : 30000);
      return;
    }
    const command = response.command;
    await chrome.storage.local.set({ pending: { command } });
    const preparation = await api(credentials, {
      operation: 'prepare',
      id: command.id,
      token: command.token,
    });
    if (!preparation.allowed) {
      await chrome.storage.local.remove('pending');
      return;
    }
    const result = await chrome.tabs
      .sendMessage(tab.id, { type: 'execute', command })
      .catch(() => ({
        kind: 'failed',
        message: 'A aba fechou durante a operação. Confira a conversa no WhatsApp.',
      }));
    await chrome.storage.local.set({ pending: { command, result } });
    await flushPending(credentials);
  } catch (error) {
    await report(error instanceof Error ? error.message : 'Abra o CRM e confira a conexão.');
  } finally {
    running = false;
  }
}
chrome.runtime.onMessageExternal.addListener((message, sender, respond) => {
  const url = sender.url ? new URL(sender.url) : null;
  if (!url || !CRM_ORIGINS.has(url.origin) || url.pathname !== '/configuracoes/whatsapp')
    return false;
  if (message.type === 'status') {
    respond({ installed: true, version: chrome.runtime.getManifest().version });
    return false;
  }
  if (
    message.type !== 'pair' ||
    !/^[\w-]{36}$/u.test(message.credentials?.id || '') ||
    !/^[\w-]{43}$/u.test(message.credentials?.secret || '')
  )
    return false;
  chrome.storage.local
    .set({ credentials: message.credentials, observed: [], observedIds: [], notice: '' })
    .then(async () => {
      await chrome.alarms.create('crm-poll', { periodInMinutes: 0.5 });
      const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
      if (!tabs.length) await chrome.tabs.create({ url: 'https://web.whatsapp.com/' });
      respond({ paired: true });
      void poll();
    })
    .catch(() => respond({ paired: false }));
  return true;
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (message.type === 'tick') {
    void poll();
    return false;
  }
  if (message.type === 'notice') {
    void report(String(message.notice || '').slice(0, 180));
    return false;
  }
  if (message.type === 'observed-message' && sender.url?.startsWith('https://web.whatsapp.com/')) {
    const item = message.message;
    if (
      !item ||
      typeof item.text !== 'string' ||
      !/^\d{10,15}$/u.test(item.phone) ||
      typeof item.id !== 'string'
    )
      return false;
    store(async () => {
      const {
        observed = [],
        credentials,
        observedIds = [],
      } = await chrome.storage.local.get(['observed', 'credentials', 'observedIds']);
      if (
        !credentials ||
        observedIds.includes(item.id) ||
        observed.some((previous) => previous.id === item.id)
      )
        return;
      if (JSON.stringify(observed).length > 2_000_000) {
        await report(
          'Sincronização pendente cheia. Confira a conexão do CRM e as conversas no WhatsApp.',
        );
        return;
      }
      await chrome.storage.local.set({
        observed: [...observed, item],
        observedIds: [...observedIds.slice(-9999), item.id],
      });
    })
      .then(() => {
        respond({ saved: true });
        void poll();
      })
      .catch(() => respond({ saved: false }));
    return true;
  }
  return false;
});
chrome.alarms.onAlarm.addListener(() => {
  void poll();
});
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create('crm-poll', { periodInMinutes: 0.5 });
  void poll();
});
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('crm-poll', { periodInMinutes: 0.5 });
});
