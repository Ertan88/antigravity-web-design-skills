"""Tahtanın kapanış ve açılış izi: "kapatıldı mı, kilit hizmeti mi durduruldu" ayrımı (docs/tahta-kilidi.md, 6h).

- Hizmet kapanırken nedenini (sistem kapanıyor, yeniden başlıyor, paket kuruluyor, yalnızca hizmet durduruldu) diske
  yazar ve internet varsa hemen bildirir.
- Hizmet dakikada bir "yaşıyorum" izi bırakır (açılış kimliğiyle). Açılışta temiz kapanış kaydı yoksa bu izden
  elektrik kesintisi (yeni açılış) ya da hizmetin çöküp yeniden açılması (aynı açılış) anlaşılır.
- Bekçi (systemd zamanlayıcısı, dakikada bir) durdurulan ya da devre dışı bırakılan hizmeti yeniden açar ve günlüğüne
  yazar; hizmet bu günlüğü okuyup sunucuya iletir.

Olaylar bağlantı yokken diskte bekler; tahta bağlanınca gönderilir. Root yetkisiyle her şey atlatılabilir; bu yapı
yalnızca iz bırakır.
"""

import json
import os
import time

MAX_PENDING = 300


def stamp(t=None):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() if t is None else t))


def boot_id():
    try:
        with open("/proc/sys/kernel/random/boot_id", "r") as f:
            return f.read().strip()
    except OSError:
        return None


def dpkg_running(proc="/proc"):
    """Paket kurulumu sürüyor mu (güncellemede hizmet yeniden başlar; bu kurcalama sayılmaz)"""
    try:
        pids = [p for p in os.listdir(proc) if p.isdigit()]
    except OSError:
        return False
    for p in pids:
        try:
            with open(os.path.join(proc, p, "comm"), "r") as f:
                comm = f.read().strip()
            if comm in ("dpkg", "apt-get", "apt"):
                return True
            if comm == "unattended-upgr" and not _shutdown_helper(proc, p):
                return True
        except OSError:
            continue
    return False


def _shutdown_helper(proc, pid):
    """unattended-upgrades paketinin kapanış yardımcısı (unattended-upgrade-shutdown) güncelleme olmasa da sürekli
    çalışır ve adı da "unattended-upgr" görünür: kurulum sayılmaz (sayılırsa tahta hep "güncelleme kuruluyor" der)"""
    try:
        with open(os.path.join(proc, pid, "cmdline"), "rb") as f:
            return b"unattended-upgrade-shutdown" in f.read()
    except OSError:
        return False


def stop_reason(system_state, jobs_text, packaging, own=None):
    """Hizmet kapanırken neden: own (programın kendisi başlattıysa) > sistem kapanışı > paket kurulumu > elle durdurma.

    system_state: `systemctl is-system-running` çıktısı; jobs_text: `systemctl list-jobs` çıktısı.
    """
    if own:
        return own
    jobs_text = jobs_text or ""
    # Sistem kapanırken: durum "stopping" ya da kuyrukta kapanma hedefi (durum sorgusu yanıt vermese de)
    if (system_state or "").strip() == "stopping" or any(t in jobs_text for t in ("poweroff.target", "halt.target", "reboot.target", "kexec.target")):
        return "reboot" if "reboot.target" in jobs_text or "kexec.target" in jobs_text else "off"
    if packaging:
        return "update"
    return "service"


def stop_event(reason, is_open, now=None):
    """Kapanışta gönderilen olay; kendiliğinden kapanma (dersler bitti) ayrıca kaydedildiği için olay üretmez"""
    at = stamp(now)
    if reason == "off":
        return {"action": "power-off", "at": at}
    if reason == "reboot":
        return {"action": "power-off", "at": at, "note": "yeniden başlatıldı"}
    if reason == "reboot-remote":
        return {"action": "power-off", "at": at, "note": "panelden yeniden başlatıldı"}
    if reason == "reboot-update":
        return {"action": "power-off", "at": at, "note": "Pardus güncellemesinden sonra yeniden başlatıldı"}
    if reason == "service":
        return {"action": "service-stop", "at": at, "note": "tahta açıkken" if is_open else "tahta kilitliyken"}
    return None


