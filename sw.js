// 앱 껍데기 캐시: 네트워크 우선, 실패하면 캐시(같은 기기 모드는 오프라인도 됨). 버전 바꾸면 옛 캐시 정리.
const VERSION = 'rummi-v54';
const SHELL = ['./', './index.html', './style.css', './manifest.json', './js/app.js', './js/game.js', './js/rules.js', './js/cpu.js', './js/view.js', './js/host.js', './js/net.js', './js/version.js', './js/handoff.js', './icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'no-cache' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;   // CDN(PeerJS·QR)은 브라우저 기본 처리
  // 브라우저 HTTP 캐시(Pages는 10분)를 거치면 배포 직후에도 옛 CSS·JS가 나와서 매번 서버에 확인
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(res => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); } return res; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
