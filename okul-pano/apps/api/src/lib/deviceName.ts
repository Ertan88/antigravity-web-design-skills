/** Tarayıcı bilgisinden kısa cihaz adı (konum ve IP tutulmaz) */
export function deviceName(ua: string | null): string {
  if (!ua) return 'Bilinmeyen cihaz';
  if (/okhttp|OkulYayin|Expo/i.test(ua)) return 'Okul Yayın · Android';
  if (/CFNetwork|Darwin/i.test(ua)) return 'Okul Yayın · iPhone';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Tarayıcı';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}
