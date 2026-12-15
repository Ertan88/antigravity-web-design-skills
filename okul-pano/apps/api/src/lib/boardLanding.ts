/**
 * Tahtadaki karekod telefonun kendi kamerasıyla okutulunca açılan sayfa (tasarım A). Karekoddaki adres
 * (<sunucu>/tahta#<imzalı içerik> ya da /tahta-bagla#<kod>) tarayıcıda açılır; içerik adresin # sonrasında olduğu için
 * sunucuya gelmez, sayfadaki betik okur. Uygulama yüklüyse "Uygulamada aç" uygulamanın /tahta/ac ekranını açar;
 * değilse "Tarayıcıda aç" uygulamanın web sürümünde (/app) aynı ekranı açar. İçerik yalnızca beklenen biçimdeyse
 * bağlantıya konur (karekod 30 sn'de bir yenilenir; süresi dolmuşsa ekran "yeni karekodu okutun" der).
 */
export function boardLandingPage(kind: 'open' | 'pair'): string {
  const title = kind === 'open' ? 'Tahtayı aç' : 'Tahtayı okula bağla';
  const lead = kind === 'open' ? 'Bu karekod tahtayı Okul Yayın uygulamasıyla açar.' : 'Bu karekod tahtayı Okul Yayın uygulamasıyla okula bağlar. Bağlamayı idare ve tahta sorumluları yapar.';
  return `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>${title} · Okul Yayın</title>
<style>
:root{--bg:#f4f3f0;--card:#fff;--ink:#1c1b19;--muted:#6b665e;--brand:#0f766e;--on-brand:#fff;--line:#e3e0da}
@media (prefers-color-scheme:dark){:root{--bg:#121110;--card:#1f1e1c;--ink:#f3f1ec;--muted:#a8a39a;--brand:#5eead4;--on-brand:#0b1220;--line:#34322e}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:24px;padding:28px 22px;text-align:center}
h1{margin:0 0 6px;font-size:24px}
p{margin:0 0 18px;color:var(--muted)}
a.btn{display:block;padding:15px 18px;border-radius:16px;font-weight:700;text-decoration:none;margin-top:10px}
a.primary{background:var(--brand);color:var(--on-brand)}
a.secondary{border:1px solid var(--line);color:var(--ink)}
small{display:block;margin-top:18px;color:var(--muted);font-size:14px}
small a{color:var(--brand)}
[hidden]{display:none!important}
</style>
</head>
<body data-kind="${kind}">
<main>
  <h1>${title}</h1>
  <p>${lead}</p>
  <a id="app" class="btn primary" href="okulpano:///tahta/okut">Uygulamada aç</a>
  <a id="web" class="btn secondary" href="/app/tahta/okut">Tarayıcıda aç</a>
  <small id="get" hidden>Uygulama yüklü değil mi? <a href="/indir">Android uygulamasını indirin</a>.</small>
  <small id="bad" hidden>Karekod okunamadı. Tahtadaki güncel karekodu uygulamadaki karekod düğmesiyle okutun.</small>
  <small>Karekod 30 saniyede bir yenilenir. Açılmazsa tahtadaki yeni karekodu okutun.</small>
</main>
<script src="/tahta-sayfa.js"></script>
</body>
</html>`;
}

/**
 * Sayfanın betiği ayrı dosyadır: içerik güvenlik politikası (CSP) satır içi betiği engeller. Karekoddaki içerik
 * adresin # sonrasındadır; betik onu okuyup "Uygulamada aç" ve "Tarayıcıda aç" bağlantılarına koyar.
 */
export const BOARD_LANDING_SCRIPT = String.raw`(function () {
  var h = decodeURIComponent(location.hash.slice(1));
  var kind = document.body.getAttribute('data-kind');
  var ok = kind === 'open' ? /^[0-9a-f-]{36}\.[A-Za-z0-9_-]{8,40}\.\d{9,11}\.[A-Za-z0-9_-]{16,40}$/.test(h) : /^[A-Z0-9]{6}$/i.test(h);
  if (/iphone|ipad|ipod/i.test(navigator.userAgent)) document.getElementById('app').hidden = true;
  if (!ok) { document.getElementById('bad').hidden = false; return; }
  var q = kind === 'open' ? 'q=' + encodeURIComponent(h) : 'kod=' + encodeURIComponent(h.toUpperCase());
  document.getElementById('app').href = 'okulpano:///tahta/ac?' + q;
  document.getElementById('web').href = '/app/tahta/ac?' + q;
  // iPhone ve iPad'de uygulama yok: doğrudan telefonun web sürümü açılır (giriş yapılmamışsa önce giriş istenir)
  var ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (ios) { location.replace(document.getElementById('web').href); return; }
  if (/android/i.test(navigator.userAgent)) document.getElementById('get').hidden = false;
})();
`;
