/* Conector da página. Credenciais do CRM permanecem no service worker da extensão. */
(() => {
  const channel = 'gabinete-whatsapp-v1';
  const executions = new Map();
  const snapshots = new Map();
  let ready = false;
  const wid = (value) =>
    typeof value === 'string' ? value : value?._serialized || value?.toString?.() || '';
  const phoneOf = (contact) => {
    const id = wid(contact?.pnForLid) || wid(contact?.id);
    return /^(\d{10,15})@(c\.us|s\.whatsapp\.net)$/u.exec(id)?.[1] || '';
  };
  const emit = (type, payload) =>
    window.postMessage({ channel, direction: 'from-page', type, ...payload }, location.origin);
  const wppReady = () => ready && window.WPP?.conn?.isAuthenticated?.();
  window.WPP.loader.onReady(() => {
    ready = true;
    const observe = async (message) => {
      try {
        const remote = wid(message.id?.remote) || wid(message.fromMe ? message.to : message.from);
        if (!/@(c\.us|s\.whatsapp\.net|lid)$/u.test(remote)) return;
        const contact = await window.WPP.contact.get(remote);
        const phone = phoneOf(contact);
        const text = typeof message.body === 'string' ? message.body : '';
        const id = wid(message.id);
        if (!phone || !text || text.length > 5000 || !id || !message.t) return;
        emit('message', {
          message: {
            id,
            phone,
            name: contact?.name || contact?.pushname || '',
            text,
            outgoing: !!message.fromMe || !!message.id?.fromMe,
            occurredAt: new Date(message.t * 1000).toISOString(),
          },
        });
      } catch {
        emit('notice', { notice: 'Uma mensagem precisa ser consultada no WhatsApp Web.' });
      }
    };
    window.WPP.on('chat.new_message', observe);
    let catchingUp = false;
    const catchUp = async () => {
      if (catchingUp || !wppReady()) return;
      catchingUp = true;
      try {
        const chats = await window.WPP.chat.list({ onlyUsers: true, count: 50 });
        for (const chat of chats) {
          const messages = await window.WPP.chat.getMessages(chat.id, { count: 20 });
          for (const message of messages) {
            if (message.t * 1000 >= Date.now() - 86400000) await observe(message);
          }
        }
      } catch {
        emit('notice', {
          notice: 'Confira no WhatsApp Web as mensagens anteriores à conexão da extensão.',
        });
      } finally {
        catchingUp = false;
      }
    };
    setTimeout(catchUp, 5000);
    setInterval(catchUp, 300000);
  });
  async function execute(command) {
    if (!wppReady()) throw new Error('Abra e conecte o WhatsApp Web.');
    if (command.kind === 'contacts') {
      let snapshot;
      let offset = 0;
      let key;
      if (command.cursor) {
        const match = /^([\w-]{36}):(\d+)$/u.exec(command.cursor);
        if (!match) throw new Error('Reinicie a sincronização dos contatos.');
        key = match[1];
        offset = Number(match[2]);
        snapshot = snapshots.get(key);
        if (!snapshot)
          throw new Error('A aba foi recarregada. Inicie uma nova sincronização dos contatos.');
      } else {
        const contacts = await window.WPP.contact.list();
        const chats = await window.WPP.chat.list({ onlyUsers: true });
        const available = [...contacts];
        for (const chat of chats) {
          const contact = chat.contact || (await window.WPP.contact.get(chat.id));
          if (contact) available.push(contact);
        }
        const unique = new Map();
        for (const contact of available) {
          const address = wid(contact.id);
          if (contact.isMe || contact.isGroup || !/@(c\.us|s\.whatsapp\.net|lid)$/u.test(address))
            continue;
          const phone = phoneOf(contact);
          const item = {
            address,
            phone,
            name: String(contact.name || contact.pushname || '')
              .trim()
              .slice(0, 120),
          };
          const previous = unique.get(phone || address);
          if (!previous || (!previous.name && item.name)) unique.set(phone || address, item);
        }
        snapshot = [...unique.values()].sort((a, b) => a.address.localeCompare(b.address));
        snapshots.clear();
        key = crypto.randomUUID();
        snapshots.set(key, snapshot);
      }
      return {
        kind: 'contacts',
        items: snapshot.slice(offset, offset + 100),
        next: offset + 100 < snapshot.length ? `${key}:${offset + 100}` : null,
      };
    }
    if (command.kind === 'send' && /^\d{10,15}$/u.test(command.phone)) {
      const chatId = `${command.phone}@c.us`;
      const options = {
        createChat: true,
        waitForAck: true,
        detectMentioned: false,
        markIsRead: false,
      };
      const part = command.content || {
        kind: 'text',
        text: command.text,
        linkPreview: false,
      };
      let response;
      if (
        part.kind === 'text' &&
        typeof part.text === 'string' &&
        part.text.trim() &&
        part.text.length <= 5000
      ) {
        response = await window.WPP.chat.sendTextMessage(chatId, part.text, {
          ...options,
          linkPreview: part.linkPreview === true,
        });
      } else if (
        ['image', 'video', 'audio', 'document', 'sticker'].includes(part.kind) &&
        typeof part.url === 'string' &&
        part.url.length <= 28_000_000 &&
        typeof part.mimeType === 'string' &&
        part.url.startsWith(`data:${part.mimeType};base64,`) &&
        typeof part.name === 'string' &&
        part.name.length <= 255 &&
        typeof part.caption === 'string' &&
        part.caption.length <= 5000
      ) {
        if (part.voice && !['audio/ogg', 'audio/opus'].includes(part.mimeType))
          throw new Error('Mensagem de voz exige áudio OGG/Opus. Revise o arquivo no modelo.');
        if (['audio', 'sticker'].includes(part.kind) && part.caption.trim())
          throw new Error('Adicione a legenda do áudio ou figurinha em uma parte de texto.');
        response = await window.WPP.chat.sendFileMessage(chatId, part.url, {
          ...options,
          type: part.kind,
          filename: part.name,
          mimetype: part.mimeType,
          ...(part.caption ? { caption: part.caption } : {}),
          ...(part.kind === 'audio' ? { isPtt: part.voice === true } : {}),
        });
      } else if (
        part.kind === 'location' &&
        Number.isFinite(part.latitude) &&
        Math.abs(part.latitude) <= 90 &&
        Number.isFinite(part.longitude) &&
        Math.abs(part.longitude) <= 180 &&
        typeof part.name === 'string' &&
        part.name.length <= 200 &&
        typeof part.address === 'string' &&
        part.address.length <= 500
      ) {
        response = await window.WPP.chat.sendLocationMessage(chatId, {
          ...options,
          lat: part.latitude,
          lng: part.longitude,
          name: part.name,
          address: part.address,
        });
      } else if (
        part.kind === 'contact' &&
        /^\+?\d{10,15}$/u.test(part.phone) &&
        typeof part.name === 'string' &&
        part.name.trim() &&
        part.name.length <= 200
      ) {
        response = await window.WPP.chat.sendVCardContactMessage(
          chatId,
          { id: `${part.phone.replace(/^\+/u, '')}@c.us`, name: part.name },
          options,
        );
      } else throw new Error('O conteúdo da mensagem precisa ser revisto no CRM.');
      if (!response?.id)
        throw new Error('O WhatsApp não confirmou a transmissão. Confira a conversa.');
      return {
        kind: 'sent',
        externalId: String(response.id),
        occurredAt: new Date().toISOString(),
      };
    }
    throw new Error('Comando não reconhecido.');
  }
  window.addEventListener('message', async (event) => {
    const input = event.data;
    if (
      event.source !== window ||
      event.origin !== location.origin ||
      input?.channel !== channel ||
      input.direction !== 'to-page' ||
      typeof input.requestId !== 'string'
    )
      return;
    if (input.type === 'status') {
      const account = wppReady() ? wid(window.WPP.conn.getMyUserId()).split('@')[0] : null;
      emit('response', {
        requestId: input.requestId,
        result: { state: wppReady() ? 'connected' : ready ? 'qr' : 'connecting', account },
      });
      return;
    }
    if (input.type !== 'execute' || !input.command?.id) return;
    if (executions.size >= 500) executions.delete(executions.keys().next().value);
    if (!executions.has(input.command.id))
      executions.set(
        input.command.id,
        execute(input.command).catch((error) => ({
          kind: 'failed',
          message: error instanceof Error ? error.message : 'Confira a conversa no WhatsApp Web.',
        })),
      );
    const result = await executions.get(input.command.id);
    emit('response', { requestId: input.requestId, result });
  });
})();
