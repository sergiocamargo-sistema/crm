const API = 'https://southamerica-east1-sergio-6ceff.cloudfunctions.net/crmApi/v1/messaging/bridge';
const CRM_ORIGINS = new Set([
  'https://sergio-6ceff-homologacao.web.app',
  'https://sergio-6ceff-homologacao.firebaseapp.com',
]);
const MEDIA_KINDS = new Set(['image', 'video', 'audio', 'document', 'sticker']);
const MAX_MEDIA_SIZE = 20 * 1024 * 1024;
const MEDIA_PATH =
  /^\/sergio-6ceff\.firebasestorage\.app\/crm\/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu;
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
function mediaUrl(value) {
  const url = new URL(value);
  const expires = Number(url.searchParams.get('Expires')) * 1000;
  const signedAt = url.searchParams.get('X-Goog-Date');
  const duration = Number(url.searchParams.get('X-Goog-Expires'));
  const date = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/u.exec(signedAt || '');
  const v4Expires = date
    ? Date.UTC(...date.slice(1).map((part, index) => Number(part) - (index === 1 ? 1 : 0))) +
      duration * 1000
    : 0;
  const expiry = expires || v4Expires;
  const signature = url.searchParams.get('Signature') || url.searchParams.get('X-Goog-Signature');
  if (
    url.origin !== 'https://storage.googleapis.com' ||
    url.username ||
    url.password ||
    url.hash ||
    !MEDIA_PATH.test(url.pathname) ||
    !signature ||
    !Number.isFinite(expiry) ||
    expiry <= Date.now() ||
    expiry > Date.now() + 15 * 60000
  )
    throw new Error('O arquivo não tem um endereço temporário válido do CRM.');
  return url.href;
}
function validMediaType(kind, mime) {
  if (typeof mime !== 'string' || mime.length > 120 || !/^[\w.+-]+\/[\w.+-]+$/u.test(mime))
    return false;
  if (kind === 'image' || kind === 'sticker') return /^image\/(jpeg|png|webp|gif)$/u.test(mime);
  if (kind === 'video') return mime.startsWith('video/');
  if (kind === 'audio') return mime.startsWith('audio/');
  return kind === 'document' && /^(application|text|image|audio|video)\//u.test(mime);
}
async function commandForPage(command) {
  const content = command.content;
  if (!content || !MEDIA_KINDS.has(content.kind)) return command;
  if (
    !Number.isSafeInteger(content.size) ||
    content.size <= 0 ||
    content.size > MAX_MEDIA_SIZE ||
    !validMediaType(content.kind, content.mimeType)
  )
    throw new Error('Confira o tipo e o tamanho do arquivo no modelo de comunicado.');
  const response = await fetch(mediaUrl(content.url), {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(45000),
  });
  const responseMime = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  const declaredSize = response.headers.get('Content-Length');
  if (
    !response.ok ||
    !response.body ||
    responseMime !== content.mimeType ||
    (declaredSize && Number(declaredSize) !== content.size)
  )
    throw new Error('O arquivo não pôde ser conferido. Abra o modelo e revise o anexo.');
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > content.size || length > MAX_MEDIA_SIZE) {
        await reader.cancel();
        throw new Error('O arquivo excedeu o tamanho confirmado pelo CRM.');
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  if (length !== content.size)
    throw new Error('A transferência do arquivo foi interrompida. Confira o anexo no modelo.');
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (content.sha256) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const actual = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    if (actual !== content.sha256) throw new Error('O conteúdo do arquivo mudou. Revise o anexo.');
  }
  const encoded = [];
  // Múltiplo de três mantém o base64 contínuo sem padding entre os blocos.
  for (let index = 0; index < bytes.length; index += 49152)
    encoded.push(btoa(String.fromCharCode(...bytes.subarray(index, index + 49152))));
  const { fileReference: _reference, ...safeContent } = content;
  return {
    ...command,
    content: { ...safeContent, url: `data:${content.mimeType};base64,${encoded.join('')}` },
  };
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
      heartbeat: {
        ...heartbeat,
        extensionVersion: chrome.runtime.getManifest().version,
        messages,
        pendingMessages: observed.length > messages.length,
      },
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
    const result = await (async () => {
      try {
        const prepared = preparation.command || command;
        if (prepared.id !== command.id || prepared.token !== command.token)
          throw new Error('O comando mudou durante a preparação. Confira a fila no CRM.');
        const executable = await commandForPage(prepared);
        return await chrome.tabs.sendMessage(tab.id, { type: 'execute', command: executable });
      } catch (error) {
        return {
          kind: 'failed',
          message:
            error instanceof Error
              ? error.message.slice(0, 180)
              : 'A aba fechou durante a operação. Confira a conversa no WhatsApp.',
        };
      }
    })();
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
