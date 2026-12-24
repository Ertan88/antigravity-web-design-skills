"""Uzaktan güncelleme: imzalı paket, ders dışında kurulum, açılmazsa eski sürüme dönüş (docs/tahta-kilidi.md, 6).

Bildirim (tahta.json): {"version": "0.2.0", "file": "okulyayin-tahta_0.2.0_all.deb", "sha256": "...", "sig": "...deb.sig"}
Paket GPG ile imzalıdır; genel anahtar paketle gelir (/usr/share/okulyayin-tahta/okulyayin-tahta.gpg). İmzası tutmayan
paket kurulmaz. Kurulum hizmetin dışında (systemd-run) yapılır: paket hizmeti yeniden başlatsa da kurulum yarım kalmaz.
"""

import hashlib
import json
import os
import shutil
import subprocess
import urllib.request

KEYRING = os.environ.get("OYT_KEYRING", "/usr/share/okulyayin-tahta/okulyayin-tahta.gpg")
MAX_ATTEMPTS = 3


def parse_version(v):
    out = []
    for part in str(v).split("-")[0].split("."):
        out.append(int(part) if part.isdigit() else 0)
    return tuple(out + [0] * (3 - len(out)))


def download(url, path, timeout=120, progress=None):
    """progress(indirilen, toplam): toplam bilinmiyorsa 0"""
    req = urllib.request.Request(url, headers={"User-Agent": "okulyayin-tahta"})
    with urllib.request.urlopen(req, timeout=timeout) as r, open(path, "wb") as f:
        if progress is None:
            shutil.copyfileobj(r, f)
            return
        total = int(r.headers.get("Content-Length") or 0)
        done = 0
        while True:
            chunk = r.read(1 << 16)
            if not chunk:
                break
            f.write(chunk)
            done += len(chunk)
            progress(done, total)


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def gpg_ok(deb, sig):
    if not os.path.exists(KEYRING) or not shutil.which("gpgv"):
        return False
    r = subprocess.run(["gpgv", "--keyring", KEYRING, sig, deb], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    return r.returncode == 0


def deb_version(deb):
    """Paketin kendi içinde yazan sürüm (imzanın kapsadığı bilgi)"""
    r = subprocess.run(["dpkg-deb", "-f", deb, "Version"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
    return r.stdout.strip() if r.returncode == 0 else ""


def install(deb):
    """Kurulum hizmetin denetim grubunun dışında çalışır (hizmet yeniden başlarken yarıda kalmasın). Yeni sürüm
    tahtada olmayan bir pakete bağlıysa dpkg yarıda kalır; o zaman eksik paket Pardus deposundan tamamlanır."""
    cmd = ["sh", "-c", 'dpkg -i "$1" || DEBIAN_FRONTEND=noninteractive apt-get -y -f --no-install-recommends install', "kurulum", deb]
    if shutil.which("systemd-run"):
        cmd = ["systemd-run", "--unit=okulyayin-tahta-kurulum", "--collect", "--quiet"] + cmd
    subprocess.run(cmd, check=True)


AUDIO_PACKAGES = ["gstreamer1.0-tools", "gstreamer1.0-plugins-good", "gstreamer1.0-libav"]


def audio_missing():
    """Sesli anonsu (telefon kaydı, AAC) çalmak için eksik GStreamer parçaları var mı"""
    if not shutil.which("gst-play-1.0") or not shutil.which("gst-inspect-1.0"):
        return True
    for el in ("avdec_aac", "faad"):
        if subprocess.run(["gst-inspect-1.0", el], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
            return False
    return True


def install_audio():
    """Paket internetsiz kurulabilsin diye ses paketleri zorunlu değildir; internet gelince Pardus deposundan bir kez
    kurulur (hizmetin dışında, arka planda)."""
    cmd = ["sh", "-c", "apt-get -qq update; DEBIAN_FRONTEND=noninteractive apt-get -y --no-install-recommends install " + " ".join(AUDIO_PACKAGES)]
    if shutil.which("systemd-run"):
        cmd = ["systemd-run", "--unit=okulyayin-tahta-ses", "--collect", "--quiet"] + cmd
    subprocess.run(cmd, check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def check_and_install(manifest_url, current, state_dir, log, progress=None):
    """progress(durum, yüzde, sürüm): "downloading" (0-100) ve kurulum başlarken "installing" (panelde ilerleme)"""
    with urllib.request.urlopen(urllib.request.Request(manifest_url, headers={"User-Agent": "okulyayin-tahta"}), timeout=30) as r:
        m = json.loads(r.read().decode("utf-8"))
    if parse_version(m["version"]) <= parse_version(current):
        return False, m["version"]
    base = manifest_url.rsplit("/", 1)[0]
    work = os.path.join(state_dir, "guncelleme")
    os.makedirs(work, exist_ok=True)
    deb = os.path.join(work, m["file"])
    sig = deb + ".sig"
    report = progress or (lambda *_: None)
    report("downloading", 0, m["version"])
    download(base + "/" + m["file"], deb, progress=lambda done, total: report("downloading", int(done * 100 / total) if total else None, m["version"]))
    download(base + "/" + m["sig"], sig)
    if sha256_of(deb) != m["sha256"]:
        raise RuntimeError("paket özeti tutmuyor")
    if not gpg_ok(deb, sig):
        raise RuntimeError("paket imzası doğrulanamadı")
    # Bildirimdeki sürüm numarası imzalı değildir: eski ama imzalı bir paket "yeni" diye sunulmasın
    real = deb_version(deb)
    if real != m["version"] or parse_version(real) <= parse_version(current):
        raise RuntimeError("paketin içindeki sürüm bildirimle uyuşmuyor: {} / {}".format(real, m["version"]))
    # Dönüş için: şu an kurulu sürümün paketi (ilk güncellemede yoksa dönüş yapılamaz)
    cur = os.path.join(state_dir, "current.deb")
    pending = {"version": m["version"], "attempts": 0, "prev": os.path.join(state_dir, "prev.deb") if os.path.exists(cur) else None}
    if os.path.exists(cur):
        shutil.copyfile(cur, pending["prev"])
    shutil.copyfile(deb, cur)
    with open(os.path.join(state_dir, "pending-update.json"), "w") as f:
        json.dump(pending, f)
    log("güncelleme kuruluyor:", current, "→", m["version"])
    report("installing", None, m["version"])
    install(deb)
    return True, m["version"]


def mark_healthy(state_dir):
    """Hizmet sorunsuz başladı: bekleyen güncelleme başarılı sayılır"""
    try:
        os.unlink(os.path.join(state_dir, "pending-update.json"))
    except OSError:
        pass


def rollback_if_needed(state_dir, version, log):
    """Yeni sürüm üst üste açılamadıysa eski pakete dön (hizmet her başlayışta önce bunu çalıştırır)"""
    path = os.path.join(state_dir, "pending-update.json")
    try:
        with open(path) as f:
            p = json.load(f)
    except (OSError, ValueError):
        return
    p["attempts"] = int(p.get("attempts", 0)) + 1
    with open(path, "w") as f:
        json.dump(p, f)
    if p["attempts"] >= MAX_ATTEMPTS and p.get("prev") and os.path.exists(p["prev"]):
        log("yeni sürüm açılmadı, eski sürüme dönülüyor")
        os.unlink(path)
        shutil.copyfile(p["prev"], os.path.join(state_dir, "current.deb"))
        install(p["prev"])