def start_events(rec, alive, cur_boot, version, now, uptime):
    """Açılışta geriye dönük olaylar.

    rec: önceki temiz kapanışın kaydı {"boot", "version", "reason", "at"} ya da None
    alive: son "yaşıyorum" izi {"boot", "at"} ya da None (ilk kurulumda ikisi de yok)
    """
    out = []
    boot_at = stamp(now - uptime) if uptime is not None else stamp(now)
    if rec:
        if rec.get("boot") != cur_boot:
            out.append({"action": "power-on", "at": boot_at})
        if rec.get("version") and rec.get("version") != version:
            out.append({"action": "update", "at": stamp(now), "note": "{} → {}".format(rec["version"], version)})
        return out
    if alive and alive.get("at"):
        if alive.get("boot") == cur_boot:
            out.append({"action": "service-crash", "at": alive["at"], "note": "kendiliğinden yeniden açıldı"})
        else:
            out.append({"action": "power-lost", "at": alive["at"], "note": "elektrik kesilmiş ya da açma düğmesine basılı tutulmuş olabilir"})
            out.append({"action": "power-on", "at": boot_at})
    return out


WATCHDOG_NOTES = {
    "stopped": "durdurulan kilit hizmetini yeniden açtı",
    "failed": "çöküp duran kilit hizmetini yeniden açtı",
    "disabled": "devre dışı bırakılan kilit hizmetini yeniden etkinleştirdi",
    "masked": "engellenen kilit hizmetinin engelini kaldırdı",
}


def read_watchdog(path):
    """Bekçinin günlüğü (satır başına {"at", "what"}): okunup silinir"""
    tmp = path + ".okunuyor"
    try:
        os.replace(path, tmp)
    except OSError:
        return []
    out = []
    try:
        with open(tmp, "r", encoding="utf-8") as f:
            for line in f:
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                for what in str(e.get("what", "")).split(","):
                    note = WATCHDOG_NOTES.get(what.strip())
                    if note and isinstance(e.get("at"), str):
                        out.append({"action": "watchdog", "at": e["at"][:40], "note": note})
    except OSError:
        pass
    finally:
        try:
            os.unlink(tmp)
        except OSError:
            pass
    return out[-50:]


def trim(events):
    """Uzun süre bağlantısız kalan tahtada en eski olaylar düşer (disk dolmasın)"""
    return events[-MAX_PENDING:]


XORG_CONF = "/etc/X11/xorg.conf.d/90-okulyayin-tahta.conf"
GRUB_CFG = "/boot/grub/grub.cfg"


def security_checks(xorg=XORG_CONF, grub=GRUB_CFG):
    """İlk kurulum listesindeki kendiliğinden denetlenen adımlar. vtLock: konsola geçiş (Ctrl+Alt+F1…) kapalı;
    grubPassword: açılış menüsü şifreli (menüden kurtarma kipine geçilip kilit atlatılamaz). Dosya okunamazsa
    o adım gönderilmez, sunucu "bilinmiyor" gösterir."""
    out = {}
    try:
        with open(xorg, encoding="utf-8") as f:
            text = f.read()
        out["vtLock"] = '"DontVTSwitch" "true"' in text
    except FileNotFoundError:
        out["vtLock"] = False
    except OSError:
        pass
    try:
        with open(grub, encoding="utf-8", errors="replace") as f:
            text = f.read()
        out["grubPassword"] = "password_pbkdf2" in text or "\npassword " in text
    except FileNotFoundError:
        out["grubPassword"] = False
    except OSError:
        pass
    return out
