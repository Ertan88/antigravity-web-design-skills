import { backupConfig } from '../lib/platformBackup.ts';
import { DPA_DATE, DPA_PATH, DPA_VERSION, faqFor, formatPhone, PHONE_TEMPLATE } from '@okulpano/shared';
import type { Env } from '../env.ts';

/*
 * Tanıtım sitesi (kök adres): sunucuda düz HTML olarak üretilir; derleme adımı ve satır içi betik yoktur.
 * Hizmeti sunanın adı ve iletişim bilgileri ortam değişkenlerinden gelir; boşsa sayfada sarı yer tutucu görünür.
 */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Paketlerin içeriği (`packages/shared/src/features.ts` ile aynı ayrım). Fiyat satış başlayınca eklenir. */
const PLAN_ITEMS = {
  basic: ['Koridor panosu: zil, şu an derste, nöbetçiler', 'Duyuru, kayan yazı, sınav sayacı', 'Ders programı, nöbet, izin ve görevlendirme', 'Sınav ve çalışma takvimi, okul sorunları', 'Mobil uygulama (bütün öğretmenler)'],
  pro: ['Temel paketteki her şey', 'Akıllı tahta kilidi (Pardus)', 'Öğrenci işlemleri: gözlem, ayın öğrencisi, rehberlik', 'İşletmelerde mesleki eğitim', 'Okul yedeği'],
};

const MARK = `<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false"><rect width="64" height="64" rx="15" fill="#0E5E66"/><rect x="9" y="16" width="46" height="30" rx="7" fill="none" stroke="#fff" stroke-width="3.5"/><rect x="15" y="22" width="7" height="18" rx="2" fill="#fff"/><rect x="25" y="22" width="24" height="18" rx="2.5" fill="#fff"/><path d="M34 26.5 L41.5 31 L34 35.5 Z" fill="#0E5E66"/><circle cx="52" cy="15" r="5.5" fill="#F5B83D" stroke="#0E5E66" stroke-width="3"/><rect x="25" y="50" width="14" height="3.5" rx="1.75" fill="#fff"/></svg>`;

const brand = (href = '/') => `<a class="brand" href="${href}" aria-label="Okul Yayın ana sayfa">${MARK}<span>okul<b>yayın</b></span></a>`;

/** Ortam değişkeni ya da yer tutucu */
const val = (v: string | undefined, placeholder: string) => (v ? esc(v) : `<span class="ph">${esc(placeholder)}</span>`);

export interface SiteInfo {
  /** Veri sorumlusu (hizmeti sunan kişi): yalnızca ad; adres ve vergi bilgisi satış başlayınca eklenir */
  sellerName?: string;
  email?: string;
  phone?: string;
  publicUrl: string;
  signupOpen: boolean;
  trialDays: number;
  dataRegion: string;
  /** Günlük yedeğin saklandığı sağlayıcı (yedek ayarlıysa) */
  backupProvider?: string;
}

export const siteInfo = (env: Env): SiteInfo => ({
  sellerName: env.SELLER_NAME,
  email: env.CONTACT_EMAIL,
  phone: env.CONTACT_PHONE,
  publicUrl: env.PUBLIC_URL.replace(/\/$/, ''),
  signupOpen: env.SIGNUP_MODE !== 'closed',
  trialDays: env.TRIAL_DAYS,
  dataRegion: env.DATA_REGION,
  backupProvider: backupConfig(env)?.provider,
});

/** "Ücretsiz dene" düğmesi: kayıt kapalıysa tanıtım isteğine gider */
const trialHref = (i: SiteInfo) => (i.signupOpen ? '/admin/kayit' : '/iletisim?konu=demo');
const trialText = (i: SiteInfo, long = false) => (i.signupOpen ? (long ? `${i.trialDays} gün ücretsiz dene` : 'Ücretsiz dene') : 'Tanıtım iste');

const telHref = (p: string) => `tel:${p.replace(/[^\d+]/g, '')}`;
const waHref = (p: string) => {
  let d = p.replace(/\D/g, '');
  if (d.startsWith('0')) d = `90${d.slice(1)}`;
  return `https://wa.me/${d}`;
};

interface PageOpts {
  path: string;
  title: string;
  description: string;
  body: string;
  nav?: 'home' | 'contact' | 'legal';
}

