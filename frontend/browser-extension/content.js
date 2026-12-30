(() => {
  const channel = 'gabinete-whatsapp-v1';
  const waiting = new Map();
  function request(type, command) {
    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      const timeout = setTimeout(
        () => {
          waiting.delete(requestId);
          resolve({
            kind: 'failed',
            message: 'A aba não respondeu. Confira a conversa antes de tentar novamente.',
          });
        },
        type === 'status' ? 4000 : 120000,
      );
      waiting.set(requestId, (result) => {
        clearTimeout(timeout);
        resolve(result);
      });
      window.postMessage(
        { channel, direction: 'to-page', type, requestId, command },
        location.origin,
      );
    });
  }
  window.addEventListener('message', (event) => {
    const value = event.data;
    if (
      event.source !== window ||
      event.origin !== location.origin ||
      value?.channel !== channel ||
      value.direction !== 'from-page'
    )
      return;
    if (value.type === 'response') {
      waiting.get(value.requestId)?.(value.result);
      waiting.delete(value.requestId);
    }
    if (value.type === 'message')
      chrome.runtime
        .sendMessage({ type: 'observed-message', message: value.message })
        .catch(() => {});
    if (value.type === 'notice')
      chrome.runtime.sendMessage({ type: 'notice', notice: value.notice }).catch(() => {});
  });
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message.type === 'status' || message.type === 'execute') {
      request(message.type, message.command).then(respond);
      return true;
    }
    return false;
  });
  const tick = () => chrome.runtime.sendMessage({ type: 'tick' }).catch(() => {});
  setInterval(tick, 4000);
  tick();
})();
