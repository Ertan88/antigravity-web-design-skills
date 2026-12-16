"""Ön panel tuşları (ses, parlaklık, kaynak, menü), uyku düğmesi ve klavye: tahta kilitliyken öğrenciler oynamasın diye
kapatılır.

Linux'ta bu tuşlar giriş aygıtlarından (/dev/input/event*) gelir. Kilitliyken bu aygıtlar EVIOCGRAB ile hizmete
ayrılır; basışlar başka hiçbir programa (masaüstü, çekirdeğin Ctrl+Alt+Del'i dahil) ulaşmaz, hizmet yalnızca sayar.
Uyku düğmesi ayrıca systemd-inhibit ile engellenir (güç tuşuyla aynı aygıttan gelen uyku tuşu için). Açılınca
bırakılır.

Dokunulmayan aygıtlar:
- Güç düğmesi ve kapak (ayrıca güç tuşunu da taşıyan aygıt): kapatma her zaman çalışır. 4 saniye basılı tutunca
  donanım elektriği keser; bunu zaten hiçbir yazılım engelleyemez.
- Dokunmatik (ABS): kilit ekranında internetsiz kod ve "Gördüm" için gerekir.
- Fare (ya da fareyle aynı aygıttaki klavye).

Bazı tahtalarda panel tuşları bilgisayara hiç gelmez, ekranın kendi devresi işler. O zaman aday aygıt bulunmaz;
arıza testinde "Yazılımla kapatılamıyor" görünür.
"""

import fcntl
import glob
import os
import select
import shutil
import struct
import subprocess
import threading
import time

EV_KEY = 0x01
EV_ABS = 0x03
KEY_MAX = 0x2FF
ABS_X = 0x00
ABS_MT_POSITION_X = 0x35
KEY_POWER = 116
KEY_SLEEP = 142
BTN_LEFT = 0x110

# Ön panelde görülen tuşlar
PANEL_KEYS = {
    113: "sessiz",
    114: "ses azalt",
    115: "ses artır",
    224: "parlaklık azalt",
    225: "parlaklık artır",
    227: "görüntü kaynağı",
    172: "ana sayfa",
    139: "menü",
    158: "geri",
    431: "ekran aç/kapat",
    # KEY_SOURCE (kaynak seçimi)
    0x3A6: "kaynak",
}
# Harf tuşları: QWERTYUIOP, ASDFGHJKL, ZXCVBNM
LETTER_KEYS = set(range(16, 26)) | set(range(30, 39)) | set(range(44, 51))

_EVENT = struct.Struct("llHHi")


def _ioc(direction, nr, size):
    return (direction << 30) | (size << 16) | (ord("E") << 8) | nr


def EVIOCGNAME(size):
    return _ioc(2, 0x06, size)


def EVIOCGBIT(ev, size):
    return _ioc(2, 0x20 + ev, size)


EVIOCGRAB = _ioc(1, 0x90, 4)


def bits(raw):
    """ioctl'den gelen bit dizisi → açık bitlerin kümesi"""
    out = set()
    for i, b in enumerate(raw):
        for j in range(8):
            if b & (1 << j):
                out.add(i * 8 + j)
    return out


def classify(name, ev_types, keys, axes):
    """Aygıt kapatılacak tuş (panel tuşu, uyku düğmesi, klavye) taşıyor mu, taşıyorsa kapatılabilir mi.
    Dönüş: None (ilgisiz aygıt) ya da (kapatılır mı, ne olduğu ya da neden dokunulmadığı)"""
    if EV_KEY not in ev_types:
        return None
    panel = keys & set(PANEL_KEYS)
    keyboard = len(keys & LETTER_KEYS) >= 10
    sleep = KEY_SLEEP in keys
    if not (panel or keyboard or sleep):
        return None
    low = (name or "").lower()
    if any(w in low for w in ("power button", "lid switch")) or KEY_POWER in keys:
        return (False, "güç düğmesi de bu aygıtta")
    if EV_ABS in ev_types and (ABS_MT_POSITION_X in axes or ABS_X in axes):
        return (False, "dokunmatik")
    if BTN_LEFT in keys:
        return (False, "fareyle aynı aygıt")
    if keyboard:
        return (True, "klavye")
    what = sorted(PANEL_KEYS[k] for k in panel) + (["uyku"] if sleep else [])
    return (True, ", ".join(what))


