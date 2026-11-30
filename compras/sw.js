/**
 * Service worker do app Compras.
 *
 * Regra deliberada: a API do Grocy NUNCA entra em cache.
 *
 * Um preço velho servido do cache seria pior do que não funcionar: o usuário
 * veria "R$ 5,00" num item que hoje custa "R$ 9,90" e才是最 perigoso dos
 * modos de falha — silenciosamente errado. Melhor erro visível.
 *
 * O que entra em cache é só a casca: HTML, CSS, JS, ícones, manifest.
 */

// Sobe a cada mudança em css/ ou js/. Online isso é desnecessário (o fetch é
// rede-primeiro e o Caddy manda no-cache), mas é o que garante que quem está
// sem túnel não abra o app de uma versão antiga.
const VERSAO = "compras-v37";
const CASCA = [
  "./",
  "./index.html",
  "./css/app.css",
  "./js/app.js",
  "./js/api.js",
  "./js/catalogo.js",
  "./js/supermercados.js",
  "./js/sync-grocy.js",
  "./js/compras.js",
  "./js/state.js",
  "./js/memoria.js",
  "./js/util.js",
  "./js/scan.js",
  "./js/cupom.js",
  "./js/nfce.js",
  "./manifest.webmanifest",
  "./icones/icone-192.png",
  "./icones/icone-512.png",
];

self.addEventListener("install", (ev) => {
  ev.waitUntil(
    caches
      .open(VERSAO)
      // addAll é tudo-ou-nada: se um arquivo faltar, nenhum cacheia e a
      // instalação inteira falha. Por isso adiciona um a um.
      .then((c) => Promise.all(CASCA.map((u) => c.add(u).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (ev) => {
  ev.waitUntil(
    caches
      .keys()
      .then((chaves) =>
        Promise.all(chaves.filter((k) => k !== VERSAO).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  if (req.method !== "GET") return; // POST de compra vai sempre à rede

  const url = new URL(req.url);

  // Fora do nosso escopo: deixa passar direto.
  if (url.origin !== self.location.origin) return;

  // API e painel do Grocy: rede, sem cache, sem interceptor.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/grocy")) return;

  // Casca do app: rede primeiro, cache como reserva para o túnel cair.
  ev.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp && resp.ok) {
          const copia = resp.clone();
          caches.open(VERSAO).then((c) => c.put(req, copia)).catch(() => {});
        }
        return resp;
      })
      .catch(() =>
        caches.match(req).then((ache) => {
          if (ache) return ache;
          // Navegação offline sem nada em cache: devolve a casca mesmo assim,
          // senão o Chrome mostra a página de erro do navegador.
          if (req.mode === "navigate") return caches.match("./index.html");
          return new Response("offline", { status: 503, statusText: "offline" });
        })
      )
  );
});