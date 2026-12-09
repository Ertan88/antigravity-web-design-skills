"""Bağlanmamış tahtada "Masaüstüne dön": tahtanın yönetici yetkili hesaplarından birinin şifresi sorulur.

Yalnızca tahta okula bağlı değilken çalışır (ilk kurulumda takılan tahtaya GRUB'a girmeden ulaşmak için). Şifre
saklanmaz; /etc/shadow'daki özetle sistemin kendi crypt işleviyle karşılaştırılır. Doğruysa kilit ekranı bir sonraki
açılışa kadar kapanır (işaret /run altında durur, yeniden açılışta silinir).
"""

import ctypes
import ctypes.util
import hmac
import os

ADMIN_GROUPS = ("sudo", "admin", "wheel")
MAX_TRIES = 5
WAIT_SEC = 300

_libcrypt = None


def _crypt(word, salt):
    global _libcrypt
    if _libcrypt is None:
        name = ctypes.util.find_library("crypt") or "libcrypt.so.1"
        _libcrypt = ctypes.CDLL(name)
        _libcrypt.crypt.restype = ctypes.c_char_p
        _libcrypt.crypt.argtypes = [ctypes.c_char_p, ctypes.c_char_p]
    out = _libcrypt.crypt(word.encode("utf-8"), salt.encode("utf-8"))
    return out.decode("utf-8") if out else None


def admin_users(group_path="/etc/group"):
    """Yönetici gruplarının üyeleri (Pardus ETAP'ta etapadmin "sudo" grubundadır)"""
    users = []
    try:
        with open(group_path, encoding="utf-8") as f:
            for line in f:
                parts = line.rstrip("\n").split(":")
                if len(parts) >= 4 and parts[0] in ADMIN_GROUPS:
                    users += [u for u in parts[3].split(",") if u and u not in users]
    except OSError:
        pass
    return users


def check_password(password, shadow_path="/etc/shadow", group_path="/etc/group"):
    """Şifre, yönetici hesaplarından birinin şifresi mi? Kilitli ya da şifresiz hesaplar kabul edilmez."""
    if not password or len(password) > 200:
        return False
    users = set(admin_users(group_path))
    if not users:
        return False
    try:
        with open(shadow_path, encoding="utf-8") as f:
            rows = [line.rstrip("\n").split(":") for line in f]
    except OSError:
        return False
    ok = False
    for row in rows:
        if len(row) < 2 or row[0] not in users:
            continue
        h = row[1]
        if not h.startswith("$"):
            continue  # "!", "*" ya da boş: kilitli hesap
        try:
            got = _crypt(password, h)
        except OSError:
            return False
        if got and hmac.compare_digest(got, h):
            ok = True
    return ok


class Gate:
    """Yanlış denemeleri sayar: 5 yanlıştan sonra 5 dakika bekletir (saat yanlış olabilir: monotonik zaman)"""

    def __init__(self, flag_path):
        self.flag_path = flag_path
        self.fails = []

    def active(self):
        return os.path.exists(self.flag_path)

    def clear(self):
        try:
            os.unlink(self.flag_path)
        except OSError:
            pass

    def wait_left(self, mono):
        self.fails = [t for t in self.fails if mono - t < WAIT_SEC]
        if len(self.fails) >= MAX_TRIES:
            return int(WAIT_SEC - (mono - self.fails[0])) + 1
        return 0

    def attempt(self, password, mono, check=check_password):
        left = self.wait_left(mono)
        if left:
            return {"ok": False, "wait": left}
        if check(password):
            self.fails = []
            os.makedirs(os.path.dirname(self.flag_path), exist_ok=True)
            with open(self.flag_path, "w") as f:
                f.write("1")
            return {"ok": True}
        self.fails.append(mono)
        left = self.wait_left(mono)
        if left:
            return {"ok": False, "wait": left}
        return {"ok": False, "message": "Şifre yanlış. {} deneme hakkı kaldı.".format(MAX_TRIES - len(self.fails))}
