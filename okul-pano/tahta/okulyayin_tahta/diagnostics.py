"""Arıza bildirilince tahtanın kendi testi: dokunmatik, ekran, ses, disk ve servis bilgisi.

Yalnızca donanım durumu okunur; kişisel veri, dosya adı ya da ekran görüntüsü alınmaz. Her denetim bağımsızdır:
okunamayan değer None döner (sunucu onu "bilinmiyor" sayar, arıza diye yorumlamaz).
"""

import glob
import re
import shutil
import time


def _read(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return None


def count_touch(devices_text):
    """/proc/bus/input/devices içindeki dokunmatik aygıt sayısı (dokunmatik çerçeve ve kalem)"""
    if devices_text is None:
        return None
    n = 0
    for block in devices_text.split("\n\n"):
        name = ""
        abs_bits = 0
        for line in block.splitlines():
            if line.startswith("N: Name="):
                name = line.split("=", 1)[1].strip().strip('"').lower()
            elif line.startswith("B: ABS="):
                try:
                    abs_bits = int(line.split("=", 1)[1].split()[-1], 16)
                except ValueError:
                    abs_bits = 0
        # ABS_MT_POSITION_X (0x35) çok noktalı dokunma; adında touch/pen geçen ve mutlak konum veren aygıt
        multitouch = bool(abs_bits & (1 << 0x35))
        if multitouch or (abs_bits & 1 and any(k in name for k in ("touch", "pen", "stylus", "digitizer"))):
            n += 1
    return n


def count_displays(statuses):
    """/sys/class/drm/*/status değerlerinden bağlı ekran sayısı"""
    vals = [s.strip() for s in statuses if s is not None]
    if not vals:
        return None
    return sum(1 for s in vals if s == "connected")


def count_audio(cards_text):
    """/proc/asound/cards içindeki ses kartı sayısı"""
    if cards_text is None:
        return None
    if "no soundcards" in cards_text:
        return 0
    return sum(1 for line in cards_text.splitlines() if re.match(r"\s*\d+\s+\[", line))


def disk_free_pct(path="/"):
    try:
        du = shutil.disk_usage(path)
        return round(du.free * 100.0 / du.total, 1) if du.total else None
    except OSError:
        return None


def uptime_sec():
    raw = _read("/proc/uptime")
    try:
        return int(float(raw.split()[0])) if raw else None
    except (ValueError, IndexError):
        return None


def _dmi(name):
    raw = _read("/sys/class/dmi/id/" + name)
    v = (raw or "").strip()
    # Üreticinin doldurmadığı alanlar
    if not v or v.lower() in ("to be filled by o.e.m.", "default string", "none", "not specified", "system serial number"):
        return None
    return v[:120]


def device(os_name, version):
    """Servis için: model ve seri numarası (seri numarası yalnızca root okuyabilir; hizmet root çalışır)"""
    vendor, product = _dmi("sys_vendor") or _dmi("board_vendor"), _dmi("product_name") or _dmi("board_name")
    model = " ".join(x for x in (vendor, product) if x) or None
    return {"model": model, "serial": _dmi("product_serial") or _dmi("board_serial"), "os": (os_name or None) and os_name[:120], "version": version}


def checks(latency_ms, clock_offset_sec, muted):
    return {
        "touch": count_touch(_read("/proc/bus/input/devices")),
        "displays": count_displays([_read(p) for p in glob.glob("/sys/class/drm/*/status")]),
        "audio": count_audio(_read("/proc/asound/cards")),
        "muted": muted,
        "latencyMs": latency_ms,
        "diskFreePct": disk_free_pct(),
        "clockOffsetSec": clock_offset_sec,
        "uptimeSec": uptime_sec(),
    }


def timed(fn):
    """fn() süresi (ms); hata olursa None"""
    t = time.monotonic()
    try:
        fn()
    except Exception:
        return None
    return round((time.monotonic() - t) * 1000)

