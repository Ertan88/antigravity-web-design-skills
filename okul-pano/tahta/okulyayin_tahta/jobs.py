"""Toplu kurulum ve ayar (tasarım 2A): panelden gelen seçimi tahtada uygular.

Sunucu yalnızca sabit bir listeden seçim gönderir; hangi paketin kurulacağı burada yazılıdır. Bilinmeyen seçim ve
alan reddedilir, hiçbir değer kabuğa (shell) verilmez: komutlar liste olarak çalışır. Hizmet root çalışır.
"""

import glob
import json
import os
import pwd
import re
import shutil
import subprocess

# Program kimliği → Pardus / Debian paket adları (ilki bulunamazsa sıradaki denenir)
APPS = {
    "geogebra": [["geogebra-classic"], ["geogebra"]],
    "stellarium": [["stellarium"]],
    "gcompris": [["gcompris-qt"], ["gcompris"]],
    "vlc": [["vlc"]],
}

APT_ENV = dict(os.environ, DEBIAN_FRONTEND="noninteractive", LC_ALL="C")


class JobError(Exception):
    """Panelde görünen, Türkçe hata"""


def _run(args, timeout):
    return subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, universal_newlines=True, timeout=timeout, env=APT_ENV)


def installed(pkg):
    r = subprocess.run(["dpkg-query", "-W", "-f=${Status}", pkg], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True)
    return r.returncode == 0 and "install ok installed" in r.stdout


def install_app(app_id):
    choices = APPS.get(app_id)
    if not choices:
        raise JobError("Bu program listede yok.")
    if not shutil.which("apt-get"):
        raise JobError("Tahtada paket yöneticisi yok.")
    if any(all(installed(p) for p in pkgs) for pkgs in choices):
        return
    try:
        upd = _run(["apt-get", "update"], 600)
    except subprocess.TimeoutExpired:
        raise JobError("Paket deposuna ulaşılamadı.")
    if upd.returncode != 0:
        raise JobError("Paket deposuna ulaşılamadı.")
    last = ""
    for pkgs in choices:
        try:
            r = _run(["apt-get", "install", "-y", "--no-install-recommends"] + pkgs, 1800)
        except subprocess.TimeoutExpired:
            raise JobError("Kurulum çok uzun sürdü.")
        if r.returncode == 0:
            return
        last = r.stdout
    if "Unable to locate package" in last or "has no installation candidate" in last:
        raise JobError("Program tahtanın paket deposunda yok.")
    if "No space left" in last:
        raise JobError("Diskte yer yok.")
    raise JobError("Kurulamadı.")


def add_wifi(ssid, password):
    if not ssid or len(ssid) > 32 or not 8 <= len(password or "") <= 63:
        raise JobError("Ağ adı ya da şifre geçersiz.")
    if not shutil.which("nmcli"):
        raise JobError("Tahtada ağ yöneticisi (NetworkManager) yok.")
    name = "okulyayin-" + re.sub(r"[^A-Za-z0-9_.-]", "_", ssid)[:40]
    _run(["nmcli", "connection", "delete", name], 30)
    r = _run(["nmcli", "connection", "add", "type", "wifi", "con-name", name, "ifname", "*", "ssid", ssid, "wifi-sec.key-mgmt", "wpa-psk", "wifi-sec.psk", password, "connection.autoconnect", "yes"], 60)
    if r.returncode != 0:
        raise JobError("Wi-Fi ağı eklenemedi.")


def _merge_json(path, update):
    data = {}
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        data = {}
    update(data)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def set_homepage(url):
    if not re.match(r"^https?://", url or ""):
        raise JobError("Adres geçersiz.")

    def firefox(d):
        pol = d.setdefault("policies", {})
        pol["Homepage"] = {"URL": url, "StartPage": "homepage"}

    def chromium(d):
        d.update({"HomepageLocation": url, "HomepageIsNewTabPage": False, "RestoreOnStartup": 4, "RestoreOnStartupURLs": [url], "ShowHomeButton": True})

    done = False
    for d in ("/usr/lib/firefox/distribution", "/usr/lib/firefox-esr/distribution", "/etc/firefox/policies"):
        if os.path.isdir(os.path.dirname(d)):
            _merge_json(os.path.join(d, "policies.json"), firefox)
            done = True
    for d in ("/etc/chromium/policies/managed", "/etc/opt/chrome/policies/managed"):
        if os.path.isdir(os.path.dirname(os.path.dirname(d))):
            _merge_json(os.path.join(d, "okulyayin.json"), chromium)
            done = True
    if not done:
        raise JobError("Tahtada tarayıcı bulunamadı.")


def _desktops():
    """Oturum kullanıcılarının masaüstü klasörleri ve sahipleri"""
    out = []
    for home in glob.glob("/home/*"):
        try:
            st = os.stat(home)
            pw = pwd.getpwuid(st.st_uid)
        except (OSError, KeyError):
            continue
        for name in ("Masaüstü", "Desktop"):
            d = os.path.join(home, name)
            if os.path.isdir(d):
                out.append((d, pw.pw_uid, pw.pw_gid))
    return out


def add_shortcut(name, url):
    if not re.match(r"^https?://", url or "") or not name:
        raise JobError("Kısayol geçersiz.")
    clean = re.sub(r"[\r\n\t]", " ", name).strip()[:40]
    slug = re.sub(r"[^a-z0-9]+", "-", clean.lower()).strip("-")[:30] or "kisayol"
    # Adreste .desktop alan ayırıcıları ve kabuk karakterleri olmasın
    if re.search(r"[\s\"'`$\\;]", url):
        raise JobError("Adres geçersiz.")
    body = "[Desktop Entry]\nType=Application\nName={}\nExec=xdg-open {}\nIcon=applications-internet\nTerminal=false\n".format(clean, url)
    path = "/usr/share/applications/okulyayin-{}.desktop".format(slug)
    with open(path, "w", encoding="utf-8") as f:
        f.write(body)
    os.chmod(path, 0o644)
    for d, uid, gid in _desktops():
        dest = os.path.join(d, "okulyayin-{}.desktop".format(slug))
        try:
            with open(dest, "w", encoding="utf-8") as f:
                f.write(body)
            os.chown(dest, uid, gid)
            os.chmod(dest, 0o755)
        except OSError:
            pass


def run(kind, params):
    """Bir işi uygular; hata olursa JobError (panelde görünen metinle)"""
    p = params or {}
    if kind == "app":
        install_app(str(p.get("app", "")))
    elif kind == "wifi":
        add_wifi(str(p.get("ssid", "")), str(p.get("password", "")))
    elif kind == "homepage":
        set_homepage(str(p.get("url", "")))
    elif kind == "shortcut":
        add_shortcut(str(p.get("name", "")), str(p.get("url", "")))
    else:
        raise JobError("Bu kurulum türü bu sürümde yok. Tahta programını güncelleyin.")
