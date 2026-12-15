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
import tempfile
import threading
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
        if "Unmet dependencies" in out or "is not installable" in out or "but it is not going to be installed" in out:
            raise JobError("Programın gerektirdiği paketler tahtanın paket deposunda yok.")
        if "Could not get lock" in out or "Unable to acquire" in out:
            raise JobError("Tahtada başka bir kurulum sürüyor. Biraz sonra yeniden deneyin.")
        if "Essential" in out or "potentially harmful" in out:
            raise JobError("Bu paket sistem için gerekli. Kaldırılamaz.")
        if "DOWNGRADE" in out.upper() or "allow-downgrades" in out:
            raise JobError("Tahtada bu programın daha yeni bir sürümü kurulu. Eski sürüm bu yolla kurulmaz.")
        # Ayrıntı tahtanın günlüğüne yazılır (panelde Türkçe kısa ileti görünür)
        last = [l for l in out.splitlines() if l.startswith("E:")][-3:]
        print("apt-get -s başarısız:", " | ".join(last) or out[-500:], flush=True)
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


SCRIPT_NAMES = ("preinst", "postinst", "prerm", "postrm", "config")


def _deb_fields(path):
    r = _run(["dpkg-deb", "-f", path, "Package", "Version", "Architecture", "Maintainer", "Description", "Essential", "Priority"], 60)
    if r.returncode != 0:
        raise JobError("Dosya bir Debian paketi değil ya da bozuk.")
    out = {}
    for line in r.stdout.splitlines():
        m = re.match(r"^(Package|Version|Architecture|Maintainer|Description|Essential|Priority): ?(.*)$", line)
        if m and m.group(1) not in out:
            out[m.group(1)] = m.group(2).strip()
    return out


def _deb_scripts(path):
    """Kurulurken çalışacak betikler ve kendi paket deposunu ekleyip eklemediği"""
    tmp = tempfile.mkdtemp(prefix="oyt-deb-")
    try:
        r = _run(["dpkg-deb", "-e", path, tmp], 60)
        if r.returncode != 0:
            raise JobError("Dosya bir Debian paketi değil ya da bozuk.")
        scripts = sorted(n for n in os.listdir(tmp) if n in SCRIPT_NAMES)
        text = ""
        for n in scripts:
            try:
                with open(os.path.join(tmp, n), encoding="utf-8", errors="replace") as f:
                    text += f.read(200000)
            except OSError:
                pass
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    listing = _run(["dpkg-deb", "-c", path], 120).stdout
    repo = bool(re.search(r"sources\.list|/etc/apt/|trusted\.gpg|keyrings", text)) or bool(re.search(r"\./etc/apt/(sources\.list\.d|trusted\.gpg\.d|keyrings)/\S", listing))
    return scripts, repo


def inspect_deb(path):
    """Dosyanın bilgileri ve kurulum denemesi (hiçbir şey kurulmaz); panelde gösterilir"""
    if not shutil.which("dpkg-deb") or not shutil.which("apt-get"):
        raise JobError("Tahtada paket yöneticisi yok.")
    f = _deb_fields(path)
    pkg = (f.get("Package") or "").lower()
    if not PKG_RE.match(pkg):
        raise JobError("Dosyadaki paket adı geçersiz.")
    scripts, repo = _deb_scripts(path)
    blocked = []
    # Tahta programı, korunan paketler ve sistemin temel paketleri (Essential, required, important)
    system = (f.get("Essential") or "").lower() == "yes" or (f.get("Priority") or "").lower() in ("required", "important")
    if pkg in PROTECTED or pkg.startswith("okulyayin") or system:
        blocked.append(pkg)
    arch = f.get("Architecture") or ""
    native = _run(["dpkg", "--print-architecture"], 30).stdout.strip() if shutil.which("dpkg") else ""
    if arch not in ("all", "") and native and arch != native:
        raise JobError("Bu dosya bu tahtanın işlemcisine uygun değil ({}; tahta {}).".format(arch, native))
    installed_now = installed(pkg)
    inst, remv = ([], []) if blocked else _simulate("install", [os.path.abspath(path)])
    removes = [p.split(":")[0] for p in remv if p.split(":")[0] != pkg]
    return {
        "ok": not blocked and not removes,
        "packages": [pkg],
        "installed": installed_now,
        "count": len(inst),
        "sizeMb": _sizes_mb([p for p in inst if p.split(":")[0] != pkg]) + round(os.path.getsize(path) / 1048576),
        "removes": removes[:30],
        "blocked": blocked,
        "summary": (f.get("Description") or None) and f["Description"][:120],
        "version": (f.get("Version") or None) and f["Version"][:80],
        "maintainer": (f.get("Maintainer") or None) and f["Maintainer"][:200],
        "scripts": scripts,
        "addsRepo": repo,
    }


