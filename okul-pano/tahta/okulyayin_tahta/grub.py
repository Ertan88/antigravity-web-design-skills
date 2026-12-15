"""Açılış menüsü (GRUB) şifresi.

Şifre yalnızca menüyü düzenlemeyi (e), komut satırını (c) ve "Gelişmiş seçenekler"deki kurtarma kipini korur; tahta her
açılışta şifre sormadan Pardus'u açar. Bunun için Pardus'un açılış satırları "--unrestricted" alır. GRUB paketi
güncellenince bu ayar silinebilir; apt her işten sonra "okulyayin-tahta-grub-sifre --onar" ile yeniden uygular (yoksa
tahta her açılışta şifre isterdi).

Şifre iki yoldan konur:
- Okul panelden (Akıllı tahtalar › Ayarlar › Kurulum) ya da telefondaki kurulum sihirbazından belirler. Sunucu yalnızca
  GRUB özetini (pbkdf2) tutar ve planla gönderir; hizmet burada kurar (sync). Kurulan özet STATE dosyasına yazılır:
  okul şifreyi kaldırınca yalnızca kendi kurduğu şifre kaldırılır.
- Tahtada elle: "sudo okulyayin-tahta-grub-sifre". Elle konan şifreye sunucu dokunmaz (STATE dosyası yoktur).
"""

import hashlib
import json
import os
import re
import shutil
import subprocess

USER = "okul"
PASS_SCRIPT = "/etc/grub.d/01_okulyayin_sifre"
LINUX_SCRIPT = "/etc/grub.d/10_linux"
BACKUP = "/var/lib/okulyayin-tahta/10_linux.yedek"
STATE = "/var/lib/okulyayin-tahta/grub.json"
APT_HOOK = "/etc/apt/apt.conf.d/99okulyayin-grub"
GRUB_CFG = "/boot/grub/grub.cfg"
HOOK_TEXT = 'DPkg::Post-Invoke { "if [ -x /usr/bin/okulyayin-tahta-grub-sifre ]; then /usr/bin/okulyayin-tahta-grub-sifre --onar; fi || true"; };\n'
CLASS_RE = re.compile(r'^(CLASS="[^"\n]*)"', re.M)
HASH_RE = re.compile(r"^grub\.pbkdf2\.sha512\.\d{4,7}\.[0-9A-F]{16,256}\.[0-9A-F]{16,256}$")


class Paths:
    """Dosya yolları (testte geçici klasöre yönlendirilir)"""

    def __init__(self, root=""):
        j = lambda p: root + p if root else p  # noqa: E731
        self.pass_script = j(PASS_SCRIPT)
        self.linux_script = j(LINUX_SCRIPT)
        self.backup = j(BACKUP)
        self.state = j(STATE)
        self.apt_hook = j(APT_HOOK)
        self.grub_cfg = j(GRUB_CFG)


DEFAULT = Paths()


def pbkdf2(password):
    """grub-mkpasswd-pbkdf2 ile aynı biçim: grub.pbkdf2.sha512.10000.<tuz>.<özet> (büyük harf onaltılık)"""
    salt = os.urandom(64)
    digest = hashlib.pbkdf2_hmac("sha512", password.encode("utf-8"), salt, 10000, 64)
    return "grub.pbkdf2.sha512.10000.{}.{}".format(salt.hex().upper(), digest.hex().upper())


def valid_hash(h):
    return isinstance(h, str) and bool(HASH_RE.match(h))


def available(p=DEFAULT):
    return bool(shutil.which("update-grub")) and os.path.exists(p.linux_script)


def patch_linux(p=DEFAULT):
    """Pardus'un açılış satırlarına --unrestricted eklenir (şifresiz açılır). Değiştiyse True."""
    with open(p.linux_script, encoding="utf-8") as f:
        text = f.read()
    m = CLASS_RE.search(text)
    if not m:
        raise RuntimeError("{} beklenen biçimde değil; şifre konmadı.".format(p.linux_script))
    if "--unrestricted" in m.group(1):
        return False
    if not os.path.exists(p.backup):
        os.makedirs(os.path.dirname(p.backup), exist_ok=True)
        shutil.copy2(p.linux_script, p.backup)
    text = text[: m.end(1)] + ' --unrestricted"' + text[m.end() :]
    with open(p.linux_script, "w", encoding="utf-8") as f:
        f.write(text)
    return True


