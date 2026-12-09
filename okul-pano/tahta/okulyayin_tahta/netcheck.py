"""Sunucuya ulaşılamadığında nedenini bulmak ve tahtanın saati yanlışsa düzeltmek.

İlk kurulumda en sık takılınan nokta: tahtanın saati sıfırlanmış (yıllar geride) ve okul ağı saat eşitlemeyi (NTP)
engelliyor. Saat yanlışken güvenli bağlantı (https) kurulamaz, tarayıcı açılsa bile program bağlanamaz. Bu durumda
doğru saat, sunucunun şifresiz (http) yanıtının Date başlığından alınır."""

import email.utils
import socket
import ssl
import subprocess
import urllib.error
import urllib.parse
import urllib.request

# Bu kadar kaymadıysa saate dokunulmaz
CLOCK_FIX_MIN_SEC = 300

REASONS = {
    "clock": "Tahtanın saati yanlış. Saat düzeltilip yeniden deneniyor…",
    "cert": "Güvenli bağlantı kurulamadı (sertifika). Okul ağı bağlantıyı değiştiriyor olabilir.",
    "dns": "Sunucu adı bulunamadı. İnternet bağlantısını ve DNS ayarını denetleyin.",
    "timeout": "Sunucu yanıt vermedi. Yeniden deneniyor…",
    "blocked": "Okul ağı sunucuya bağlanmayı engelliyor olabilir. Ağ yöneticisine bildirin.",
    "server": "Sunucu şu an yanıt veremiyor. Yeniden deneniyor…",
    "offline": "İnternet bağlantısı yok. Kabloyu ya da kablosuz ağı denetleyin.",
}


def classify(e):
    """Bağlantı hatasının türü (REASONS anahtarı)"""
    if isinstance(e, urllib.error.HTTPError):
        return "blocked" if e.code in (403, 407, 451) else "server"
    reason = e.reason if isinstance(e, urllib.error.URLError) else e
    if isinstance(reason, ssl.SSLCertVerificationError) or isinstance(reason, ssl.SSLError):
        msg = str(reason).lower()
        if "not yet valid" in msg or "expired" in msg:
            return "clock"
        return "cert"
    if isinstance(reason, socket.gaierror):
        return "dns"
    if isinstance(reason, (socket.timeout, TimeoutError)):
        return "timeout"
    if isinstance(reason, (ConnectionRefusedError, ConnectionResetError)):
        return "blocked"
    if isinstance(reason, OSError) and getattr(reason, "errno", None) in (101, 113):  # ağa ulaşılamıyor
        return "offline"
    if "timed out" in str(reason).lower():
        return "timeout"
    return "server"


def parse_http_date(value):
    """Date başlığı → unix zamanı (okunamazsa None)"""
    try:
        d = email.utils.parsedate_to_datetime(value)
    except (TypeError, ValueError, IndexError):
        return None
    return d.timestamp() if d else None


def server_time(server, timeout=10):
    """Sunucunun saati, şifresiz (http) istekle: yönlendirme yanıtında da Date başlığı vardır"""
    host = urllib.parse.urlsplit(server).netloc
    if not host:
        return None

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k):
            return None

    opener = urllib.request.build_opener(NoRedirect)
    try:
        r = opener.open(urllib.request.Request("http://{}/api/health".format(host), method="HEAD"), timeout=timeout)
        date = r.headers.get("Date")
    except urllib.error.HTTPError as e:
        date = e.headers.get("Date") if e.headers else None
    except Exception:
        return None
    return parse_http_date(date) if date else None


def needs_fix(server_ts, local_ts):
    return server_ts is not None and abs(server_ts - local_ts) >= CLOCK_FIX_MIN_SEC


def set_clock(ts):
    """Sistem saatini ayarlar (hizmet root çalışır); donanım saatine de yazar ki yeniden açılışta kaybolmasın"""
    try:
        subprocess.run(["date", "-u", "-s", "@{}".format(int(ts))], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10, check=True)
    except Exception:
        return False
    try:
        subprocess.run(["hwclock", "--systohc", "--utc"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
    except Exception:
        pass
    return True