def install_deb(path):
    """İndirilmiş ve SHA-256'sı denetlenmiş .deb: deneme yeniden yapılır, başka paket kaldıracaksa kurulmaz"""
    try:
        upd = _run(["apt-get", "update"], 600)
    except subprocess.TimeoutExpired:
        upd = None
    if upd is None or upd.returncode != 0:
        raise JobError("Paket deposuna ulaşılamadı.")
    info = inspect_deb(path)
    if info["blocked"]:
        raise JobError("Tahta programı ya da sistem paketi bu yolla kurulmaz.")
    if info["removes"]:
        raise JobError("Kurulursa başka paketler kaldırılacaktı ({}). Kurulmadı.".format(", ".join(info["removes"][:5])))
    try:
        r = _run(["apt-get", "install", "-y", "--no-install-recommends", os.path.abspath(path)], 1800)
    except subprocess.TimeoutExpired:
        raise JobError("Kurulum çok uzun sürdü.")
    if r.returncode != 0:
        raise JobError("Diskte yer yok." if "No space left" in r.stdout else "Kurulamadı.")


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


# ---------- Pardus (işletim sistemi) güncellemeleri ----------

# Güncellenince yeniden başlatma gereken paketler (çekirdek, masaüstü, sistemin temel parçaları)
REBOOT_RE = re.compile(r"^(linux-image|linux-modules|linux-firmware|firmware-|intel-microcode|amd64-microcode|systemd|libc6|libsystemd|dbus|udev|xserver-xorg|xorg|lightdm|gdm3|cinnamon|muffin|nemo|xfce4|xfwm4|xfdesktop4|mate-|marco|gnome-shell|mutter|libgtk-3|nvidia|mesa-|libgl1-mesa|eta-|pardus-)")
UPGRADE_ARGS = ["-y", "-o", "Dpkg::Options::=--force-confdef", "-o", "Dpkg::Options::=--force-confold", "upgrade", "--with-new-pkgs"]


def _apt_lock_error(out):
    return "Could not get lock" in out or "Unable to acquire" in out or "dpkg was interrupted" in out


def pending_os_updates():
    """Bekleyen Pardus güncellemesi sayısı (paket listesi yenilenir; hiçbir şey kurulmaz). Hata olursa None."""
    if not shutil.which("apt-get"):
        return None
    try:
        if _run(["apt-get", "update"], 900).returncode != 0:
            return None
        r = _run(["apt-get", "-s"] + UPGRADE_ARGS, 300)
    except subprocess.TimeoutExpired:
        return None
    if r.returncode != 0:
        return None
    return len(re.findall(r"^Inst (\S+)", r.stdout, re.M))


OWN_UNIT = ["systemd-run", "--unit=okulyayin-pardus-guncelleme", "--wait", "--collect", "--pipe", "--quiet",
            "--setenv=DEBIAN_FRONTEND=noninteractive", "--setenv=LC_ALL=C"]


def _in_own_unit(args, timeout):
    """Uzun kurulum ayrı bir systemd biriminde çalışır: tahta programı kendini güncelleyip yeniden başlarsa kurulum
    yarıda kesilmez (paket sistemi bozulmaz). systemd-run yoksa doğrudan çalışır."""
    if shutil.which("systemd-run"):
        args = OWN_UNIT + args
    return _run(args, timeout)


