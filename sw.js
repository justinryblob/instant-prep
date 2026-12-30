/* Instant Prep service worker: lets the site be installed and opens saved pages with no internet.
   Online, pages always come from the network first, so a new deploy shows up straight away and there is no version
   number to bump here. The saved copy is used only when the network fails or takes longer than SLOW.
   A guide is saved when a student opens it. The homepage can also save every guide at once (see "take it with you"
   in index.html, which writes to the same PAGES cache).
   Other sites share this address (justinryblob.github.io), and their caches too: only ever touch 'instant-prep-' ones.
   To turn this off, see "Offline use" in README.md. Don't just delete this file. */
const PAGES = 'instant-prep-pages', FILES = 'instant-prep-files';
const ROOT = self.registration.scope; // e.g. https://justinryblob.github.io/instant-prep/
const OFFLINE = ROOT + 'offline.html';
const SLOW = 4000; // ms to wait for the network before showing a saved copy
const FONTS = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'];

// one key per page, whatever ?query or #section it was opened with
const keyOf = u => { const x = new URL(u); return x.origin + x.pathname.replace(/index\.html$/, ''); };
// redirected copies can't be used to open a page, and error pages must never replace a good copy
const good = r => r.ok && !r.redirected;
const save = async (cache, key, res) => { try { await (await caches.open(cache)).put(key, res); } catch {} }; // storage may be full
const saved = (cache, key) => caches.open(cache).then(c => c.match(key)).catch(() => undefined);

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const files = await caches.open(FILES);
    await files.addAll(['offline.html', 'assets/logo.webp', 'assets/hero.webp', 'assets/favicon.png'].map(f => new Request(ROOT + f, { cache: 'no-cache' })));
    await (await caches.open(PAGES)).add(new Request(ROOT, { cache: 'no-cache' }));
  })());
});

self.addEventListener('activate', e => e.waitUntil((async () => {
  await self.clients.claim();
  // the page that was already open when this worker first started didn't go through it: save it now
  for (const c of await self.clients.matchAll({ type: 'window' })) {
    const key = keyOf(c.url);
    if (!key.startsWith(ROOT) || !key.endsWith('/') || await saved(PAGES, key)) continue;
    const r = await fetch(key).catch(() => null);
    if (r && good(r)) await save(PAGES, key, r);
  }
})()));

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || req.headers.has('range')) return;
  if (FONTS.includes(url.origin)) return e.respondWith(font(e, req, url));
  if (!req.url.startsWith(ROOT)) return;
  if (req.mode === 'navigate') return e.respondWith(page(e, req));
  if (url.pathname.startsWith(new URL(ROOT).pathname + 'assets/')) e.respondWith(file(e, req));
});

async function page(e, req) {
  const key = keyOf(req.url);
  const net = fetch(req).then(r => {
    if (good(r) && key.endsWith('/')) e.waitUntil(save(PAGES, key, r.clone()));
    return r;
  });
  e.waitUntil(net.catch(() => {})); // on a slow connection, still save the new copy once it arrives
  const copy = await saved(PAGES, key);
  // no saved copy: wait for the network. Offline, /physics-30/magnetism goes to /physics-30/magnetism/ as it would online
  if (!copy) return net.catch(async () => await saved(PAGES, key + '/') ? Response.redirect(key + '/') : offline());
  const slow = new Promise(done => setTimeout(done, SLOW, copy));
  return Promise.race([net.then(r => r.status >= 500 ? copy : r, () => copy), slow]);
}

// shown at the address of the page that was asked for, so "Try again" is a plain reload; <base> keeps its links right
async function offline() {
  const r = await saved(FILES, OFFLINE);
  if (!r) return Response.error();
  const html = (await r.text()).replace('<head>', `<head><base href="${ROOT}">`);
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

// pictures: the saved copy at once, refreshed in the background
async function file(e, req) {
  const net = fetch(req).then(r => { if (good(r)) e.waitUntil(save(FILES, req.url, r.clone())); return r; });
  e.waitUntil(net.catch(() => {}));
  return await saved(FILES, req.url) || net;
}

// Google Fonts: font files never change, so a saved one is final; the stylesheet is refreshed in the background
async function font(e, req, url) {
  const copy = await saved(FILES, req.url);
  if (copy && url.origin === FONTS[1]) return copy;
  // asked for with CORS, because browsers count each response without it as several megabytes of storage
  const net = fetch(req.url, { mode: 'cors', credentials: 'omit' }).then(r => { if (good(r)) e.waitUntil(save(FILES, req.url, r.clone())); return r; });
  e.waitUntil(net.catch(() => {}));
  return copy || net;
}