def _probe(path):
    """(ad, olay türleri, tuşlar, eksenler); okunamazsa None"""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
    except OSError:
        return None
    try:
        name = bytearray(256)
        fcntl.ioctl(fd, EVIOCGNAME(len(name)), name)
        ev = bytearray(4)
        fcntl.ioctl(fd, EVIOCGBIT(0, len(ev)), ev)
        kb = bytearray(KEY_MAX // 8 + 1)
        fcntl.ioctl(fd, EVIOCGBIT(EV_KEY, len(kb)), kb)
        ab = bytearray(8)
        try:
            fcntl.ioctl(fd, EVIOCGBIT(EV_ABS, len(ab)), ab)
        except OSError:
            pass
        return bytes(name).split(b"\0", 1)[0].decode("utf-8", "replace"), bits(ev), bits(kb), bits(ab)
    except OSError:
        return None
    finally:
        os.close(fd)


def scan(pattern="/dev/input/event*"):
    """Kapatılacak tuş taşıyan aygıtlar: [{path, name, ok, why}]; /dev/input okunamazsa None"""
    paths = sorted(glob.glob(pattern))
    if not paths:
        return None
    out = []
    readable = False
    for p in paths:
        info = _probe(p)
        if info is None:
            continue
        readable = True
        r = classify(*info)
        if r:
            out.append({"path": p, "name": info[0][:60], "ok": r[0], "why": r[1]})
    return out if readable else None


class PanelKeys:
    """Aday aygıtları açık tutar, basışları sayar; kilitliyken ayırır (grab), açılınca bırakır."""

    def __init__(self, log=print):
        self.log = log
        self.lock = threading.Lock()
        self.devs = {}  # path → {"fd", "name", "grabbed"}
        self.report = None  # son tarama
        self.pressed = 0  # kilitliyken basış (gün içinde)
        self.day = time.strftime("%Y-%m-%d")
        self.locked = False
        self.grab_on = False
        self.inhibit = None  # uyku düğmesini engelleyen systemd-inhibit süreci
        self.power_inhibit = None  # güç düğmesini engelleyen systemd-inhibit süreci

    def rescan(self):
        found = scan()
        with self.lock:
            self.report = found
            want = {d["path"]: d for d in (found or []) if d["ok"]}
            for p in list(self.devs):
                if p not in want:
                    self._close(p)
            for p, d in want.items():
                if p in self.devs:
                    continue
                try:
                    fd = os.open(p, os.O_RDONLY | os.O_NONBLOCK)
                except OSError:
                    continue
                self.devs[p] = {"fd": fd, "name": d["name"], "grabbed": False}
                self.log("ön panel tuş aygıtı:", d["name"], "(" + d["why"] + ")")

    def _close(self, p):
        d = self.devs.pop(p)
        try:
            os.close(d["fd"])
        except OSError:
            pass

    def apply(self, locked, grab, power=False):
        """locked: tahta kilitli mi; grab: kilitliyken tuşlar kapatılsın mı; power: güç düğmesinin kısa basışı da
        engellensin mi (kilitli ve ders günü içinde, 0.29.0)"""
        self._power_key(bool(locked and grab and power))
        with self.lock:
            self.locked = locked
            self.grab_on = bool(locked and grab)
            for p, d in list(self.devs.items()):
                if d["grabbed"] == self.grab_on:
                    continue
                try:
                    fcntl.ioctl(d["fd"], EVIOCGRAB, 1 if self.grab_on else 0)
                    d["grabbed"] = self.grab_on
                    self.log("ön panel tuşları", "kapatıldı" if self.grab_on else "açıldı", "·", d["name"])
                except OSError as e:
                    # Aygıt çıkarıldı ya da başka program ayırdı: bir sonraki taramada yeniden denenir
                    self.log("ön panel tuşları ayarlanamadı:", d["name"], e)
                    self._close(p)
            self._sleep_key(self.grab_on)

    def _sleep_key(self, block):
        """Uyku düğmesi (logind): kilitliyken engellenir; güç düğmesine dokunulmaz"""
        if block and self.inhibit is None and shutil.which("systemd-inhibit"):
            try:
                self.inhibit = subprocess.Popen(
                    ["systemd-inhibit", "--what=handle-suspend-key:handle-hibernate-key", "--who=Okul Yayın", "--why=Tahta kilitli", "--mode=block", "sleep", "infinity"],
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except OSError as e:
                self.log("uyku düğmesi engellenemedi:", e)
        elif not block and self.inhibit is not None:
            self.inhibit.terminate()
            try:
                self.inhibit.wait(3)
            except subprocess.TimeoutExpired:
                self.inhibit.kill()
            self.inhibit = None

    def _power_key(self, block):
        """Güç düğmesi (logind): teneffüste ve öğle arasında kısa basış tahtayı kapatmaz. Düğmeyi 4 saniye basılı
        tutmak donanımdan elektriği keser; bunu hiçbir yazılım engelleyemez. Panel düğmesi ekranın kendi devresine
        bağlıysa bilgisayara hiç gelmez; o zaman bu da işe yaramaz."""
        if block and self.power_inhibit is None and shutil.which("systemd-inhibit"):
            try:
                self.power_inhibit = subprocess.Popen(
                    ["systemd-inhibit", "--what=handle-power-key", "--who=Okul Yayın", "--why=Tahta kilitli (ders günü)", "--mode=block", "sleep", "infinity"],
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                self.log("güç düğmesi kısa basışı engellendi")
            except OSError as e:
                self.log("güç düğmesi engellenemedi:", e)
        elif not block and self.power_inhibit is not None:
            self.power_inhibit.terminate()
            try:
                self.power_inhibit.wait(3)
            except subprocess.TimeoutExpired:
                self.power_inhibit.kill()
            self.power_inhibit = None
            self.log("güç düğmesi serbest")

    def read_once(self, timeout=1.0):
        """Bekleyen basışları okur; kilitliyken basılanlar sayılır (ölçüm)"""
        with self.lock:
            fds = {d["fd"]: p for p, d in self.devs.items()}
        if not fds:
            time.sleep(timeout)
            return
        try:
            ready, _, _ = select.select(list(fds), [], [], timeout)
        except (OSError, ValueError):
            return
        for fd in ready:
            try:
                data = os.read(fd, _EVENT.size * 64)
            except OSError:
                continue
            for i in range(0, len(data) - _EVENT.size + 1, _EVENT.size):
                _, _, typ, code, value = _EVENT.unpack_from(data, i)
                if typ == EV_KEY and value == 1 and (code in PANEL_KEYS or code == KEY_SLEEP):
                    self._count()

    def _count(self):
        with self.lock:
            today = time.strftime("%Y-%m-%d")
            if today != self.day:
                self.day, self.pressed = today, 0
            if self.locked:
                self.pressed += 1

    def release_all(self):
        self.apply(False, False)

    def view(self):
        """Arıza testi için: kapatılabilen panel tuşu aygıtı sayısı (klavye sayılmaz), bugün kilitliyken panel tuşuna ve
        uyku düğmesine basış sayısı, bütün aygıtların adları"""
        with self.lock:
            rep = self.report
            if rep is None:
                return {"panelKeys": None, "panelKeysPressed": None, "panelKeyDevices": None}
            names = "; ".join(d["name"] + ("" if d["ok"] else " (dokunulmaz: " + d["why"] + ")") for d in rep)
            return {
                "panelKeys": sum(1 for d in rep if d["ok"] and d["why"] != "klavye"),
                "panelKeysPressed": self.pressed if self.day == time.strftime("%Y-%m-%d") else 0,
                "panelKeyDevices": names[:200] or None,
            }