def upgrade_progress(line, n, done):
    """apt çıktısındaki bir satırdan ilerleme: her paket indirilir (Get:), açılır (Unpacking) ve kurulur (Setting up).
    done: o ana kadar sayılan adım; dönen: (yeni adım sayısı, yüzde 0-99)"""
    if n <= 0:
        return done, 0
    if line.startswith("Get:") or line.startswith("Unpacking ") or line.startswith("Setting up "):
        done += 1
    return done, min(99, int(done * 100 / (3 * n)))


def _stream(args, timeout, on_line):
    """Komutu çalıştırır, her satırı on_line'a verir; çıktının tamamı stdout'ta döner (subprocess.run gibi)"""
    p = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, universal_newlines=True, env=APT_ENV)
    timer = threading.Timer(timeout, p.kill)
    timer.start()
    out = []
    try:
        for line in p.stdout:
            out.append(line)
            try:
                on_line(line)
            except Exception:
                pass
        p.wait()
    finally:
        timer.cancel()
    if p.returncode == -9:
        raise subprocess.TimeoutExpired(args, timeout)
    return subprocess.CompletedProcess(args, p.returncode, "".join(out))


def os_upgrade(progress=None):
    """Pardus güncellemelerini kurar. Hiçbir paket kaldırılmaz (apt-get upgrade --with-new-pkgs); yapılandırma
    dosyalarında okulun değişikliği korunur. Dönen: {"count": kurulan paket sayısı, "reboot": yeniden başlatma gerekir mi}"""
    if not shutil.which("apt-get"):
        raise JobError("Tahtada paket yöneticisi yok.")
    try:
        # Yarım kalmış bir kurulum varsa önce tamamlanır
        _in_own_unit(["dpkg", "--configure", "-a"], 1800)
        upd = _run(["apt-get", "update"], 900)
    except subprocess.TimeoutExpired:
        raise JobError("Paket deposuna ulaşılamadı.")
    if upd.returncode != 0:
        if _apt_lock_error(upd.stdout):
            raise JobError("Tahtada başka bir güncelleme sürüyor. Daha sonra yeniden denenecek.")
        raise JobError("Paket deposuna ulaşılamadı.")
    sim = _run(["apt-get", "-s"] + UPGRADE_ARGS, 300)
    if sim.returncode != 0:
        if _apt_lock_error(sim.stdout):
            raise JobError("Tahtada başka bir güncelleme sürüyor. Daha sonra yeniden denenecek.")
        raise JobError("Güncellemeler denetlenemedi.")
    pkgs = re.findall(r"^Inst (\S+)", sim.stdout, re.M)
    if not pkgs:
        return {"count": 0, "reboot": False}
    state = {"done": 0, "pct": -1}

    def on_line(line):
        state["done"], pct = upgrade_progress(line, len(pkgs), state["done"])
        if progress and pct >= state["pct"] + 5:
            state["pct"] = pct
            progress(pct)

    try:
        if progress:
            progress(0)
            args = ["apt-get"] + UPGRADE_ARGS
            if shutil.which("systemd-run"):
                args = OWN_UNIT + args
            r = _stream(args, 3 * 3600, on_line)
        else:
            r = _in_own_unit(["apt-get"] + UPGRADE_ARGS, 3 * 3600)
    except subprocess.TimeoutExpired:
        raise JobError("Güncelleme çok uzun sürdü.")
    if r.returncode != 0:
        out = r.stdout
        last = [l for l in out.splitlines() if l.startswith("E:")][-3:]
        print("apt-get upgrade başarısız:", " | ".join(last) or out[-500:], flush=True)
        if "No space left" in out:
            raise JobError("Diskte yer yok.")
        if _apt_lock_error(out):
            raise JobError("Tahtada başka bir güncelleme sürüyor. Daha sonra yeniden denenecek.")
        raise JobError("Güncellemenin bir kısmı kurulamadı.")
    reboot = os.path.exists("/var/run/reboot-required") or any(REBOOT_RE.match(p) for p in pkgs)
    return {"count": len(pkgs), "reboot": reboot}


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
