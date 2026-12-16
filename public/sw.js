/* Service worker mínimo da Monches: habilita instalação (PWA) e notificações do navegador.
   Não faz cache de dados da aplicação para evitar servir informações desatualizadas ou de outra empresa. */
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  // Requisições de API, SSE e arquivos autenticados seguem direto para a rede, sem cache do service worker.
  try {
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  } catch { return; }
  // Demais recursos estáticos usam a rede normalmente; o navegador aplica o cache HTTP.
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || '/';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of all) {
      if ('focus' in client) {
        try { await client.navigate(link); } catch { /* alguns navegadores não permitem navegar */ }
        return client.focus();
      }
    }
    return self.clients.openWindow(link);
  })());
});
