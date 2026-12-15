/**
 * Veri İşleme Sözleşmesi (okul ile Okul Yayın arasında): okul veri sorumlusu, Okul Yayın veri işleyendir.
 * Metin değişince sürüm artırılır; onayı eski sürümde kalan okulların müdürüne panelde ve telefonda onay şeridi çıkar.
 * Metnin kendisi sunucuda `/veri-isleme-sozlesmesi` sayfasındadır.
 */
export const DPA_VERSION = 1;
export const DPA_DATE = '15 Aralık 2026';
export const DPA_PATH = '/veri-isleme-sozlesmesi';

/** Okulun onayı güncel mi? */
export const dpaAccepted = (s: { dpaVersion?: number | null }) => (s.dpaVersion ?? 0) >= DPA_VERSION;
