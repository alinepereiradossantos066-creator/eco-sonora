/**
 * sw.js — Service Worker do Eco Sonora
 * ------------------------------------------------------------
 * Responsável por instalar o "app shell" em cache e permitir que o
 * jogo funcione 100% offline após a primeira visita. Não depende de
 * nenhum servidor externo: apenas cacheia os arquivos estáticos do
 * próprio jogo (HTML, CSS, JS, manifest, ícones e as gravações da
 * pasta sounds/, listadas em js/sound-files.js, e as músicas de fundo
 * da pasta music/, listadas em js/music-files.js).
 *
 * Estratégia:
 *  - install  -> pré-cacheia todo o app shell.
 *  - activate -> remove caches de versões antigas.
 *  - fetch    -> "cache first, network fallback" para navegação e
 *                assets estáticos, com atualização em segundo plano.
 */

importScripts("./js/sound-files.js"); // define self.ECO_SOUND_FILES
importScripts("./js/music-files.js"); // define self.ECO_MUSIC_FILES
importScripts("./js/regions.js"); // define self.EcoRegions
importScripts("./js/characters.js"); // define self.EcoCharacters

const CACHE_VERSION = "eco-sonora-v14";
const CACHE_NAME = `eco-sonora-cache-${CACHE_VERSION}`;

const APP_SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./manifest.json",
  "./js/storage.js",
  "./js/speech-manager.js",
  "./js/sound-files.js",
  "./js/audio-manager.js",
  "./js/music-files.js",
  "./js/music-manager.js",
  "./js/characters.js",
  "./js/items.js",
  "./js/regions.js",
  "./js/derivatives-data.js",
  "./js/game.js",
  "./js/app.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  ...Object.values(self.ECO_SOUND_FILES || {}).map((s) => "./" + s.file),
  ...Object.values(self.ECO_MUSIC_FILES || {}).map((m) => "./" + m.file),
  ...(self.EcoCharacters ? self.EcoCharacters.allFiles() : []).map((f) => "./" + f)
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("eco-sonora-cache-") && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Só tratamos requisições GET dentro do escopo do próprio app.
  if (request.method !== "GET") return;

  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          // Atualiza o cache silenciosamente para a próxima visita offline.
          if (response && response.status === 200 && response.type === "basic") {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => cached || caches.match("./index.html"));

      // Cache-first: responde rápido com o que já temos, mas atualiza em paralelo.
      return cached || networkFetch;
    })
  );
});
