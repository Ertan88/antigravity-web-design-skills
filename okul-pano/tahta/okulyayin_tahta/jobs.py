"""Toplu kurulum ve ayar (tasarım 2A): panelden gelen seçimi tahtada uygular.

Katalog programlarının paket adları burada yazılıdır. İdare ayrıca paket deposundaki herhangi bir programı adıyla
kurup kaldırabilir: yalnızca tahtanın tanımlı (imzalı) depolarından, önce deneme (apt-get -s) yapılarak. Kurulum başka
bir paketi kaldıracaksa yapılmaz; kaldırma tahta programını, ağ yöneticisini ya da sistemin gerekli paketlerini
götürecekse yapılmaz. Hiçbir değer kabuğa (shell) verilmez: komutlar liste olarak çalışır. Hizmet root çalışır.
"""

import glob
import json
import os
import pwd
import re
import shutil
import subprocess
import time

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


# Debian paket adı kuralı; seçenek (-) ile başlayamaz
PKG_RE = re.compile(r"^[a-z0-9][a-z0-9+.-]{1,62}$")

# Kaldırılması tahtayı yönetilemez ya da kullanılamaz yapacak paketler
PROTECTED = {
    "okulyayin-tahta", "apt", "dpkg", "systemd", "sudo", "network-manager", "policykit-1", "polkitd",
    "xserver-xorg", "xserver-xorg-core", "lightdm", "gdm3", "sddm", "dbus", "openssl", "ca-certificates", "python3",
}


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


def _lists_stale(days=3):
    """Paket listesi yok ya da eski mi (deneme için gerekirse yenilenir)"""
    files = glob.glob("/var/lib/apt/lists/*_Packages*")
    if not files:
        return True
    try:
        return time.time() - max(os.path.getmtime(f) for f in files) > days * 86400
    except OSError:
        return True


def _simulate(action, pkgs):
    """apt-get -s çıktısından kurulacak ve kaldırılacak paketler"""
    args = ["apt-get", "-s", "-y"] + (["install", "--no-install-recommends"] if action == "install" else ["remove"]) + pkgs
    r = _run(args, 120)
    out = r.stdout
    if r.returncode != 0:
        if "Unable to locate package" in out or "has no installation candidate" in out:
            raise JobError("Paket deposunda bu adla program yok.")
        if "is not installed" in out:
            return [], []
        if "Could not get lock" in out or "Unable to acquire" in out:
            raise JobError("Tahtada başka bir kurulum sürüyor. Biraz sonra yeniden deneyin.")
        if "Essential" in out or "potentially harmful" in out:
            raise JobError("Bu paket sistem için gerekli. Kaldırılamaz.")
        raise JobError("Paket denetlenemedi.")
    inst = re.findall(r"^Inst (\S+)", out, re.M)
    remv = re.findall(r"^Remv (\S+)", out, re.M)
    return inst, remv


def _sizes_mb(pkgs):
    if not pkgs:
        return 0
    r = _run(["apt-cache", "show", "--no-all-versions"] + pkgs[:300], 60)
    kb = sum(int(x) for x in re.findall(r"^Installed-Size: (\d+)", r.stdout, re.M))
    return round(kb / 1024)


def _summary(pkg):
    r = _run(["apt-cache", "show", "--no-all-versions", pkg], 30)
    m = re.search(r"^Description(?:-[a-zA-Z_]+)?: (.+)$", r.stdout, re.M)
    return m.group(1).strip()[:120] if m else None


def _priority_high(pkgs):
    """Sistem için gerekli sayılan (required, important) paketler"""
    if not pkgs or not shutil.which("dpkg-query"):
        return []
    r = subprocess.run(["dpkg-query", "-W", "-f=${Package} ${Priority} ${Essential}\n"] + pkgs, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True)
    out = []
    for line in r.stdout.splitlines():
        parts = line.split()
        if len(parts) >= 2 and (parts[1] in ("required", "important") or (len(parts) > 2 and parts[2] == "yes")):
            out.append(parts[0])
    return out


def resolve(name, action):
    """Panelde yazılan ad → paketler. Katalog adı (ör. geogebra) kendi paketine çevrilir."""
    name = (name or "").strip().lower()
    if not PKG_RE.match(name):
        raise JobError("Paket adı geçersiz.")
    choices = APPS.get(name)
    if not choices:
        return [name]
    if action == "remove":
        for pkgs in choices:
            if all(installed(p) for p in pkgs):
                return pkgs
        return choices[0]
    for pkgs in choices:
        if any(installed(p) for p in pkgs):
            return pkgs
    return choices[0]


