"""Karekod imzası ve internetsiz kod (sunucudaki apps/api/src/lib/boards.ts ile aynı hesap)."""

import base64
import hashlib
import hmac
import os
import struct
import time

STEP = 30
DIGITS = 6


def b64url_decode(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def b64url_encode(b):
    return base64.urlsafe_b64encode(b).decode("ascii").rstrip("=")


def sign_qr(secret, board_id, nonce, exp):
    """HMAC-SHA256(sır, "<tahta>.<nonce>.<bitiş>") ilk 16 bayt, base64url"""
    msg = "{}.{}.{}".format(board_id, nonce, exp).encode("utf-8")
    return b64url_encode(hmac.new(b64url_decode(secret), msg, hashlib.sha256).digest()[:16])


# Karekod adımın bitişinden sonra da bu kadar geçerli kalır (okutma ve ağ gecikmesi; sunucu en çok 90 sn kabul eder)
SCAN_GRACE = 10


def scan_step(now=None):
    """Kilit ekranındaki karekod ve sayının ortak 30 sn'lik adımı (saat başına hizalı, sunucudaki adımla aynı)"""
    now = time.time() if now is None else now
    return int(now // STEP)


def scan_step_end(step):
    return (step + 1) * STEP


# Karekodlar site adresi değildir: telefonun kendi kamerası hiçbir sayfa açmaz, yalnızca uygulamadaki okuyucu tanır.
# Uygulama "/tahta#" ve "/tahta-bagla#" parçasını arar, sunucu "#" sonrasını okur (eski uygulama sürümleri de okur).
QR_PREFIX = "OKULYAYIN "


def pair_qr(code):
    """Tahtayı okula bağlama karekodunun metni"""
    return "{}/tahta-bagla#{}".format(QR_PREFIX, code)


def scan_pair(secret, board_id, step):
    """Aynı adımın karekodu ve sayısı: (karekod metni, bitiş, adım, sayı). İkisi birlikte üretilir, birlikte değişir."""
    exp = scan_step_end(step) + SCAN_GRACE
    nonce = b64url_encode(os.urandom(9))
    text = "{}/tahta#{}.{}.{}.{}".format(QR_PREFIX, board_id, nonce, exp, sign_qr(secret, board_id, nonce, exp))
    return text, exp, step, totp_at(offline_key(secret, "scan"), step)


def offline_key(secret, kind):
    """Ders kodu ve idare kodu ayrı anahtardan: HMAC-SHA256(sır, "okulyayin-tahta:<tür>") ilk 20 bayt"""
    return hmac.new(b64url_decode(secret), "okulyayin-tahta:{}".format(kind).encode("utf-8"), hashlib.sha256).digest()[:20]


def totp_at(key, step):
    """RFC 6238: HMAC-SHA1, 6 hane"""
    digest = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(value % (10 ** DIGITS)).zfill(DIGITS)


def offline_code(secret, kind, now=None):
    now = time.time() if now is None else now
    return totp_at(offline_key(secret, kind), int(now // STEP))


def verify_offline(secret, code, now=None):
    """Kod hangi türün ("lesson" | "admin" | "remove"), yoksa None. Bir önceki ve sonraki adım da kabul edilir."""
    now = time.time() if now is None else now
    code = "".join(ch for ch in str(code) if ch.isdigit())
    if len(code) != DIGITS:
        return None
    step = int(now // STEP)
    for kind in ("remove", "admin", "lesson"):
        key = offline_key(secret, kind)
        for d in (-1, 0, 1):
            if hmac.compare_digest(totp_at(key, step + d), code):
                return kind
    return None