def update_grub():
    subprocess.run(["update-grub"], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=300)


def boots_without_password(p=DEFAULT):
    """Oluşan menüde ilk açılış satırı şifresiz mi (yoksa tahta her açılışta şifre sorar)"""
    try:
        with open(p.grub_cfg, encoding="utf-8", errors="replace") as f:
            text = f.read()
    except OSError:
        return False
    first = next((ln for ln in text.splitlines() if ln.lstrip().startswith("menuentry ")), "")
    return "password_pbkdf2" in text and "--unrestricted" in first


def _write_pass(hash_, p):
    with open(p.pass_script, "w", encoding="utf-8") as f:
        f.write("#!/bin/sh\n# okulyayin-tahta-grub-sifre: açılış menüsü şifresi\ncat <<'EOF'\nset superusers=\"{}\"\npassword_pbkdf2 {} {}\nEOF\n".format(USER, USER, hash_))
    os.chmod(p.pass_script, 0o700)
    with open(p.apt_hook, "w", encoding="utf-8") as f:
        f.write(HOOK_TEXT)


def remove(p=DEFAULT, run=update_grub):
    for f in (p.pass_script, p.apt_hook, p.state):
        if os.path.exists(f):
            os.remove(f)
    if os.path.exists(p.backup):
        shutil.copy2(p.backup, p.linux_script)
        os.remove(p.backup)
    run()


def apply(hash_, p=DEFAULT, run=update_grub, managed=True):
    """Şifreyi kurar. Tahta şifresiz açılmıyorsa hiçbir şey bırakmaz (açılışta takılı kalmasın) ve hata verir."""
    if not valid_hash(hash_):
        raise ValueError("Geçersiz şifre özeti.")
    try:
        patch_linux(p)
        _write_pass(hash_, p)
        run()
    except Exception:
        remove(p, run)
        raise
    if not boots_without_password(p):
        remove(p, run)
        raise RuntimeError("Açılış satırı beklendiği gibi oluşmadı; tahta açılışta takılmasın diye şifre geri alındı.")
    if managed:
        os.makedirs(os.path.dirname(p.state), exist_ok=True)
        with open(p.state, "w", encoding="utf-8") as f:
            json.dump({"hash": hash_}, f)
    elif os.path.exists(p.state):
        os.remove(p.state)


def managed_hash(p=DEFAULT):
    """Sunucunun kurduğu özet (elle konduysa ya da hiç konmadıysa None)"""
    try:
        with open(p.state, encoding="utf-8") as f:
            h = json.load(f).get("hash")
        return h if isinstance(h, str) else None
    except (OSError, ValueError, AttributeError):
        return None


def sync_action(want, p=DEFAULT):
    """Plandaki istenen özete göre ne yapılacağı: "apply", "remove" ya da None.
    Elle konmuş şifreye (STATE dosyası yok) okul şifre kullanmıyorsa dokunulmaz."""
    cur = managed_hash(p)
    if want:
        if not valid_hash(want) or want == cur:
            return None
        return "apply"
    return "remove" if cur else None


def sync(want, p=DEFAULT, run=update_grub):
    """Planla gelen özeti uygular; yapılan işi döndürür (hata olursa yükseltir)"""
    act = sync_action(want, p)
    if act == "apply":
        if not available(p) and run is update_grub:
            return None
        apply(want, p, run)
    elif act == "remove":
        remove(p, run)
    return act


def repair(p=DEFAULT, run=update_grub):
    """apt işinden sonra: şifre konmuşsa ve GRUB güncellemesi ayarı sildiyse yeniden uygulanır"""
    if not os.path.exists(p.pass_script):
        return False
    if patch_linux(p):
        run()
        return True
    return False
