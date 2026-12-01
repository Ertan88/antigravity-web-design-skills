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


def qr_text(server, secret, board_id, now=None, valid_sec=30):
    """Karekoddaki metin: <sunucu>/tahta#<tahta>.<nonce>.<bitiş>.<imza>"""
    now = time.time() if now is None else now
    nonce = b64url_encode(os.urandom(9))
    exp = int(now) + valid_sec
    return "{}/tahta#{}.{}.{}.{}".format(server.rstrip("/"), board_id, nonce, exp, sign_qr(secret, board_id, nonce, exp)), exp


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
