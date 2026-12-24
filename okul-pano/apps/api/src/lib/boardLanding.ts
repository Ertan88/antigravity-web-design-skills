/**
 * Eski tahta programlarının karekodu site adresidir (<sunucu>/tahta#… ve /tahta-bagla#…); telefonun kendi kamerasıyla
 * okutulunca bu sayfa açılır. Sayfa hiçbir yere yönlendirmez: giriş, kayıt, uygulama ve indirme bağlantısı yoktur
 * (öğrenciler karekoddan siteye ulaşmasın). Tahta 0.30.2'den beri karekod adres değildir, kamera sayfa açmaz.
 */
export function boardLandingPage(): string {
  return `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>Akıllı tahta karekodu</title>
<style>
:root{--bg:#f4f3f0;--card:#fff;--ink:#1c1b19;--muted:#6b665e;--line:#e3e0da}
@media (prefers-color-scheme:dark){:root{--bg:#121110;--card:#1f1e1c;--ink:#f3f1ec;--muted:#a8a39a;--line:#34322e}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:24px;padding:28px 22px;text-align:center}
h1{margin:0 0 6px;font-size:22px}
p{margin:0;color:var(--muted)}
</style>
</head>
<body>
<main>
  <h1>Bu karekod yalnızca tahtayı açar</h1>
  <p>Öğretmenler karekodu uygulamadaki Okut düğmesiyle okutur.</p>
</main>
</body>
</html>`;
}