function layout(i: SiteInfo, o: PageOpts): string {
  const url = `${i.publicUrl}${o.path}`;
  const link = (href: string, text: string, current = false) => `<a href="${href}"${current ? ' aria-current="page"' : ''}>${text}</a>`;
  const home = o.nav === 'home' ? '' : '/';
  return `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:locale" content="tr_TR">
<meta property="og:site_name" content="Okul Yayın">
<meta property="og:title" content="${esc(o.title)}">
<meta property="og:description" content="${esc(o.description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(i.publicUrl)}/site/img/pano-ders.webp">
<meta name="theme-color" content="#0E5E66">
<link rel="icon" href="/site/logo.svg" type="image/svg+xml">
<link rel="preload" href="/site/fonts/jakarta-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/site/site.css">
<script src="/site/site.js" defer></script>
</head>
<body>
<a class="skip" href="#icerik">İçeriğe geç</a>
<header class="top">
  <div class="wrap nav">
    ${brand()}
    <div class="grow"></div>
    <nav class="nav-links" id="menu" aria-label="Ana menü">
      ${link(`${home}#ozellikler`, 'Özellikler')}
      ${link(`${home}#fiyatlar`, 'Paketler')}
      ${link(`${home}#sss`, 'SSS')}
      ${link('/iletisim', 'İletişim', o.nav === 'contact')}
    </nav>
    <a class="btn btn-line nav-login" href="/giris">Giriş yap</a>
    <a class="btn btn-brand nav-trial" href="${trialHref(i)}">${trialText(i)}</a>
    <button class="menu-btn" type="button" aria-controls="menu" aria-expanded="false" aria-label="Menüyü aç">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
    </button>
  </div>
</header>
<main id="icerik">
${o.body}
</main>
${o.nav === 'home' ? `<div class="mbar" hidden><a class="btn btn-brand" href="${trialHref(i)}">${trialText(i, true)}</a><a class="btn btn-line" href="/iletisim?konu=demo">Tanıtım iste</a></div>` : ''}
${footer(i)}
</body>
</html>`;
}

function footer(i: SiteInfo): string {
  return `<footer class="foot">
  <div class="wrap">
    <div class="foot-grid">
      <div>${brand('/')}<p>Okullar için dijital pano ve okul yönetimi.</p></div>
      <div><h4>Ürün</h4><ul><li><a href="/#ozellikler">Özellikler</a></li><li><a href="/#fiyatlar">Paketler</a></li><li><a href="/#sss">SSS</a></li><li><a href="/giris">Giriş yap</a></li></ul></div>
      <div><h4>Yasal</h4><ul><li><a href="/kvkk">KVKK Aydınlatma Metni</a></li><li><a href="/gizlilik">Gizlilik ve Çerezler</a></li><li><a href="/kullanim-kosullari">Kullanım Koşulları</a></li><li><a href="${DPA_PATH}">Veri İşleme Sözleşmesi</a></li><li><a href="/hesap-sil">Hesabı silme</a></li></ul></div>
      <div><h4>İletişim</h4><ul><li><a href="/iletisim">İletişim formu</a></li><li>${i.email ? `<a href="mailto:${esc(i.email)}">${esc(i.email)}</a>` : '<span><span class="ph">E-posta</span></span>'}</li><li>${i.phone ? `<a href="${telHref(i.phone)}">${esc(i.phone)}</a>` : '<span><span class="ph">Telefon</span></span>'}</li></ul></div>
    </div>
    <div class="foot-legal"><span>© ${new Date().getFullYear()} Okul Yayın</span><span>·</span><span>Hizmeti sunan: ${val(i.sellerName, 'Ad Soyad')}</span></div>
  </div>
</footer>`;
}

/* ---------------- Ana sayfa ---------------- */

const SLIDES: { img: string; w: number; h: number; tall?: boolean; kicker: string; title: string; alt: string }[] = [
  { img: 'pano-ders', w: 1600, h: 900, kicker: 'Koridor panosu', title: 'Zil, şu an derste, nöbetçiler ve duyurular tek ekranda', alt: 'Koridor panosu: zil sayacı, şu an derste olan sınıflar, nöbetçi öğretmenler ve duyuru' },
  { img: 'panel-gorevlendirme', w: 1440, h: 900, kicker: 'Ders görevlendirme', title: 'İzinli öğretmenin boş dersleri ve önerilen öğretmenler', alt: 'Yönetim panelinde ders görevlendirme sayfası' },
  { img: 'mobil-gorevlendirme', w: 600, h: 1222, tall: true, kicker: 'Telefondan', title: 'Görevlendirme telefondan da birkaç dokunuşla yapılır', alt: 'Mobil uygulamada ders görevlendirme ekranı' },
  { img: 'panel-zil', w: 1440, h: 900, kicker: 'Zil saatleri', title: 'Günün ders sayısına göre kendiliğinden seçilen zil', alt: 'Yönetim panelinde zil saatleri sayfası' },
  { img: 'mobil-merkez', w: 600, h: 1222, tall: true, kicker: 'Merkez', title: 'O anki ders, izinliler, nöbet ve panolar bir bakışta', alt: 'Mobil uygulamanın Merkez ekranı' },
  { img: 'panel-nobet', w: 1440, h: 900, kicker: 'Nöbet çizelgesi', title: 'Excel’den yüklenen nöbet çizelgesi, taşımalı ve öğle nöbeti', alt: 'Yönetim panelinde nöbet çizelgesi' },
];

const img = (name: string, w: number, h: number, alt: string, cls = 'shot', lazy = true) =>
  `<img class="${cls}" src="/site/img/${name}.webp" width="${w}" height="${h}" alt="${esc(alt)}"${lazy ? ' loading="lazy" decoding="async"' : ' fetchpriority="high"'}>`;

/** Sık sorulan sorular (masaüstü ve telefon tasarımında aynı) */
function faqList(i: SiteInfo): [string, string][] {
  return faqFor('site', { trialDays: i.trialDays, region: i.dataRegion }).map((f) => [esc(f.q), esc(f.a)]);
}

function homeBody(i: SiteInfo): string {
  const check = (items: string[]) => `<ul class="check">${items.map((x) => `<li>${x}</li>`).join('')}</ul>`;
  // Telefonda masaüstü ekran görüntüleri okunmaz: phone: 'hide' görseli gizler, ya da yerine telefon görüntüsü konur
  const feat = (kicker: string, title: string, items: string[], media: string, rev = false, phone: 'keep' | 'hide' | string = 'keep') =>
    `<div class="feat${rev ? ' rev' : ''}"><div><div class="kick">${kicker}</div><h2>${title}</h2>${check(items)}</div><div class="feat-media${phone === 'hide' ? ' no-phone' : ''}">${
      phone !== 'keep' && phone !== 'hide' ? `<div class="only-desk">${media}</div><div class="only-phone">${phone}</div>` : media
    }</div></div>`;

  const hero = `<section class="hero"><div class="wrap">
  <div class="hero-head">
    <div><span class="pill">Okul müdürleri ve müdür yardımcıları için</span><h1>Sabah ilk iş: bugün kim izinli, hangi ders boş?</h1></div>
    <div>
      <p class="lead">Okul Yayın; nöbeti, izni, ders görevlendirmeyi ve koridordaki panoyu tek yerde toplar. Pano, yönetim paneli ve telefon uygulaması birlikte çalışır.</p>
      <div class="cta-row"><a class="btn btn-brand" href="${trialHref(i)}">${trialText(i, true)}</a><a class="btn btn-line" href="/iletisim?konu=demo">Tanıtım iste</a></div>
      <p class="small" style="margin-top:12px">Kurulum 10 dakika · Kredi kartı gerekmez</p>
    </div>
  </div>
  <div class="hero-shots">${img('pano-ders', 1600, 900, 'Koridor panosu: zil sayacı, şu an derste, nöbetçiler ve duyurular', 'shot', false)}${img('mobil-merkez', 600, 1222, 'Mobil uygulamanın Merkez ekranı', 'phone', false)}</div>
</div></section>`;

  const tour = `<section class="sec white" aria-labelledby="tur-baslik"><div class="wrap">
  <div class="center"><div class="kick">Ürün turu</div><h2 id="tur-baslik" style="margin-top:8px">Okul Yayın’a yakından bakın</h2></div>
  <div class="tour" data-tour role="region" aria-roledescription="slayt gösterisi" aria-label="Ürün turu">
    <div class="tour-stage">
      ${SLIDES.map((s, k) => `<div class="tour-slide${s.tall ? ' tall' : ''}${k === 0 ? ' on' : ''}" data-kicker="${esc(s.kicker)}" data-title="${esc(s.title)}" aria-hidden="${k === 0 ? 'false' : 'true'}">${img(s.img, s.w, s.h, s.alt, '', k !== 0)}</div>`).join('')}
      <button class="tour-arrow prev" type="button" aria-label="Önceki slayt">‹</button>
      <button class="tour-arrow next" type="button" aria-label="Sonraki slayt">›</button>
    </div>
    <div class="tour-cap" aria-live="polite"><span class="n">1 / ${SLIDES.length} · ${esc(SLIDES[0]!.kicker)}</span><span class="t">${esc(SLIDES[0]!.title)}</span></div>
    <div class="tour-bar">${SLIDES.map((s, k) => `<button class="seg${k === 0 ? ' on' : ''}" type="button" aria-label="${k + 1}. slayt: ${esc(s.kicker)}"></button>`).join('')}<button class="tour-pause" type="button">❚❚ Durdur</button></div>
  </div>
  <p class="small center tour-note"><span class="only-phone">Büyütmek için görsele dokunun. </span>Görüntülerdeki okul, öğretmen ve öğrenci bilgileri örnektir.</p>
</div></section>`;

  const day = `<section class="sec"><div class="wrap">
  <div class="kick">Okulda bir gün</div><h2 style="margin-top:8px">Her saat başı bir iş daha az</h2>
  <div class="grid4 swipe">${[
    ['07:45', 'İzinli öğretmen', 'Boş dersler ve nöbet yeri listelenir, uygun öğretmen önerilir.'],
    ['08:30', 'Zil ve pano', 'Koridordaki ekran zili, şu anki dersi ve nöbetçiyi kendiliğinden gösterir.'],
    ['11:00', 'Duyuru', 'Telefondan hazırlanır, onaylanınca bütün panolarda yayınlanır.'],
    ['15:30', 'Rapor', 'Görevlendirme istatistiği ve işletmede devam çizelgesi PDF olarak hazır.'],
  ]
    .map(([t, h, p]) => `<div class="card day"><div class="time">${t}</div><h3>${h}</h3><p>${p}</p></div>`)
    .join('')}</div>
</div></section>`;

  const features = `<section class="sec white" id="ozellikler"><div class="wrap">
  <h2 class="center">Pano yalnızca gösterir; asıl iş arka planda</h2>
  ${feat('Koridor panosu', 'Okulun canlı yüzü', ['Zil vakti ve “Şu an derste”: hangi sınıfta hangi ders, hangi öğretmen', 'Nöbetçi öğretmenler, sınav sayacı, doğum günleri', 'Görselli ve videolu duyurular, kayan yazı', 'Acil durumda tek dokunuşla bütün panolarda uyarı ekranı'], img('pano-ders', 1600, 900, 'Koridor panosu'), false, 'hide')}
  ${feat('Ders görevlendirme', 'İzinli öğretmenin dersi boş kalmasın', ['Boş dersler ve nöbet yeri kendiliğinden listelenir', 'Nöbetçi ve o saatte boş olan öğretmen önerilir', 'Görevlendirme istatistiği ve sınıf geçmişi'], img('panel-gorevlendirme', 1440, 900, 'Ders görevlendirme sayfası'), true, img('mobil-gorevlendirme', 600, 1222, 'Mobil uygulamada ders görevlendirme', 'phone'))}
  ${feat('Mobil uygulama', 'Okul cebinizde', ['Merkez: o anki ders, izinliler, nöbet, panolar', 'Öğretmen için ders programı, nöbet ve hatırlatmalar', 'İzin bildirimi ve onay', 'Panolara uzaktan komut'], img('mobil-merkez', 600, 1222, 'Mobil uygulamanın Merkez ekranı', 'phone'))}
  ${feat('Zil ve ders düzeni', 'Okulunuzun gerçek işleyişine uyar', ['Günün ders sayısına göre zil', 'İkili öğretim, sınıfa özel zil, arife ve tatiller', 'e-Okul ders programını PDF’ten içe aktarma', 'MEB çalışma takvimi kendiliğinden gelir'], img('panel-zil', 1440, 900, 'Zil saatleri sayfası'), true, 'hide')}
</div></section>`;

  const mods = `<section class="sec mods"><div class="wrap">
  <h2>Bütün modüller</h2><p class="lead" style="margin-top:10px">Okulunuza gerekeni açın; gerekmeyen menüde görünmez.</p>
  <div class="grid4 mod-grid">${[
    ['📺', 'Koridor panosu', 'Yatay ya da dikey; tam pano, yalnızca duyurular ya da tam ekran saat'],
    ['🛡️', 'Nöbet çizelgesi', 'Excel’den yükleme, taşımalı ve öğle nöbeti'],
    ['👥', 'İzin ve görevlendirme', 'Boş ders ve nöbet yeri, öneri, istatistik'],
    ['🔔', 'Zil saatleri', 'Ders sayısına göre, ikili öğretim, arife'],
    ['📣', 'Duyuru ve onay', 'Sihirbaz, onay akışı, zamanlama'],
    ['📝', 'Sınav takvimi', 'Yazılı tarihleri panoda ve telefonda'],
    ['🏭', 'Mesleki eğitim', 'İşletmede devam, rehberlik formları (PDF)'],
    ['🚨', 'Acil durum', 'Tek dokunuşla bütün panolarda uyarı'],
  ]
    .map(([e, h, p]) => `<div class="card"><div class="ico" aria-hidden="true">${e}</div><h3>${h}</h3><p>${p}</p></div>`)
    .join('')}</div>
</div></section>`;

  const steps = `<section class="sec white steps"><div class="wrap">
  <h2 class="center">Üç adımda yayında</h2>
  <div class="grid3">${[
    ['Kayıt olun', `Okul bilgileri ve e-posta yeterli; ${i.trialDays} gün ücretsiz, kredi kartı gerekmez.`],
    ['Bilgileri yükleyin', 'Öğretmen kadrosu, nöbet ve ders programı Excel’den ya da e-Okul PDF’inden yüklenir.'],
    ['TV’yi eşleştirin', 'TV’de görünen kodu panele girin ya da QR kodu telefonla okutun.'],
  ]
    .map(([h, p], k) => `<div class="card"><div class="num">${k + 1}</div><h3>${h}</h3><p>${p}</p></div>`)
    .join('')}</div>
</div></section>`;

  const kvkk = `<section class="sec"><div class="wrap">
  ${feat('Güvenlik ve KVKK', 'Okulun verisi okulda kalır', ['Panoda devamsızlık, telefon ve not gösterilmez', 'Öğretmen yalnızca kendi işini görür; yetkiler göreve göre verilir', 'Destek ekibi okul verisini ancak müdürün verdiği süreli izinle görür', 'Saklama süreleri tanımlı; eski kayıtlar kendiliğinden silinir', 'Şifreler özetlenerek saklanır, bağlantılar yalnızca HTTPS ile kurulur'], img('panel-nobet', 1440, 900, 'Nöbet çizelgesi sayfası'), false, 'hide')}
</div></section>`;

  const priceCard = (o: { name: string; tag?: string; amount: string; unit: string; desc: string; items: string[]; best?: boolean; href: string; cta: string }) =>
    `<div class="card price${o.best ? ' best' : ''}"><div class="head"><div class="name">${o.name}</div>${o.tag ? `<span class="tag">${o.tag}</span>` : ''}</div><div class="amount">${o.amount}</div><div class="unit">${o.unit}</div><p class="desc">${o.desc}</p>${check(o.items)}<div class="spacer"></div><a class="btn ${o.best ? 'btn-brand' : 'btn-line'} btn-block" href="${o.href}">${o.cta}</a></div>`;
  // Satış henüz yok: paketlerin içeriği yazılır, fiyat yerine teklif istenir
  const pricing = `<section class="sec" id="fiyatlar"><div class="wrap">
  <div class="center"><div class="kick">Paketler</div><h2 style="margin-top:8px">Temel ve Profesyonel</h2><p class="lead" style="margin-top:10px">Denemede okul yedeği dışındaki bütün özellikler açıktır. Fiyat için bizimle iletişime geçin.</p></div>
  <div class="grid3 swipe prices">
    ${priceCard({ name: 'Temel', amount: 'Teklif', unit: 'okul başına', desc: 'Pano ve okulun günlük işleri.', items: PLAN_ITEMS.basic, href: trialHref(i), cta: trialText(i, true) })}
    ${priceCard({ name: 'Profesyonel', tag: 'En kapsamlı', amount: 'Teklif', unit: 'okul başına', desc: 'Temel paketin yanında akıllı tahta ve öğrenci işlemleri.', items: PLAN_ITEMS.pro, best: true, href: trialHref(i), cta: trialText(i, true) })}
    ${priceCard({ name: 'Kurum', amount: 'Teklif', unit: 'birden çok okul', desc: 'Kampüs, kolej ve okul grupları için.', items: ['Profesyonel paketteki her şey', 'Okullar arası tek giriş', 'Toplu kurulum ve eğitim'], href: '/iletisim?konu=quote', cta: 'Teklif iste' })}
  </div>
</div></section>`;

  const faqs = faqList(i);
  const faq = `<section class="sec white faq" id="sss"><div class="wrap">
  <h2>Sık sorulan sorular</h2>
  <div class="grid2">${faqs.map(([q, a]) => `<details class="card"><summary><h3>${q}</h3></summary><p>${a}</p></details>`).join('')}</div>
</div></section>`;

  const final = `<section class="sec"><div class="wrap"><div class="final">
  ${MARK}<h2>Okulunuzda ${i.trialDays} gün ücretsiz deneyin</h2><p>Kredi kartı gerekmez.</p>
  <div class="cta-row"><a class="btn btn-gold" href="${trialHref(i)}">${i.signupOpen ? 'Hemen başla →' : 'Tanıtım iste →'}</a><a class="btn btn-line" href="/iletisim">Bize yazın</a></div>
</div></div></section>`;

  return hero + tour + day + features + mods + steps + kvkk + pricing + faq + final;
}

/**
 * Telefon tasarımı (A, "uygulama mağazası gibi"): aynı adreste, yalnızca dar ekranda görünür; masaüstü tasarımı
 * değişmez. Kısa başlık, tek büyük düğme, yapışkan sekmeler, telefon ekran görüntüleri yana kaydırılır.
 */
function phoneBody(i: SiteInfo): string {
  const shots: [string, string, string][] = [
    ['mobil-merkez', 'Okul cebinizde', 'O anki ders, izinliler, nöbet ve panolar tek ekranda.'],
    ['mobil-gorevlendirme', 'Ders görevlendirme', 'İzinli öğretmenin dersine boş öğretmen önerilir.'],
    ['mobil-nobet', 'Nöbet', 'Boş nöbet yeri listelenir, tek dokunuşla atanır.'],
    ['mobil-ogretmen', 'Öğretmen için', 'Ders programı, nöbet ve teneffüs sayacı.'],
    ['mobil-kumanda', 'Pano kumandası', 'Koridordaki ekran telefondan yönetilir.'],
  ];
  const mods: [string, string][] = [
    ['📺', 'Koridor panosu'],
    ['🛡️', 'Nöbet çizelgesi'],
    ['👥', 'İzin ve görevlendirme'],
    ['🔔', 'Zil saatleri'],
    ['📣', 'Duyuru ve onay'],
    ['📝', 'Sınav takvimi'],
    ['🏭', 'Mesleki eğitim'],
    ['🚨', 'Acil durum'],
  ];
  const plan = (name: string, amount: string, unit: string, items: string[], best = false, href = trialHref(i), cta = trialText(i, true)) =>
    `<div class="m-price${best ? ' best' : ''}"><div class="m-price-head"><b>${name}</b>${best ? '<span class="tag">En kapsamlı</span>' : ''}</div><div class="m-amount">${amount}</div><div class="m-unit">${unit}</div><ul class="check">${items.map((x) => `<li>${x}</li>`).join('')}</ul><a class="btn ${best ? 'btn-brand' : 'btn-line'} btn-block" href="${href}">${cta}</a></div>`;
  return `<section class="m-hero"><div class="wrap">
  <h1>Sabah ilk iş: bugün kim izinli, hangi ders boş?</h1>
  <p class="m-lead">Nöbet, izin, ders görevlendirme ve koridor panosu tek yerde.</p>
  <a class="btn btn-brand btn-block m-cta" href="${trialHref(i)}">${trialText(i, true)}</a>
  <p class="small">Kurulum 10 dakika · Kredi kartı gerekmez</p>
</div></section>
<nav class="m-tabs" aria-label="Bölümler"><div class="wrap"><a href="#m-ozellikler">Neler yapar</a><a href="#m-fiyatlar">Paketler</a><a href="#m-sss">SSS</a><a href="#m-iletisim">İletişim</a></div></nav>
<section class="m-sec" id="m-ozellikler"><div class="wrap">
  <h2>Neler yapar</h2>
  <div class="m-shots">${shots
    .map(([n, t, d]) => `<figure class="m-shot">${img(n, 600, n === 'mobil-merkez' || n === 'mobil-gorevlendirme' ? 1222 : 1298, t, 'phone')}<figcaption><b>${t}</b><span>${d}</span></figcaption></figure>`)
    .join('')}</div>
  <figure class="m-board"><button class="m-zoom" type="button" aria-label="Koridor panosunu büyüt">${img('pano-ders', 1600, 900, 'Koridor panosu: zil sayacı, şu an derste, nöbetçiler ve duyurular', 'shot')}</button><figcaption><b>Koridor panosu</b><span>Zil, şu an derste, nöbetçiler ve duyurular. Büyütmek için dokunun.</span></figcaption></figure>
  <div class="m-mods">${mods.map(([e, t]) => `<div><span aria-hidden="true">${e}</span>${t}</div>`).join('')}</div>
  <p class="small m-note">Görüntülerdeki okul, öğretmen ve öğrenci bilgileri örnektir.</p>
</div></section>
<section class="m-sec white" id="m-fiyatlar"><div class="wrap">
  <h2>Paketler</h2><p class="sub">Denemede bütün özellikler açıktır. Fiyat için bizimle iletişime geçin.</p>
  <div class="m-prices swipe prices">
    ${plan('Temel', 'Teklif', 'okul başına', PLAN_ITEMS.basic)}
    ${plan('Profesyonel', 'Teklif', 'okul başına', PLAN_ITEMS.pro, true)}
    ${plan('Kurum', 'Teklif', 'birden çok okul', ['Profesyonel paketteki her şey', 'Okullar arası tek giriş', 'Toplu kurulum ve eğitim'], false, '/iletisim?konu=quote', 'Teklif iste')}
  </div>
</div></section>
<section class="m-sec faq" id="m-sss"><div class="wrap">
  <h2>Sık sorulan sorular</h2>
  <div class="m-faq">${faqList(i).map(([q, a]) => `<details class="card"><summary><h3>${q}</h3></summary><p>${a}</p></details>`).join('')}</div>
</div></section>
<section class="m-sec white" id="m-iletisim"><div class="wrap">
  <h2>İletişim</h2>
  <div class="m-contact">
    <a class="btn btn-line btn-block" href="/iletisim?konu=demo">Tanıtım iste</a>
    ${i.email ? `<a class="btn btn-line btn-block" href="mailto:${esc(i.email)}">${esc(i.email)}</a>` : ''}
    ${i.phone ? `<a class="btn btn-line btn-block" href="${telHref(i.phone)}">${esc(i.phone)}</a>` : ''}
    <a class="btn btn-line btn-block" href="/iletisim">Bize yazın</a>
  </div>
</div></section>`;
}

export function homePage(i: SiteInfo): string {
  return layout(i, {
    path: '/',
    nav: 'home',
    title: 'Okul Yayın · Okullar için dijital pano ve okul yönetimi',
    description: 'Koridordaki pano, yönetim paneli ve öğretmen uygulaması bir arada: zil, şu an derste, nöbet, izin ve ders görevlendirme, duyurular. 30 gün ücretsiz deneyin.',
    body: `<div class="d-home">${homeBody(i)}</div><div class="m-home">${phoneBody(i)}</div>`,
  });
}

/* ---------------- İletişim ---------------- */

export function contactPage(i: SiteInfo): string {
  const topics: [string, string, string, string][] = [
    ['demo', '🖥️', 'Tanıtım iste', '20 dakikalık görüntülü tanıtım'],
    ['quote', '🧾', 'Fiyat teklifi', 'Birden çok okul ya da ek pano'],
    ['question', '❓', 'Soru sor', 'Satın almadan önce merak ettikleriniz'],
  ];
  const times = ['Hafta içi sabah', 'Hafta içi öğleden sonra', 'Hafta içi akşam', 'Fark etmez'];
  const roles = ['Müdür', 'Müdür yardımcısı', 'Öğretmen', 'Kurum yöneticisi', 'Diğer'];
  const alt: string[] = [];
  alt.push(i.email ? `E-posta: <a href="mailto:${esc(i.email)}">${esc(i.email)}</a>` : 'E-posta: <span class="ph">iletişim e-postası</span>');
  alt.push(i.phone ? `Telefon ve WhatsApp: <a href="${telHref(i.phone)}">${esc(formatPhone(i.phone))}</a> · <a href="${waHref(i.phone)}" rel="noopener">WhatsApp’tan yaz</a>` : 'Telefon ve WhatsApp: <span class="ph">telefon</span>');
  const body = `<div class="wrap contact">
  <div class="center"><div class="kick">İletişim</div><h1 style="margin-top:10px;font-size:clamp(32px,4.4vw,46px)">Bize yazın</h1><p class="lead" style="margin-top:10px">Konuyu seçin, gerisini birlikte halledelim. Okul günlerinde en geç bir iş günü içinde dönüyoruz.</p></div>
  <form data-contact novalidate>
    <fieldset class="topics"><legend>Konu</legend>
      ${topics.map(([v, e, h, s], k) => `<label class="topic"><input type="radio" name="topic" value="${v}"${k === 0 ? ' checked' : ''}><span class="card"><span class="ico" aria-hidden="true">${e}</span><b>${h}</b><span class="s">${s}</span></span></label>`).join('')}
    </fieldset>
    <div class="card form">
      <div class="fields">
        <div class="field"><label for="f-name">Ad soyad</label><input id="f-name" name="name" required maxlength="120" autocomplete="name"></div>
        <div class="field"><label for="f-role">Göreviniz</label><select id="f-role" name="role" required><option value="">Seçin</option>${roles.map((r) => `<option>${r}</option>`).join('')}</select></div>
        <div class="field"><label for="f-school">Okul ya da kurum adı</label><input id="f-school" name="school" required maxlength="200" autocomplete="organization"></div>
        <div class="field"><label for="f-city">İl / ilçe</label><input id="f-city" name="city" required maxlength="120" placeholder="Ör. Ankara / Çankaya"></div>
        <div class="field"><label for="f-email">E-posta</label><input id="f-email" name="email" type="email" required maxlength="200" autocomplete="email" inputmode="email"></div>
        <div class="field"><label for="f-phone">Telefon <span class="opt">(isteğe bağlı)</span></label><input id="f-phone" name="phone" type="tel" maxlength="30" autocomplete="tel" inputmode="tel" placeholder="${PHONE_TEMPLATE}"></div>
        <fieldset class="times wide"><legend>Size uygun zaman <span class="opt">(isteğe bağlı)</span></legend>${times.map((t) => `<label><input type="radio" name="time" value="${t}"><span>${t}</span></label>`).join('')}</fieldset>
        <div class="field wide"><label for="f-message">Mesajınız</label><textarea id="f-message" name="message" required maxlength="3000" placeholder="Okulunuzda kaç pano olacak, neye ihtiyacınız var?"></textarea></div>
      </div>
      <label class="hp" aria-hidden="true">Web sitesi <input name="website" tabindex="-1" autocomplete="off"></label>
      <label class="consent"><input type="checkbox" name="consent" required><span><a href="/kvkk" target="_blank" rel="noopener">Aydınlatma metnini</a> okudum. Bilgilerimin yalnızca bu talebe yanıt vermek için işlenmesini kabul ediyorum.</span></label>
      <div class="form-msg" role="status" tabindex="-1" hidden></div>
      <button class="btn btn-brand" type="submit" style="margin-top:18px">Gönder</button>
    </div>
  </form>
  <p class="small contact-alt">Zaten müşteri misiniz? Destek talebinizi paneldeki “Platforma yaz” bölümünden açın; okulunuz kendiliğinden tanınır.</p>
  <p class="small contact-alt">${alt.join(' · ')}</p>
</div>`;
  return layout(i, { path: '/iletisim', nav: 'contact', title: 'İletişim · Okul Yayın', description: 'Okul Yayın için tanıtım isteyin, fiyat teklifi alın ya da sorunuzu sorun.', body });
}

/* ---------------- Yasal sayfalar ---------------- */

const DRAFT = '<div class="draft">Bu metin taslaktır. Yayına almadan önce satıcı bilgileri doldurulmalı ve bir hukukçuya kontrol ettirilmelidir.</div>';

/** Veri sorumlusu (hizmeti sunan kişi). Satış başlayınca adres ve vergi bilgileri eklenir. */
function controller(i: SiteInfo): string {
  return `<ul>
<li>Ad soyad: ${val(i.sellerName, 'Ad Soyad')}</li>
<li>E-posta: ${val(i.email, 'E-posta')}</li>
</ul>`;
}

/**
 * Alt işleyenler (hizmet sağlayıcılar). Okul Yayın'ın kendi kurulumuna göredir; ürünü kendi sunucusuna kuran
 * müşteri bu listeyi kendi sağlayıcılarına göre değiştirir.
 */
function processors(i: SiteInfo): string {
  const rows: [string, string, string][] = [
    ['Render Services, Inc. (ABD)', 'Uygulama sunucusu', `Sunucu ${esc(i.dataRegion)} konumunda çalışır`],
    ['Supabase, Inc. (ABD)', 'Veritabanı ve dosya saklama', `Veriler ${esc(i.dataRegion)} konumunda saklanır`],
    ['Sendinblue SAS · Brevo (Fransa)', 'E-posta gönderimi', 'Alıcının e-posta adresi ve e-postanın içeriği'],
    ['650 Industries, Inc. · Expo (ABD)', 'Telefon bildirimlerinin iletilmesi', 'Cihazın bildirim anahtarı, bildirimin başlığı ve kısa metni'],
    ['Google LLC · Firebase Cloud Messaging (ABD)', 'Android telefonlara bildirim', 'Cihazın bildirim anahtarı, bildirimin başlığı ve kısa metni'],
  ];
  if (i.backupProvider) rows.push([esc(i.backupProvider), 'Veritabanı yedeği', 'Bütün kayıtların şifreli kopyası; sağlayıcı içeriği okuyamaz, 31 gün saklanır']);
  return `<table class="legal-table"><thead><tr><th>Sağlayıcı</th><th>İş</th><th>Veri ve konum</th></tr></thead><tbody>${rows
    .map(([a, b, c]) => `<tr><td>${a}</td><td>${b}</td><td>${c}</td></tr>`)
    .join('')}</tbody></table>
<p>Bildirim metinlerinde kişi adı yer almaz (ör. “Yeni izin bildirimi onay bekliyor”). Ayrıntı uygulamanın içinde görünür.</p>`;
}

function legal(i: SiteInfo, path: string, title: string, description: string, content: string): string {
  return layout(i, { path, nav: 'legal', title: `${title} · Okul Yayın`, description, body: `<article class="wrap legal"><h1>${title}</h1>${DRAFT}${content}</article>` });
}

export const legalPages: Record<string, (i: SiteInfo) => string> = {
  '/hesap-sil': (i) =>
    layout(i, {
      path: '/hesap-sil',
      nav: 'legal',
      title: 'Hesabı silme · Okul Yayın',
      description: 'Okul Yayın hesabınızı nasıl silersiniz; neler silinir, neler okulda kalır.',
      body: `<article class="wrap legal"><h1>Hesabı silme</h1>
<p>Okul Yayın mobil uygulamasındaki ya da yönetim panelindeki hesabınızı istediğiniz zaman kendiniz silebilirsiniz. Silme için şifreniz istenir; işlem geri alınamaz.</p>
<h2>Uygulamadan</h2>
<ol><li>Okul Yayın uygulamasında <b>Menü</b>’nün üstündeki profil kartına dokunarak <b>Hesabım</b> sayfasını açın.</li><li>Güvenlik bölümündeki <b>Hesabı sil</b> satırına dokunun.</li><li>Şifrenizi yazın, <b>Hesabı sil</b> düğmesine dokunun ve onay düğmesini basılı tutun.</li></ol>
<h2>Web panelinden</h2>
<ol><li><a href="/admin/hesap?sekme=guvenlik">Yönetim panelinde Hesabım › Güvenlik</a> sayfasını açın.</li><li><b>Hesabı sil</b> kartında şifrenizi yazın ve düğmeyi basılı tutun.</li></ol>
<p>Okul müdürü hesabını silmeden önce müdürlüğü başka bir kişiye devreder (Kişiler ve Yetkiler sayfası).</p>
<h2>Neler silinir</h2>
<ul><li>Giriş hesabınız: ad soyad, e-posta ve şifre</li><li>Açık oturumlarınız, hatırlanan cihazlarınız ve iki adımlı doğrulama bilgileriniz</li><li>Bildirimleriniz ve telefonunuzun bildirim anahtarı</li><li>Duyuru taslaklarınız ve kişisel ayarlarınız</li></ul>
<h2>Neler okulda kalır</h2>
<p>Okulun öğretmen kaydı, ders programı, nöbet çizelgesi ve yayımlanmış duyurular okula aittir; hesabınız silinince bu kayıtlar okulda kalır. Okulun işlem geçmişinde hesabın silindiği not edilir. Bu kayıtların silinmesi için okulunuzun yönetimine başvurun.</p>
<p>Silinen veriler sistemden hemen kalkar; veritabanı yedeklerinde, yedeğin saklama süresi dolana kadar kalabilir.</p>
<h2>Uygulamaya giremiyorsanız</h2>
<p>Şifrenizi unuttuysanız okulunuzun yönetimi şifrenizi yenileyebilir. Hesabınıza hiç ulaşamıyorsanız okulunuzun yönetimine ya da ${val(i.email, 'iletişim e-postası')} adresine yazın. Haklarınız: <a href="/kvkk">KVKK Aydınlatma Metni</a>.</p>
</article>`,
    }),
  '/kvkk': (i) =>
    legal(
      i,
      '/kvkk',
      'KVKK Aydınlatma Metni',
      'Okul Yayın tanıtım sitesi, iletişim formu ve okul kaydı süreçlerinde işlenen kişisel veriler hakkında aydınlatma metni.',
      `<p>Bu metin, 6698 sayılı Kişisel Verilerin Korunması Kanunu (KVKK) kapsamında Okul Yayın hizmetini sunan kişi olarak tarafımızca işlenen kişisel veriler hakkında sizi bilgilendirmek için hazırlanmıştır.</p>
<h2>Veri sorumlusu</h2>${controller(i)}
<h2>Kapsam</h2>
<p>Bu metin; tanıtım sitesini ziyaret edenlerin, iletişim formunu dolduranların ve okul adına kayıt olan yöneticilerin verilerini kapsar.</p>
<p>Okulların sisteme girdiği öğretmen, öğrenci ve personel verilerinde veri sorumlusu ilgili okuldur (bağlı olduğu kurum adına okul müdürlüğü). Okul Yayın bu verileri okul adına ve okulun talimatıyla işleyen “veri işleyen” konumundadır; bu ilişki <a href="${DPA_PATH}">Veri İşleme Sözleşmesi</a> ile kurulur. Bu veriler için okulun kendi aydınlatma metni geçerlidir (panelde Genel Ayarlar › Okul bölümünde şablonu bulunur).</p>
<h2>İşlenen veriler</h2>
<ul>
<li>İletişim formu: ad soyad, görev, okul ya da kurum adı, il ve ilçe, e-posta, isteğe bağlı telefon, uygun zaman ve mesaj</li>
<li>Okul kaydı: okul bilgileri, yetkili kişinin adı, e-posta adresi ve telefon numarası, onaylanan sözleşmelerin sürümü ve saati</li>
<li>Güvenlik kayıtları: giriş denemeleri ve IP adresi (kötüye kullanımı önlemek için)</li>
<li>Deneme süresi kaydı: kurum kodu, yetkili telefon numarası ve pano TV’sinin cihaz kimliği. Bunların kendisi değil, geri çevrilemeyen özetleri saklanır; özetten numara ya da kimlik elde edilemez.</li>
</ul>
<h2>Amaçlar ve hukuki sebepler</h2>
<ul>
<li>Talebinize yanıt vermek ve tanıtım sunmak: sözleşmenin kurulmasıyla doğrudan ilgili olması (KVKK m. 5/2-c)</li>
<li>Okul hesabının açılması ve deneme süresinin yürütülmesi: sözleşmenin ifası (m. 5/2-c)</li>
<li>Bilgi güvenliği: meşru menfaat (m. 5/2-f)</li>
<li>Ücretsiz deneme süresinin kötüye kullanımını önlemek (aynı okulun, kişinin ya da TV’nin tekrar tekrar deneme açmasının fark edilmesi): meşru menfaat (m. 5/2-f). Bu durumda kayıt engellenmez, onaya alınır.</li>
<li>Yenilik e-postaları: yalnızca açık rızanız varsa (m. 5/1); rızanızı her e-postadaki bağlantıyla geri alabilirsiniz</li>
</ul>
<h2>Saklama süreleri</h2>
<ul>
<li>İletişim talepleri: yanıtlananlar 1 yıl, yanıtlanmayanlar 2 yıl sonra kendiliğinden silinir</li>
<li>Doğrulanmamış kayıt başvuruları: 48 saatlik süre dolunca geçersiz olur, 30 gün sonra silinir</li>
<li>Giriş kayıtları (tarih, cihaz türü ve sonuç; IP adresi yazılmaz): 180 gün sonra kendiliğinden silinir</li>
<li>Okul hesapları ve okulun girdiği veriler: üyelik bittikten sonra okula haber verilir; süresi dolan ücretli pakette 31 Ekim'de, diğer durumlarda 30 gün sonra kendiliğinden silinir</li>
<li>Deneme süresi kaydı (özetler): okul hesabı silinse de 2 yıl saklanır, sonra kendiliğinden silinir</li>
</ul>
<h2>Aktarım ve hizmet sağlayıcılar</h2>
<p>Veriler aşağıdaki hizmet sağlayıcılar aracılığıyla işlenir. Sağlayıcıların bir kısmı yurt dışında yerleşiktir ve veriler Türkiye dışındaki sunucularda saklanır; bu aktarım KVKK m. 9’a uygun olarak, Kurul’un ilan ettiği standart sözleşmeler imzalanıp Kurul’a bildirilerek yapılır. Veriler reklam amacıyla üçüncü kişilerle paylaşılmaz ve satılmaz.</p>
${processors(i)}
<h2>Haklarınız</h2>
<p>KVKK m. 11 uyarınca verilerinizin işlenip işlenmediğini öğrenme, bilgi isteme, düzeltilmesini ya da silinmesini isteme, itiraz etme ve zararın giderilmesini isteme haklarına sahipsiniz. Başvurularınızı ${val(i.email, 'iletişim e-postası')} adresine iletebilirsiniz; en geç 30 gün içinde yanıtlanır.</p>`,
    ),
  '/gizlilik': (i) =>
    legal(
      i,
      '/gizlilik',
      'Gizlilik Politikası',
      'Okul Yayın web sitesi, yönetim paneli, mobil uygulama, pano ve akıllı tahta programında hangi verilerin nerede ve ne kadar süre tutulduğu.',
      `<p>Bu sayfa Okul Yayın’ın web sitesi, yönetim paneli, mobil uygulaması (Android ve web sürümü), koridor panosu ve akıllı tahta programı için geçerlidir. Okulun sisteme girdiği veriler okulun sorumluluğundadır; Okul Yayın bu verileri okul adına işler (<a href="${DPA_PATH}">Veri İşleme Sözleşmesi</a>).</p>
<h2>Kimin verisini kim görür</h2>
<ul>
<li>Okulun verisini yalnızca o okulun yetkili kullanıcıları görür; her kullanıcı görevine göre verilen yetkiler kadarını görür.</li>
<li>Okul Yayın ekibi, okul müdürü süreli destek erişimi vermedikçe okulun verilerini göremez. Destek erişimiyle yapılan işlemler okulun etkinlik geçmişine düşer.</li>
<li>Koridor panosunda okulun seçimine göre nöbetçi ve izinli öğretmenlerin adı ile doğum günü olan öğrencinin kısaltılmış adı görünebilir; bu kartları okul kapatabilir. Panoda ve akıllı tahtanın kilit ekranında devamsızlık, telefon, not ve gözlem kaydı gösterilmez.</li>
</ul>
<h2>Mobil uygulama</h2>
<ul>
<li>Hesap bilgileri: ad soyad, e-posta, okuldaki rol ve yetkiler.</li>
<li>Bildirim anahtarı: telefona bildirim göndermek için; hesaptan çıkış yapınca silinir.</li>
<li>Kamera: yalnızca karekod okutma ve fotoğraf çekme anında, sizin başlatmanızla kullanılır; görüntü kaydedilmez, yalnızca çektiğiniz fotoğraf yüklenir.</li>
<li>Alarmlar ve bazı ayarlar yalnızca telefonda saklanır, sunucuya gönderilmez.</li>
<li>Uygulamada reklam, reklam kimliği ve üçüncü taraf ölçüm aracı yoktur. Konum bilgisi alınmaz.</li>
</ul>
<h2>Akıllı tahta programı</h2>
<p>Tahta programı tahtanın kim tarafından, ne zaman ve hangi yolla (karekod, kod, uzaktan) açıldığını, kilitlendiğini ve arıza denetimlerinin sonucunu okulun kaydına yazar. Bu kayıtları yalnızca okul yönetimi görür; 30 gün sonra kendiliğinden silinir.</p>
<h2>Pano</h2>
<p>Pano TV’si okulun yayınladığı içeriği gösterir. TV’nin cihaz kimliğinin yalnızca geri çevrilemeyen özeti, deneme süresinin kötüye kullanımını önlemek için saklanır.</p>
<h2>Çocukların verisi</h2>
<p>Öğrenci verilerini yalnızca okul girer; öğrenciler uygulamayı kullanmaz. Gözlem ve rehberlik kayıtları yalnızca yetkili öğretmen ve idareye görünür, okulun ayarladığı süre sonunda silinir. Rehberlik notlarına sağlık bilgisi gibi özel nitelikli veri yazılmaması önerilir; yazılırsa sorumluluk okuldadır.</p>
<h2>Çerezler ve tarayıcı deposu</h2>
<p>Web sitesi reklam ya da ziyaretçi takibi amacıyla çerez kullanmaz ve üçüncü taraf ölçüm aracı içermez. Yönetim paneli ve uygulamanın web sürümü oturumunuzu açık tutmak için tarayıcının yerel deposunu kullanır; bu bilgi yalnızca giriş için gereklidir.</p>
<h2>Sunucu kayıtları</h2>
<p>Güvenlik ve hata ayıklama için sunucu, isteklerin zamanını ve IP adresini kısa süre tutar. Bu kayıtlar kötüye kullanımı (ör. art arda hatalı giriş) önlemek dışında kullanılmaz.</p>
<h2>Verilerin saklandığı yer ve hizmet sağlayıcılar</h2>
${processors(i)}
<h2>Hesabın ve verilerin silinmesi</h2>
<p>Kullanıcı hesabınızı uygulamada ya da panelde <b>Hesabım</b> sayfasındaki <b>Hesabı sil</b> ile kendiniz silebilirsiniz; adımlar <a href="/hesap-sil">Hesabı silme</a> sayfasındadır. Okulun yönetimi de sizi okuldan çıkarabilir. Okul hesabı kapatılınca okulun verileri önce dışa aktarılabilir, sonra kalıcı olarak silinir. Silme ve diğer talepleriniz için: ${val(i.email, 'iletişim e-postası')}. Kişisel verilerle ilgili haklarınız <a href="/kvkk">KVKK Aydınlatma Metni</a>’ndedir.</p>`,
    ),
  '/kullanim-kosullari': (i) =>
    legal(
      i,
      '/kullanim-kosullari',
      'Kullanım Koşulları',
      'Okul Yayın hizmetinin kullanım koşulları.',
      `<h2>Hizmet</h2>
<p>Okul Yayın; okullar için dijital pano, yönetim paneli, mobil uygulama ve akıllı tahta programından oluşan, internet üzerinden sunulan bir yazılım hizmetidir. Hizmeti sunan:</p>${controller(i)}
<h2>Hesap ve yetkiler</h2>
<ul>
<li>Okul hesabını açan kişi, okul adına hareket etmeye yetkili olduğunu kabul eder ve <a href="${DPA_PATH}">Veri İşleme Sözleşmesi</a>ni okul adına onaylar.</li>
<li>Okul, sisteme girdiği verilerin doğruluğundan ve bu verilerin işlenmesi için gerekli hukuki dayanağın (ör. aydınlatma) varlığından sorumludur.</li>
<li>Şifrelerin gizliliği kullanıcıların sorumluluğundadır.</li>
</ul>
<h2>Deneme ve paketler</h2>
<ul>
<li>Yeni okullar ${i.trialDays} günlük ücretsiz deneme süresiyle başlar. Denemede okul yedeği dışındaki bütün özellikler açıktır.</li>
<li>Deneme bitince panel salt okunur olur, panolarda “abonelik sona erdi” ekranı çıkar. Abonelik başlatılmazsa veriler 30 gün sonra kalıcı olarak silinir.</li>
<li>Ücretli paket, eğitim yılının son ders gününden sonraki ilk pazartesi sona erer; son hafta okul yönetimine panelde ve uygulamada hatırlatılır. Paket yenilenmezse panel salt okunur olur, panolarda içerik gösterilmez, akıllı tahtalar kilitlenmez ve veriler 31 Ekim'de kalıcı olarak silinir.</li>
<li>Hizmet Temel ve Profesyonel paket olarak sunulur. Pakette olmayan bölümler kilitli görünür; paket değişince daha önce girilen kayıtlar silinmez, yalnızca erişim kapanır ve okulun belirlediği saklama süreleri işlemeye devam eder. Akıllı tahta kilidi pakette yoksa tahtalar kilitlenmez.</li>
<li>Şu an ücretli satış yapılmamaktadır. Satış başladığında koşullar ve fiyatlar bu sayfada ve sözleşmelerde ayrıca yayınlanır.</li>
</ul>
<h2>Kabul edilemez kullanım</h2>
<p>Hizmet; hukuka aykırı içerik yayınlamak, başkalarının haklarını ihlal etmek ya da sisteme zarar vermek için kullanılamaz. Bu durumda hesap askıya alınabilir.</p>
<h2>Hizmetin sürekliliği</h2>
<p>Hizmetin kesintisiz çalışması için makul çaba gösterilir. Bakım ve beklenmeyen arızalar sırasında pano son aldığı bilgiyle çalışmaya devam eder; akıllı tahta internetsizken tek kullanımlık kodla açılır.</p>
<h2>Sona erme ve verilerin iadesi</h2>
<p>Okul, hizmeti istediği zaman bırakabilir. Okul verileri panelden dışa aktarılabilir. Üyelik bitince (deneme ya da paket süresi dolunca, abonelik kapatılınca) okul müdürüne silme tarihi e-postayla bildirilir ve bütün veriler ücretli paketin süresi dolduysa 31 Ekim'de, diğer durumlarda 30 gün sonra kalıcı olarak silinir; silmeden en az 7 gün önce bir hatırlatma daha gönderilir. Üyelik bu sürede yeniden başlarsa veriler silinmez. Okul isterse silme daha erken de yapılır.</p>`,
    ),
  [DPA_PATH]: (i) =>
    legal(
      i,
      DPA_PATH,
      'Veri İşleme Sözleşmesi',
      'Okul (veri sorumlusu) ile Okul Yayın (veri işleyen) arasındaki veri işleme sözleşmesi.',
      `<p class="small">Sürüm ${DPA_VERSION} · ${DPA_DATE}</p>
<p>Bu sözleşme, Okul Yayın hizmetini kullanan okul ile hizmeti sunan arasında, okulun sisteme girdiği kişisel verilerin işlenmesine ilişkin hak ve yükümlülükleri 6698 sayılı KVKK m. 12/2 uyarınca belirler. Okul müdürü sözleşmeyi kayıtta ya da panelde okul adına onaylar; onayın sürümü, saati ve onaylayan kaydedilir.</p>
<h2>1. Taraflar</h2>
<ul>
<li><b>Veri sorumlusu:</b> Hizmeti kullanan okul (bağlı olduğu kurum adına okul müdürlüğü).</li>
<li><b>Veri işleyen:</b> Okul Yayın hizmetini sunan kişi.</li>
</ul>
${controller(i)}
<h2>2. Konu ve süre</h2>
<p>Veri işleyen, okulun verilerini yalnızca hizmeti sunmak için (pano, duyuru, ders programı, nöbet, izin, görevlendirme, öğrenci takibi, mesleki eğitim, akıllı tahta ve bildirimler) ve okulun talimatıyla işler. Sözleşme, okul hesabı açık kaldığı sürece geçerlidir.</p>
<h2>3. İşlenen veriler ve kişiler</h2>
<ul>
<li>Öğretmen ve personel: ad soyad, branş, görev, iletişim bilgileri, ders programı, nöbet, izin ve görevlendirme kayıtları, kullanıcı hesabı bilgileri.</li>
<li>Öğrenci: ad soyad, sınıf, numara; okul kullanıyorsa doğum günü, gözlem ve rehberlik kayıtları, ayın öğrencisi seçimleri, işletmelerde mesleki eğitim ve devam kayıtları.</li>
<li>Akıllı tahta ve pano: tahtayı kimin, ne zaman açtığı (30 gün saklanır); cihazların durum kayıtları.</li>
</ul>
<p>Okul, rehberlik ve gözlem notlarına sağlık bilgisi gibi özel nitelikli kişisel veri yazmamaya özen gösterir. Bu tür veri girilirse KVKK m. 6 kapsamındaki yükümlülükler okula aittir.</p>
<h2>4. Veri işleyenin yükümlülükleri</h2>
<ul>
<li>Verileri yalnızca okulun talimatıyla ve bu sözleşmedeki amaçlar için işler; başka amaçla kullanmaz, satmaz, reklam için paylaşmaz.</li>
<li>Okulun verilerine okul müdürü süreli destek erişimi vermedikçe erişmez. Destek erişimiyle yapılan işlemler okulun etkinlik geçmişine yazılır.</li>
<li>Gerekli teknik ve idari önlemleri alır: bağlantılar yalnızca HTTPS ile kurulur, şifreler özetlenerek saklanır, telefon numarası ve doğum yılı gibi alanlar şifreli tutulur, her kullanıcı yalnızca yetkisi kadarını görür, okullar birbirinin verisini göremez.</li>
<li>Verilerin yetkisiz kişilerce ele geçirildiğini öğrenirse okula gecikmeden ve en geç 48 saat içinde bildirir; okulun Kurul’a ve ilgili kişilere bildirim yapabilmesi için gereken bilgiyi verir.</li>
<li>İlgili kişilerin KVKK m. 11 başvurularında okula yardımcı olur; kendisine doğrudan gelen başvuruyu okula iletir.</li>
</ul>
<h2>5. Alt işleyenler ve yurt dışına aktarım</h2>
<p>Okul, aşağıdaki hizmet sağlayıcıların kullanılmasına onay verir. Veri işleyen bu listeyi değiştirirse sözleşmenin yeni sürümünü yayınlar ve okuldan yeniden onay ister. Yurt dışındaki sağlayıcılara aktarım KVKK m. 9’a uygun olarak standart sözleşmelerle yapılır.</p>
${processors(i)}
<h2>6. Saklama, iade ve silme</h2>
<ul>
<li>Okul, öğrenci takibi kayıtlarının saklama süresini panelde belirler; süre dolan kayıtlar kendiliğinden silinir.</li>
<li>Paket değişince veriler silinmez; yalnızca pakette olmayan bölümlere erişim kapanır.</li>
<li>Okul dilediği zaman verilerini panelden dışa aktarabilir. Üyelik bitince (deneme ya da paket süresi dolunca, abonelik kapatılınca) silme tarihi okul müdürüne e-postayla bildirilir ve bütün veriler ücretli paketin süresi dolduysa 31 Ekim'de, diğer durumlarda 30 gün sonra kalıcı olarak silinir; üyelik bu sürede yeniden başlarsa silinmez. Okul isterse silme daha erken yapılır; yedeklerdeki kopyalar yedekleme döngüsü içinde silinir.</li>
</ul>
<h2>7. Okulun yükümlülükleri</h2>
<ul>
<li>Verileri hukuka uygun olarak toplar; öğretmen, personel ve velileri aydınlatır (panelde şablonu bulunan aydınlatma metniyle).</li>
<li>Kullanıcılara yetkiyi görevine göre verir ve ayrılan kullanıcıların hesabını kapatır.</li>
</ul>
<h2>8. Değişiklik</h2>
<p>Sözleşme değişince sürümü artar. Onayı eski sürümde kalan okulun müdürüne panelde ve telefonda onay şeridi çıkar.</p>`,
    ),
};
