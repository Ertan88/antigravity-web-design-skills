"""Tahtadan telefona dosya: bu derste kaydedilen dosyaların bulunması ve gönderilecek dosyanın denetimi.

Kilit ekranı programı (oturum kullanıcısı) dosyaları listeler; hizmet (root) seçilen dosyayı yalnızca kullanıcı
klasöründeki sıradan bir dosyaysa, izinli türdeyse ve boyutu sınırı aşmıyorsa gönderir.
"""

import os
import re

MAX_BYTES = 50 * 1024 * 1024
MAX_FILES = 10
# Sunucudaki izinli türlerle aynı (apps/api/src/lib/boards.ts BOARD_FILE_TYPES)
EXTS = {
    "pdf", "png", "jpg", "jpeg", "gif", "webp", "ppt", "pptx", "pps", "ppsx", "odp", "ubz", "doc", "docx", "odt",
    "xls", "xlsx", "ods", "txt", "mp4", "webm", "mov", "mp3", "m4a", "ogg", "wav",
}
FALLBACK_DIRS = ["Masaüstü", "Desktop", "Belgeler", "Documents", "İndirilenler", "Downloads", "Resimler", "Pictures"]


def _user_dirs(home):
    """XDG kullanıcı klasörleri (Masaüstü, Belgeler, İndirilenler, Resimler); yoksa bilinen adlar"""
    out = []
    try:
        with open(os.path.join(home, ".config", "user-dirs.dirs"), "r", encoding="utf-8") as f:
            for line in f:
                m = re.match(r'XDG_(DESKTOP|DOCUMENTS|DOWNLOAD|PICTURES)_DIR="(.+)"', line.strip())
                if m:
                    out.append(m.group(2).replace("$HOME", home))
    except OSError:
        pass
    out += [os.path.join(home, d) for d in FALLBACK_DIRS]
    seen, dirs = set(), []
    for d in out:
        r = os.path.realpath(d)
        if r not in seen and os.path.isdir(r) and r != os.path.realpath(home):
            seen.add(r)
            dirs.append(r)
    return dirs


def ext_of(name):
    return name.rsplit(".", 1)[-1].lower() if "." in name else ""


def recent_files(home, since, limit=12):
    """Tahta açıldığından beri kaydedilen dosyalar (en yenisi önce): kullanıcı klasörlerinde en çok iki kat derinlikte"""
    found = []
    for base in _user_dirs(home):
        for root, dirs, files in os.walk(base):
            depth = root[len(base):].count(os.sep)
            dirs[:] = [d for d in dirs if not d.startswith(".")] if depth < 1 else []
            for n in files:
                if n.startswith(".") or ext_of(n) not in EXTS:
                    continue
                p = os.path.join(root, n)
                try:
                    st = os.stat(p)
                except OSError:
                    continue
                if st.st_mtime >= since - 60 and 0 < st.st_size <= MAX_BYTES:
                    found.append({"path": p, "name": n, "size": st.st_size, "mtime": st.st_mtime})
    found.sort(key=lambda x: -x["mtime"])
    return found[:limit]


def allowed_path(path, home_root="/home"):
    """Gönderilecek dosya: kullanıcı klasöründe, gizli klasörde olmayan, izinli türde, sınırı aşmayan sıradan dosya"""
    if not isinstance(path, str) or not path:
        return None
    real = os.path.realpath(path)
    root = os.path.realpath(home_root) + os.sep
    if not real.startswith(root):
        return None
    parts = real[len(root):].split(os.sep)
    if len(parts) < 2 or any(p.startswith(".") for p in parts):
        return None
    if ext_of(parts[-1]) not in EXTS or not os.path.isfile(real) or os.path.islink(path):
        return None
    try:
        size = os.path.getsize(real)
    except OSError:
        return None
    return real if 0 < size <= MAX_BYTES else None


def fmt_size(n):
    if n >= 1024 * 1024:
        return "{:.1f} MB".format(n / 1024 / 1024).replace(".", ",")
    return "{} KB".format(max(1, n // 1024))
