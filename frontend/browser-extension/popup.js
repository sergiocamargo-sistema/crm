chrome.storage.local.get(['credentials', 'notice', 'connection']).then((state) => {
  document.getElementById('status').textContent = !state.credentials
    ? 'Vincule este computador pela configuração do CRM.'
    : state.connection === 'connected'
      ? 'Conectado ao WhatsApp Web.'
      : 'Aguardando o WhatsApp Web neste navegador.';
  document.getElementById('notice').textContent = state.notice || '';
});