def _blocked_removal(remv):
    """Kaldırma sırasında götürülmemesi gerekenler"""
    bad = [p.split(":")[0] for p in remv if p.split(":")[0] in PROTECTED]
    bad += [p for p in _priority_high([x.split(":")[0] for x in remv]) if p not in bad]
    return bad


def check(name, action):
    """Deneme: kurmadan ya da kaldırmadan sonucu bildirir (panelde gösterilir)"""
    if action not in ("install", "remove"):
        raise JobError("Bilinmeyen işlem.")
    if not shutil.which("apt-get"):
        raise JobError("Tahtada paket yöneticisi yok.")
    pkgs = resolve(name, action)
    if action == "install" and _lists_stale():
        try:
            _run(["apt-get", "update"], 300)
        except subprocess.TimeoutExpired:
            pass
    inst, remv = _simulate(action, pkgs)
    base = {"packages": pkgs, "installed": all(installed(p) for p in pkgs)}
    if action == "install":
        return dict(base, ok=not remv, count=len(inst), sizeMb=_sizes_mb(inst), removes=[p.split(":")[0] for p in remv][:30], summary=_summary(pkgs[0]))
    blocked = _blocked_removal(remv)
    return dict(base, ok=not blocked, count=len(remv), removes=[p.split(":")[0] for p in remv][:30], blocked=blocked[:10], summary=None, sizeMb=None)


def install_package(name):
    """İdarenin adıyla seçtiği program: yalnızca hiçbir paketi kaldırmıyorsa kurulur"""
    if not shutil.which("apt-get"):
        raise JobError("Tahtada paket yöneticisi yok.")
    pkgs = resolve(name, "install")
    if all(installed(p) for p in pkgs):
        return
    try:
        upd = _run(["apt-get", "update"], 600)
    except subprocess.TimeoutExpired:
        raise JobError("Paket deposuna ulaşılamadı.")
    if upd.returncode != 0:
        raise JobError("Paket deposuna ulaşılamadı.")
    _, remv = _simulate("install", pkgs)
    if remv:
        raise JobError("Kurulursa başka paketler kaldırılacaktı ({}). Kurulmadı.".format(", ".join(p.split(":")[0] for p in remv[:5])))
    try:
        r = _run(["apt-get", "install", "-y", "--no-install-recommends"] + pkgs, 1800)
    except subprocess.TimeoutExpired:
        raise JobError("Kurulum çok uzun sürdü.")
    if r.returncode != 0:
        raise JobError("Diskte yer yok." if "No space left" in r.stdout else "Kurulamadı.")


def remove_package(name):
    """Kaldırma: tahta programını ve sistemin gerekli paketlerini götürecekse yapılmaz"""
    if not shutil.which("apt-get"):
        raise JobError("Tahtada paket yöneticisi yok.")
    pkgs = resolve(name, "remove")
    pkgs = [p for p in pkgs if installed(p)]
    if not pkgs:
        return
    _, remv = _simulate("remove", pkgs)
    blocked = _blocked_removal(remv)
    if blocked:
        raise JobError("Kaldırılırsa sistem için gerekli paketler de gidecekti ({}). Kaldırılmadı.".format(", ".join(blocked[:5])))
    try:
        r = _run(["apt-get", "remove", "-y"] + pkgs, 900)
    except subprocess.TimeoutExpired:
        raise JobError("Kaldırma çok uzun sürdü.")
    if r.returncode != 0:
        raise JobError("Kaldırılamadı.")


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
    elif kind == "package":
        install_package(str(p.get("pkg", "")))
    elif kind == "remove":
        remove_package(str(p.get("pkg", "")))
    elif kind == "wifi":
        add_wifi(str(p.get("ssid", "")), str(p.get("password", "")))
    elif kind == "homepage":
        set_homepage(str(p.get("url", "")))
    elif kind == "shortcut":
        add_shortcut(str(p.get("name", "")), str(p.get("url", "")))
    else:
        raise JobError("Bu kurulum türü bu sürümde yok. Tahta programını güncelleyin.")
