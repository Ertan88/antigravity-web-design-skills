"""Arka plan hizmeti (root, systemd): eşleştirme, günün planı, sunucuyla canlı bağlantı, kilit durumu, kilit ekranıyla
yerel soket üzerinden konuşma, durum bildirimi, güncelleme.

Gizli bilgiler (tahta anahtarı, karekod sırrı) yalnızca bu hizmettedir (/var/lib/okulyayin-tahta, 0600). Kilit ekranı
(kullanıcı oturumu) karekod metnini ve ekran bilgisini soketten ister; internetsiz kodu da buraya gönderir.
"""

import hashlib
import json
import os
import platform
import pwd
import random
import re
import shutil
import signal
import socket
import socketserver
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

from . import VERSION, crypto, desktop, diagnostics, grub, jobs, lifecycle, netcheck, outbox, panelkeys, planner, updater

CONFIG_PATH = os.environ.get("OYT_CONFIG", "/etc/okulyayin-tahta/config.json")
STATE_DIR = os.environ.get("OYT_STATE_DIR", "/var/lib/okulyayin-tahta")
RUN_DIR = os.environ.get("OYT_RUN_DIR", "/run/okulyayin-tahta")
SOCKET_PATH = os.path.join(RUN_DIR, "ui.sock")
# Gelen dosyalar: kilit ekranı (oturum kullanıcısı) okuyabilsin diye gizli bilgilerin klasöründen ayrı
FILES_DIR = os.environ.get("OYT_FILES_DIR", "/var/lib/okulyayin-tahta-dosyalar")
# Tahtada açılabilen türler (sunucudakiyle aynı); başka uzantılı dosya indirilmez
FILE_EXTS = {"pdf", "png", "jpg", "jpeg", "gif", "webp", "ppt", "pptx", "pps", "ppsx", "odp", "doc", "docx", "odt", "xls", "xlsx", "ods", "txt", "mp4", "webm", "mov", "mp3", "m4a", "ogg", "wav"}
DEFAULT_SERVER = "@@SERVER@@"
# Okul kurulum anahtarı (okulyayin-tahta-baglan yazar); bağlanınca silinir
ENROLL_PATH = os.environ.get("OYT_ENROLL", "/etc/okulyayin-tahta/enroll.key")
LOGO_DIR = os.environ.get("OYT_LOGO_DIR", "/var/lib/okulyayin-tahta-logo")
# Kapanış ve açılış izi (lifecycle.py): gönderilmeyi bekleyen olaylar, son temiz kapanış, "yaşıyorum" izi, bekçi günlüğü
EVENTS_PATH = os.path.join(STATE_DIR, "events.json")
# Pardus güncellemeleri: {"pending": bekleyen sayı, "checkedAt": son sayım, "due": {iş kimliği: başlama anı}, "reboot": bool}
OS_UPDATE_PATH = os.path.join(STATE_DIR, "os-update.json")
STOP_PATH = os.path.join(STATE_DIR, "stop.json")
ALIVE_PATH = os.path.join(STATE_DIR, "alive.json")
WATCHDOG_LOG = os.path.join(STATE_DIR, "bekci.jsonl")
WATCHDOG_TIMER = "okulyayin-tahta-bekci.timer"

MAX_TRIES = 5
OFFLINE_GRACE_SEC = 20  # akış bu süreden kısa koparsa kilit ekranında "İnternet bağlantısı yok" yazmaz
TRY_LOCK_SEC = 300


def log(*a):
    print("[okulyayin-tahta]", *a, flush=True)


def uptime_sec():
    """Bilgisayar ne zamandır açık (hizmet ders ortasında yeniden başlarsa açık oturum silinmesin diye)"""
    try:
        with open("/proc/uptime", "r") as f:
            return float(f.read().split()[0])
    except (OSError, ValueError, IndexError):
        return 1e9


def load_json(path, default):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def save_json(path, data, mode=0o600):
    tmp = path + ".tmp"
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    os.chmod(tmp, mode)
    os.replace(tmp, path)


def iso_to_unix(s):
    # "2026-12-02T07:10:00.000Z" (Python 3.7'de fromisoformat "Z" kabul etmez)
    from datetime import datetime, timezone

    s = s.replace("Z", "+00:00")
    if "." in s:
        head, rest = s.split(".", 1)
        tz = rest[rest.find("+") :] if "+" in rest else rest[rest.find("-") :]
        s = head + tz
    return datetime.fromisoformat(s).astimezone(timezone.utc).timestamp()


class Agent:
    def __init__(self):
        cfg = load_json(CONFIG_PATH, {})
        server = cfg.get("server") or DEFAULT_SERVER
        self.server = server.rstrip("/")
        self.state_path = os.path.join(STATE_DIR, "state.json")
        self.state = load_json(self.state_path, {})
        self.plan = load_json(os.path.join(STATE_DIR, "plan.json"), None)
        self.grub_want = False  # son uygulanan açılış menüsü şifresi isteği (False: henüz plan gelmedi)
        self.lock = threading.RLock()
        self.unlocked_until = None
        self.lesson_end = None
        # Tahta yeni açıldıysa (kapatılıp açıldı) sunucu "açık" dese de kilitli başlar
        self.boot_lock = uptime_sec() < 600
        # Sınav sayacı (zamanlar unix): yeniden başlatmada kaybolmasın diye diskte de tutulur
        self.exam = self.parse_exam(load_json(os.path.join(STATE_DIR, "exam.json"), None))
        self.inbox = load_json(os.path.join(STATE_DIR, "inbox.json"), [])  # indirilmiş, öğretmenin henüz görmediği dosyalar
        # Bugün telefondan dosya gönderenler (gönderen izi -> gün): kutu kapatılsa da "Telefona gönder" görünür kalır
        self.senders = {f.get("who"): f.get("day") for f in self.inbox if f.get("who")}
        self.files_lock = threading.Lock()
        self.files_again = False  # indirme sürerken yeni dosya haberi geldi
        self.pending = {}  # indirilmekte olanlar: id -> {"name", "by", "size", "got"}
        self.update_state = None  # son güncelleme denetimi: {"state", "latest", "at"} (panelde tahta tahta görünür)
        self.locked_since = time.time()  # kapanma: dersler bittikten sonra en az 5 dk kilitli kalmalı
        self.shutdown_at = None  # kapanmaya geri sayım (kilit ekranında yazar)
        self.powering_off = False
        # Oturum temizliği: son açanın izi, o günden beri kullanıldı mı; kilit ekranı programı istek kimliğini görünce temizler
        self.session = load_json(os.path.join(STATE_DIR, "session.json"), {})
        self.clean_id = self.session.get("cleanId")
        if self.session.get("dirty") and (self.plan or {}).get("cleanSessions", True) and uptime_sec() < 600:
            # Yeniden açılışta: önceki günün (ya da kapanmadan önceki) oturumu temizlenir
            self.request_clean("açılış", {"who": None, "dirty": False})
        self.unlock_admin = False  # son açan idare mi (USB "her zaman engelle"de idare açınca serbest)
        self.usb_blocked = None  # USB bellek şu an engelli mi (değişince uygulanır)
        self.panel_keys = panelkeys.PanelKeys(log)  # ön panel tuşları, uyku düğmesi, klavye: kilitliyken kapatılır
        self.notice = None  # idareden anons: {"text", "full", "by", "until"}
        self.offset = 0.0  # sunucu saati - yerel saat (arıza testi ve panelde "saat farkı")
        # Tahtanın kendi saati: sunucu saatine monoton sayaçla bağlanır. Pardus saati internetten düzeltince (ileri ya da
        # geri atlama) tahta kilitlenme anını kaydırmaz; sunucu "kilitlenmedi" sanmaz. Plan gelene kadar sistem saati.
        self.mono_base = time.time() - time.monotonic()
        # Hazırlıktan bu açılışta gösterilenler (dosya kimliği ve bağlantı adresi): durum bildirimindeki yedek yeniden
        # göstermez; öğretmen kartı kapattıysa geri gelmez
        self.prep_seen = set()
        self.muted = None  # ses kapalı mı (kilit ekranından)
        self.pairing = None
        self.net_error = None  # eşleşmeden önce sunucuya ulaşılamazsa nedeni (ekranda yazar)
        self.clock_fixed_at = 0.0
        self.online = False
        self.ever_online = False
        self.offline_since = None  # akış koptuğu an (kısa kopmalarda "İnternet bağlantısı yok" hemen çıkmaz)
        self.tries = []
        # Bağlanmamış tahtada "Masaüstüne dön" (yönetici şifresiyle, bir sonraki açılışa kadar)
        self.desktop = desktop.Gate(os.path.join(RUN_DIR, "masaustu"))
        # Sunucuya gönderilmeyi bekleyen olaylar: bağlantı yokken ve yeniden başlatmada kaybolmasın diye diskte
        self.events = load_json(EVENTS_PATH, [])
        if not isinstance(self.events, list):
            self.events = []
        self.own_stop = None  # kapanışı program başlattıysa nedeni ("auto", "reboot-remote")
        self.last_ui = 0.0
        self.started_at = time.monotonic()
        # Tahtadan telefona dosya: açıldığı an (bu derste kaydedilenler), açan biliniyor mu (internetsiz kodda bilinmez)
        self.opened_at = None
        self.opened_known = False
        self.opened_by = None  # açan öğretmenin adı ("Tahta açık" kartında)
        # Tahtayı açanın izi (telefondan açılışta): "Telefona gönder" yalnızca o kişi tahtaya dosya gönderdiyse görünür
        self.opened_who = None
        self.outbox_state = None  # {"total", "done", "error", "busy", "at"}
        # Kilit ekranının bildirdiği ses çalma durumu (açık tahtada güncelleme bunun bitmesini bekler)
        self.playing = False
        self.playing_at = 0.0
        # Telefondan gelen site adresi (tahta açıkken tarayıcıda açılır): {"id", "url", "by", "until"}
        self.link = None
        # İdareden çağrı (tahta açıkken sağ altta kart; 2 dakika): {"id", "title", "text", "until"}
        self.call = None
        # Bu ders için hazırlananlar (öğretmen telefondan önceden ekledi): {"files": {id: ad}, "links": [{"url", "name"}]}
        self.prep = None
        # Toplu kurulum: panelden yeni iş gelince uyanır
        self.jobs_wake = threading.Event()
        self.os_update = load_json(OS_UPDATE_PATH, {}) or {}
        # Kurulum sürerken hizmet yeniden başladıysa yarıda kalan "güncelleniyor" göstergesi silinir
        self.os_update.pop("running", None)
        self.os_update.pop("progress", None)
        # Bilgisayar kapanıp açıldıysa güncelleme uygulanmıştır: "yeniden başlatma bekliyor" kalmaz
        if planner.os_reboot_done(self.os_update, lifecycle.boot_id(), time.time() - uptime_sec()):
            log("Pardus güncellemesi bilgisayar yeniden açılınca uygulanmış; yeniden başlatma beklenmiyor")
            self.os_update.pop("reboot", None)
            self.os_update.pop("rebootBoot", None)
            try:
                save_json(OS_UPDATE_PATH, self.os_update)
            except OSError as e:
                log("güncelleme durumu kaydedilemedi:", e)
        self.qr = None
        self.stop = False

    # ---------- HTTP ----------

    def request(self, method, path, body=None, headers=None, timeout=15):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        h = {"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "okulyayin-tahta/" + VERSION}
        if self.state.get("token"):
            h["Authorization"] = "Bearer " + self.state["token"]
        h.update(headers or {})
        req = urllib.request.Request(self.server + path, data=data, method=method, headers=h)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return r.status, (json.loads(raw.decode("utf-8")) if raw else None)

    @staticmethod
    def parse_exam(e):
        if not e or not e.get("until") or not e.get("startedAt"):
            return None
        try:
            return {"title": e.get("title"), "note": e.get("note"), "by": e.get("by"), "startedAt": iso_to_unix(e["startedAt"]), "until": iso_to_unix(e["until"])}
        except (ValueError, TypeError):
            return None

    def set_exam(self, raw):
        exam = self.parse_exam(raw)
        with self.lock:
            if exam == self.exam:
                return
            self.exam = exam
            save_json(os.path.join(STATE_DIR, "exam.json"), raw if exam else None, 0o644)
        log("sınav:", "başladı ya da değişti" if exam else "bitti")

    # ---------- Gelen dosyalar ----------

    def save_inbox(self):
        save_json(os.path.join(STATE_DIR, "inbox.json"), self.inbox)

    def fetch_files(self):
        """Bekleyen dosyaları indirir; indirileni sunucuya bildirir (sunucu kopyasını siler). Dosya listesi gelir
        gelmez kutu görünür (indirme yüzdesiyle); büyük dosyada öğretmen 10-15 saniye boş beklemez."""
        if not self.state.get("token"):
            return
        if not self.files_lock.acquire(blocking=False):
            self.files_again = True
            return
        try:
            while True:
                self.files_again = False
                self._fetch_files_once()
                if not self.files_again:
                    break
        finally:
            self.files_lock.release()

    def _fetch_files_once(self):
        try:
            _, rows = self.request("GET", "/api/board/files")
        except Exception as e:
            log("dosyalar alınamadı:", e)
            return
        todo = []
        known = {f.get("id") for f in self.inbox}
        # Sunucuda artık olmayan (süresi dolmuş, silinmiş) yarım indirmeler kutudan kalkar
        listed = {str(f.get("id", "")) for f in rows or []}
        with self.lock:
            for fid in [k for k in self.pending if k not in listed]:
                self.pending.pop(fid, None)
        for f in rows or []:
            name = os.path.basename(str(f.get("name", ""))).strip()
            ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
            fid = str(f.get("id", ""))
            if not fid or ext not in FILE_EXTS or name.startswith(".") or fid in known:
                continue
            todo.append((fid, name, f))
            with self.lock:
                self.pending[fid] = {"name": name, "by": f.get("by"), "who": f.get("who"), "size": f.get("size"), "got": 0, "waiting": False}
        for fid, name, f in todo:
            try:
                folder = os.path.join(FILES_DIR, fid)
                os.makedirs(folder, exist_ok=True)
                os.chmod(folder, 0o755)
                path = os.path.join(folder, name)
                req = urllib.request.Request(self.server + "/api/board/files/" + fid, headers={"Authorization": "Bearer " + self.state["token"], "User-Agent": "okulyayin-tahta/" + VERSION})
                # Bağlantı koparsa 20 saniyede anlaşılır (beş dakika takılı kalmaz)
                with urllib.request.urlopen(req, timeout=20) as r, open(path + ".part", "wb") as out:
                    while True:
                        chunk = r.read(256 * 1024)
                        if not chunk:
                            break
                        out.write(chunk)
                        self.pending[fid]["got"] += len(chunk)
                os.chmod(path + ".part", 0o644)
                os.replace(path + ".part", path)
                self.request("POST", "/api/board/files/" + fid + "/received", {})
                with self.lock:
                    self.inbox.append({"id": fid, "name": name, "path": path, "by": f.get("by"), "who": f.get("who"), "size": f.get("size"), "day": time.strftime("%Y-%m-%d")})
                    if f.get("who"):
                        self.senders[f.get("who")] = time.strftime("%Y-%m-%d")
                    self.save_inbox()
                    self.pending.pop(fid, None)
                log("dosya geldi:", name)
            except Exception as e:
                # Kutuda "bağlantı bekleniyor" olarak kalır; kısa süre sonra baştan yeniden denenir
                with self.lock:
                    if fid in self.pending:
                        self.pending[fid]["got"] = 0
                        self.pending[fid]["waiting"] = True
                log("dosya alınamadı, yeniden denenecek:", name, e)
                self.retry_files_later()

    def opener_sent_file(self):
        """Tahtayı açan öğretmen bugün telefondan bu tahtaya dosya gönderdi mi (inen ya da inmekte olan)"""
        who = self.opened_who
        if not who:
            return False
        with self.lock:
            return self.senders.get(who) == time.strftime("%Y-%m-%d") or any(p.get("who") == who for p in self.pending.values())

    def retry_files_later(self, delay=15):
        """Yarım kalan indirme: bağlantı gelince (ya da kısa süre sonra) yeniden denenir"""
        if getattr(self, "files_retry", False):
            return
        self.files_retry = True

        def run():
            time.sleep(delay)
            self.files_retry = False
            if not self.stop and self.state.get("token"):
                self.fetch_files()

        threading.Thread(target=run, daemon=True).start()

    def file_rows(self, include_prep=False):
        """Kutuda gösterilecekler: önce inenler, sonra inmekte olanlar (yüzdeyle). Ders hazırlığının dosyaları kendi
        kartında gösterilir, dosya kutusunda çıkmaz."""
        with self.lock:
            skip = set() if include_prep or not self.prep else set(self.prep["files"])
            done = [{"id": f["id"], "name": f["name"], "path": f["path"], "by": f.get("by"), "size": f.get("size")} for f in self.inbox]
            busy = [
                {"id": fid, "name": p["name"], "path": None, "by": p.get("by"), "size": p.get("size"), "percent": min(99, int(p["got"] * 100 / p["size"])) if p.get("size") else None, "waiting": bool(p.get("waiting"))}
                for fid, p in self.pending.items()
            ]
        return [f for f in done + busy if f["id"] not in skip]

    def clean_files(self):
        """Gelen dosyalar gün sonunda silinir (ertesi derse kalmaz)"""
        today = time.strftime("%Y-%m-%d")
        with self.lock:
            self.inbox = [f for f in self.inbox if f.get("day") == today]
            self.save_inbox()
        try:
            for fid in os.listdir(FILES_DIR):
                p = os.path.join(FILES_DIR, fid)
                if time.strftime("%Y-%m-%d", time.localtime(os.path.getmtime(p))) != today:
                    shutil.rmtree(p, ignore_errors=True)
        except OSError:
            pass

    def ack_file(self, fid):
        with self.lock:
            self.inbox = [f for f in self.inbox if f.get("id") != fid]
            self.save_inbox()
        return {"ok": True}

    def forget_key(self, why):
        log("anahtar geçersiz:", why)
        with self.lock:
            self.state = {}
            save_json(self.state_path, self.state)
            self.plan = None
            self.unlocked_until = None

    # ---------- Eşleştirme ----------

    def try_enroll(self):
        """Kurulum anahtarı varsa okula kendiliğinden bağlanır ("adı verilmedi"; idare okutarak sınıfını seçer)"""
        try:
            with open(ENROLL_PATH, "r", encoding="utf-8") as f:
                key = f.read().strip()
        except OSError:
            return False
        if not key:
            return False
        try:
            _, r = self.request("POST", "/api/board/enroll", {"key": key, "hostname": platform.node()[:60]})
        except urllib.error.HTTPError as e:
            log("kurulum anahtarı kabul edilmedi:", e.code)
            if e.code in (400, 401):
                os.remove(ENROLL_PATH)
            return False
        except Exception as e:
            log("kurulum anahtarı gönderilemedi:", e)
            return False
        with self.lock:
            self.state = {"token": r["token"], "secret": r["secret"], "boardId": r["boardId"]}
            self.desktop.clear()
            save_json(self.state_path, self.state)
            self.pairing = None
        try:
            os.remove(ENROLL_PATH)
        except OSError:
            pass
        log("kurulum anahtarıyla bağlandı:", r["boardId"])
        return True

    def pair_loop(self):
        while not self.stop and not self.state.get("token"):
            if self.try_enroll():
                return
            try:
                if not self.pairing or time.time() > self.pairing["expires"] - 30:
                    _, p = self.request("POST", "/api/board/pairings", {})
                    self.pairing = {"id": p["id"], "code": p["code"], "poll": p["pollSecret"], "expires": iso_to_unix(p["expiresAt"])}
                    log("eşleştirme kodu:", p["code"])
                _, r = self.request("GET", "/api/board/pairings/" + self.pairing["id"], headers={"x-poll-secret": self.pairing["poll"]})
                self.net_error = None
                if r and r.get("status") == "paired":
                    with self.lock:
                        self.state = {"token": r["token"], "secret": r["secret"], "boardId": r["boardId"]}
                        self.desktop.clear()
                        save_json(self.state_path, self.state)
                        self.pairing = None
                    log("eşleşti:", r["boardId"])
                    return
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    self.pairing = None
                else:
                    self.net_error = netcheck.classify(e)
                    log("eşleştirme bekliyor:", e)
            except Exception as e:  # ağ yok: tekrar dener
                self.net_error = netcheck.classify(e)
                log("eşleştirme bekliyor:", e)
                if self.net_error in ("clock", "cert"):
                    self.fix_clock()
            time.sleep(3)

    def fix_clock(self):
        """Güvenli bağlantı saat yüzünden kurulamadı: doğru saat sunucunun şifresiz yanıtından alınır (10 dakikada bir
        denenir; 5 dakikadan az kaymışsa saate dokunulmaz)"""
        if time.time() - self.clock_fixed_at < 600 and self.clock_fixed_at > 0:
            return False
        self.clock_fixed_at = time.time()
        ts = netcheck.server_time(self.server)
        if not netcheck.needs_fix(ts, time.time()):
            return False
        if os.environ.get("OYT_NO_POWEROFF"):
            return False
        old = time.time()
        if netcheck.set_clock(ts):
            log("saat düzeltildi: {:+.0f} sn".format(ts - old))
            self.clock_fixed_at = time.time()
            return True
        return False

    # ---------- Plan ve canlı bağlantı ----------

    def fetch_plan(self):
        try:
            _, plan = self.request("GET", "/api/board/plan")
        except urllib.error.HTTPError as e:
            if e.code == 401:
                self.forget_key("plan")
            return False
        except Exception as e:
            log("plan alınamadı:", e)
            if netcheck.classify(e) == "clock":
                self.fix_clock()
            return False
        with self.lock:
            server_now = iso_to_unix(plan["serverTime"])
            self.offset = server_now - time.time()
            self.mono_base = server_now - time.monotonic()
            self.plan = plan
            save_json(os.path.join(STATE_DIR, "plan.json"), plan, 0o644)
            lk = plan.get("lock")
            boot = self.boot_lock and bool(lk)
            self.boot_lock = False
            if boot:
                lk = None
            self.unlocked_until = iso_to_unix(lk["unlockedUntil"]) if lk else None
            self.lesson_end = lk.get("lessonEnd") if lk else None
        if boot:
            log("açılış: tahta açık kalmış, kilitlendi")
            threading.Thread(target=lambda: self.request("POST", "/api/board/lock", {}), daemon=True).start()
        self.set_exam(plan.get("exam"))
        threading.Thread(target=self.fetch_logo, args=((plan.get("school") or {}).get("logoUrl"),), daemon=True).start()
        threading.Thread(target=self.fetch_lock_image, args=(planner.lock_bg(plan.get("lockBg"))["imageUrl"],), daemon=True).start()
        threading.Thread(target=self.fetch_pano_images, args=(planner.pano_image_urls(plan),), daemon=True).start()
        if "grub" in plan:
            self.sync_grub(plan.get("grub"))
        if plan.get("remove"):
            threading.Thread(target=self.uninstall, args=("panelden",), daemon=True).start()
        return True

    def sync_grub(self, want):
        """Açılış menüsü şifresi (okulun panelden belirlediği GRUB özeti): değişince kurulur ya da kaldırılır.
        Aynı istek bir kez denenir (update-grub ağır iştir; hata olursa hizmet yeniden başlayınca tekrar denenir)."""
        with self.lock:
            if self.grub_want == (want or None):
                return
            self.grub_want = want or None
        if grub.sync_action(want) is None:
            return

        def run():
            try:
                act = grub.sync(want)
                if act:
                    log("açılış menüsü şifresi:", "kuruldu" if act == "apply" else "kaldırıldı")
                    self.post_status()
            except Exception as e:
                log("açılış menüsü şifresi kurulamadı:", e)

        threading.Thread(target=run, daemon=True).start()

    def fetch_logo(self, url):
        """Okulun panoya yüklediği logo: kilit ekranının sol üstünde (yoksa okul simgesi)"""
        self.fetch_image(url, "logo", "kaynak", 5)

    def fetch_lock_image(self, url):
        """Kilit ekranı arka plan görseli (okulun yüklediği): bir kez iner, değişince yenilenir"""
        self.fetch_image(url, "kilit", "kilit-kaynak", 11)

    def fetch_pano_images(self, urls):
        """Kilit ekranındaki duyuru görselleri (tasarım C): adresin özeti dosya adıdır; artık kullanılmayanlar silinir.
        İnternet yokken son inenler gösterilir."""
        folder = os.path.join(LOGO_DIR, "duyuru")
        try:
            os.makedirs(folder, exist_ok=True)
            os.chmod(folder, 0o755)
        except OSError as e:
            log("duyuru görselleri klasörü:", e)
            return
        keep = set()
        for url in urls:
            name = hashlib.sha256(url.encode("utf-8")).hexdigest()[:20]
            keep.add(name)
            path = os.path.join(folder, name)
            if os.path.exists(path):
                continue
            try:
                full = url if url.startswith("http") else self.server + url
                req = urllib.request.Request(full, headers={"User-Agent": "okulyayin-tahta/" + VERSION})
                with urllib.request.urlopen(req, timeout=30) as r:
                    data = r.read(8 * 1024 * 1024)
                with open(path + ".part", "wb") as out:
                    out.write(data)
                os.chmod(path + ".part", 0o644)
                os.replace(path + ".part", path)
            except Exception as e:
                log("duyuru görseli alınamadı:", e)
        for f in os.listdir(folder):
            if f.split(".")[0] not in keep:
                try:
                    os.remove(os.path.join(folder, f))
                except OSError:
                    pass

    def pano_images(self, plan):
        """İnmiş duyuru görselleri: adres → dosya yolu"""
        folder = os.path.join(LOGO_DIR, "duyuru")
        out = {}
        for url in planner.pano_image_urls(plan):
            path = os.path.join(folder, hashlib.sha256(url.encode("utf-8")).hexdigest()[:20])
            if os.path.exists(path):
                out[url] = path
        return out

    def fetch_image(self, url, name, mark_name, max_mb):
        path = os.path.join(LOGO_DIR, name)
        mark = os.path.join(LOGO_DIR, mark_name)
        try:
            os.makedirs(LOGO_DIR, exist_ok=True)
            os.chmod(LOGO_DIR, 0o755)
            if not url:
                for p in (path, mark):
                    if os.path.exists(p):
                        os.remove(p)
                return
            full = url if url.startswith("http") else self.server + url
            try:
                with open(mark, encoding="utf-8") as f:
                    if f.read() == full and os.path.exists(path):
                        return
            except OSError:
                pass
            req = urllib.request.Request(full, headers={"User-Agent": "okulyayin-tahta/" + VERSION})
            with urllib.request.urlopen(req, timeout=30) as r:
                data = r.read(max_mb * 1024 * 1024)
            with open(path + ".part", "wb") as out:
                out.write(data)
            os.chmod(path + ".part", 0o644)
            os.replace(path + ".part", path)
            with open(mark, "w", encoding="utf-8") as f:
                f.write(full)
        except Exception as e:
            log(name, "alınamadı:", e)

    def uninstall(self, why):
        """Programı tahtadan kaldırır: önce sunucuya bildirir (internet varsa), sonra paketi siler"""
        if getattr(self, "removing", False):
            return
        self.removing = True
        log("program kaldırılıyor:", why)
        try:
            self.request("POST", "/api/board/removed", {})
        except Exception:
            pass
        cmd = ["apt-get", "purge", "-y", "okulyayin-tahta"]
        if shutil.which("systemd-run"):
            cmd = ["systemd-run", "--unit=okulyayin-tahta-kaldir", "--collect", "--quiet", "--setenv=DEBIAN_FRONTEND=noninteractive"] + cmd
        subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)

    def stream_loop(self):
        while not self.stop:
            if not self.state.get("token"):
                self.pair_loop()
                continue
            if not self.fetch_plan():
                self.set_online(False)
                time.sleep(10)
                continue
            threading.Thread(target=self.fetch_files, daemon=True).start()
            threading.Thread(target=self.ensure_audio, daemon=True).start()
            try:
                url = self.server + "/api/board/stream?token=" + self.state["token"]
                req = urllib.request.Request(url, headers={"Accept": "text/event-stream", "User-Agent": "okulyayin-tahta/" + VERSION})
                with urllib.request.urlopen(req, timeout=60) as r:
                    self.set_online(True)
                    event = None
                    for raw in r:
                        line = raw.decode("utf-8").rstrip("\n")
                        if line.startswith("event:"):
                            event = line[6:].strip()
                        elif line.startswith("data:") and event:
                            self.on_event(event, json.loads(line[5:].strip() or "null"))
                            event = None
                        if self.stop:
                            break
            except urllib.error.HTTPError as e:
                if e.code == 401:
                    self.forget_key("akış")
            except Exception as e:
                log("bağlantı koptu:", e)
            self.set_online(False)
            # Kısa kopmada hemen yeniden bağlanır (uyarı payı içinde kalır)
            time.sleep(2)

    def ensure_audio(self):
        """Sesli anons için eksik ses paketleri internet gelince kurulur (günde en çok bir kez denenir)"""
        if time.time() - getattr(self, "audio_tried", 0) < 86400 or not shutil.which("apt-get"):
            return
        self.audio_tried = time.time()
        try:
            if updater.audio_missing():
                log("ses paketleri eksik, kuruluyor")
                updater.install_audio()
        except Exception as e:
            log("ses paketleri kurulamadı:", e)

    def set_online(self, value):
        if value:
            self.ever_online = True
            self.offline_since = None
        elif self.online or self.offline_since is None:
            self.offline_since = time.time()
        self.online = value

    def online_view(self):
        """Ekranda gösterilen bağlantı durumu: akış 20 saniyeden kısa kopup yeniden bağlanırsa "bağlantı yok" yazmaz"""
        if self.online:
            return True
        return self.offline_since is not None and self.ever_online and time.time() - self.offline_since < OFFLINE_GRACE_SEC

    def show_notice(self, data):
        voice = self.fetch_voice(str(data["voice"])) if data.get("voice") else None
        with self.lock:
            self.notice = {
                "id": "{:.3f}".format(time.time()),
                "text": str(data.get("text", ""))[:140],
                "full": bool(data.get("full")),
                "by": data.get("by"),
                "until": self.now() + min(120, int(data.get("seconds") or 20)),
                "voice": voice,
                "beep": bool(data.get("beep")),
            }
        log("anons:", "tam ekran" if self.notice["full"] else "bant")

    def on_event(self, event, data):
        if event == "unlock":
            with self.lock:
                was_open = planner.is_unlocked(self.unlocked_until, self.now())
                self.unlocked_until = iso_to_unix(data["until"])
                self.lesson_end = data.get("lessonEnd")
                self.unlock_admin = bool(data.get("admin"))
            # Yeni açılış (süre uzatma değil): açanın izi gelir; başka biri açtıysa önceki oturum temizlenir
            if not was_open:
                with self.lock:
                    self.opened_at = self.now()
                    self.opened_known = bool(data.get("who"))
                    self.opened_who = data.get("who") or None
                    self.opened_by = str(data["by"])[:80] if data.get("by") else None
                    self.outbox_state = None
            if not was_open and "who" in data:
                self.after_unlock(data.get("who"))
            log("açıldı:", data.get("until"))
        elif event == "lock":
            with self.lock:
                self.unlocked_until = None
                self.link = None
                self.prep = None
                self.prep_seen = set()
                self.call = None
            if data and data.get("reason") == "key":
                self.forget_key("panelden yenilendi")
            log("kilitlendi")
        elif event == "notice":
            # Ses dosyası ayrı iş parçacığında iner: akış okuması beklemez
            threading.Thread(target=self.show_notice, args=(data,), daemon=True).start()
        elif event == "remove":
            threading.Thread(target=self.uninstall, args=("panelden",), daemon=True).start()
        elif event == "file":
            threading.Thread(target=self.fetch_files, daemon=True).start()
        elif event == "link":
            self.set_link(data or {})
        elif event == "exam":
            self.set_exam((data or {}).get("exam"))
        elif event == "plan":
            threading.Thread(target=self.fetch_plan, daemon=True).start()
        elif event == "update":
            threading.Thread(target=self.check_update, args=(True,), daemon=True).start()
        elif event == "jobs":
            self.jobs_wake.set()
        elif event == "pkgcheck":
            threading.Thread(target=self.package_check, args=(data or {},), daemon=True).start()
        elif event == "prep":
            self.set_prep(data or {})
        elif event == "call":
            self.set_call(data or {})
        elif event == "diagnose":
            threading.Thread(target=self.diagnose, args=(str((data or {}).get("faultId", ""))[:40],), daemon=True).start()
        elif event == "restart":
            threading.Thread(target=self.restart, daemon=True).start()
        elif event == "shutdown":
            threading.Thread(target=self.remote_off, args=(data or {},), daemon=True).start()

    def diagnose(self, fault_id):
        """Arıza bildirildi: tahta kendini test eder, sonucu arızanın yanına yazar (servis bilgisi dahil)"""
        if not fault_id:
            return
        latency = diagnostics.timed(lambda: self.request("GET", "/api/health", timeout=10))
        with self.lock:
            muted = self.muted
        checks = diagnostics.checks(latency, round(self.offset, 1), muted)
        checks.update(self.panel_keys.view())
        body = {"faultId": fault_id, "checks": checks, "device": diagnostics.device(self.os_name(), VERSION)}
        try:
            self.request("POST", "/api/board/diagnosis", body)
            log("arıza testi gönderildi")
        except Exception as e:
            log("arıza testi gönderilemedi:", e)

    def restart(self):
        """Panelden yeniden başlatma: yalnızca kilitliyken (ders sürerken açık tahta kapanmaz)"""
        if self.is_open():
            log("yeniden başlatma yapılmadı: tahta açık")
            return
        log("panelden yeniden başlatılıyor")
        if os.environ.get("OYT_NO_POWEROFF"):
            return
        self.own_stop = "reboot-remote"
        subprocess.run(["systemctl", "reboot"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def remote_off(self, data):
        """Uzaktan kapatma (0.30.0): tahtayı açan öğretmen ya da idare telefondan veya panelden kapatır. Sonuç olay
        olarak hemen bildirilir; sunucu "kapandı"yı ancak bu bildirim gelince yazar. Uzaktan yeniden açılamaz."""
        plan = self.plan or {}
        with self.lock:
            os_running = bool(self.os_update.get("running"))
        updating = os_running or lifecycle.dpkg_running() or (self.update_state or {}).get("state") == "installing"
        why = planner.remote_off_refusal(bool(data.get("bulk")), self.is_open(), self.in_exam(), bool(plan.get("emergency")), updating)
        stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        if why or self.powering_off:
            self.add_event({"action": "remote-off-refused", "at": stamp, "note": why or "tahta zaten kapanıyor"})
            self.post_status()
            log("uzaktan kapatma yapılmadı:", why or "zaten kapanıyor")
            return
        self.powering_off = True
        by = str(data.get("by") or "")[:80]
        self.add_event({"action": "remote-off", "at": stamp, "note": by or None})
        self.post_status()
        log("uzaktan kapatılıyor")
        if os.environ.get("OYT_NO_POWEROFF"):
            self.powering_off = False
            return
        self.own_stop = "auto"
        subprocess.run(["systemctl", "poweroff"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def set_audio(self, msg):
        """Kilit ekranı (oturum kullanıcısı) sesin kapalı olup olmadığını (arıza testi) ve ses çalıp çalmadığını
        (açık tahtada güncelleme beklenir) bildirir"""
        with self.lock:
            if "muted" in msg:
                self.muted = msg["muted"] if isinstance(msg["muted"], bool) else None
            if "playing" in msg:
                self.playing = msg["playing"] is True
                self.playing_at = time.time()
        return {"ok": True}

    def set_link(self, data):
        """Telefondan gelen site: yalnızca tahta açıkken ve http/https ise; bir dakika içinde açılmazsa düşer"""
        url = planner.safe_link(data.get("url"))
        now = self.now()
        with self.lock:
            if not url or not planner.is_unlocked(self.unlocked_until, now):
                log("bağlantı alınmadı:", "tahta kilitli" if url else "geçersiz adres")
                return
            self.link = {"id": str(data.get("id", ""))[:40], "url": url, "by": (str(data["by"])[:80] if data.get("by") else None), "until": now + 60}
        log("bağlantı geldi")

    def set_prep(self, data, only_new=False):
        """Dersin öğretmeni tahtayı açtı ve bu derse önceden içerik eklemişti: tek kartta gösterilir. Kart açıkken yeni
        içerik gelirse (ders sırasında eklenen) karta eklenir. Dosyalar "Gelen dosyalar" içinde dersin adıyla açılan
        klasöre kaydedilir."""
        files = {str(f.get("id", ""))[:40]: str(f.get("name", ""))[:160] for f in (data.get("files") or []) if f.get("id")}
        folder = planner.safe_folder(data.get("folder"))
        links = []
        for l in data.get("links") or []:
            url = planner.safe_link(l.get("url"))
            if url:
                links.append({"url": url, "name": str(l.get("name") or url)[:120]})
        with self.lock:
            if only_new:
                files = {k: v for k, v in files.items() if k not in self.prep_seen}
                links = [l for l in links if l["url"] not in self.prep_seen]
                if not files and not links:
                    return
            self.prep_seen.update(files)
            self.prep_seen.update(l["url"] for l in links)
            if files or links:
                old = self.prep or {"files": {}, "links": [], "folders": {}}
                old["files"].update(files)
                old.setdefault("folders", {}).update({fid: folder for fid in files} if folder else {})
                old["links"] += [l for l in links if l["url"] not in {x["url"] for x in old["links"]}]
                self.prep = old
        log("ders hazırlığı geldi:", len(files), "dosya,", len(links), "bağlantı")

    def prep_view(self):
        """Kartta: dosyalar (inmişse yolu, inmiyorsa yüzdesi) ve bağlantılar"""
        with self.lock:
            if not self.prep:
                return None
            rows = {f["id"]: f for f in self.file_rows(include_prep=True)}
            folders = self.prep.get("folders") or {}
            files = [dict(rows.get(fid) or {"id": fid, "name": name, "path": None}, kind="file", folder=folders.get(fid)) for fid, name in self.prep["files"].items()]
            return {"items": files + [{"kind": "link", "url": l["url"], "name": l["name"]} for l in self.prep["links"]]}

    def prep_done(self):
        with self.lock:
            self.prep = None
        return {"ok": True}

    def set_call(self, data):
        """İdareden çağrı: yalnızca tahta açıkken; 2 dakika içinde "Gördüm"e dokunulmazsa kart kalkar"""
        now = self.now()
        with self.lock:
            if not planner.is_unlocked(self.unlocked_until, now):
                return
            self.call = {"id": str(data.get("id", ""))[:40], "title": str(data.get("title") or "İdareden çağrı")[:40], "text": str(data.get("text") or "")[:160], "until": now + 120}
        log("idareden çağrı geldi")

    def ack_call(self, cid):
        """"Gördüm": sunucuya bildirilir (internet yoksa kart yine kalkar)"""
        with self.lock:
            if not self.call or self.call["id"] != cid:
                return {"ok": True}
            self.call = None
        threading.Thread(target=self._post_seen, args=(cid,), daemon=True).start()
        return {"ok": True}

    def _post_seen(self, cid):
        try:
            self.request("POST", "/api/board/calls/{}/seen".format(cid), {})
        except Exception as e:
            log("çağrı görüldü bildirilemedi:", e)

    def lock_bg_view(self, plan):
        """Kilit ekranı arka planı: görsel henüz inmediyse tema rengi (teal)"""
        bg = planner.lock_bg(plan.get("lockBg"))
        img = os.path.join(LOGO_DIR, "kilit")
        if bg["theme"] == "image":
            return {"theme": "image", "image": img, "dim": bg["dim"]} if os.path.exists(img) else {"theme": "teal", "image": None, "dim": bg["dim"]}
        return {"theme": bg["theme"], "image": None, "dim": bg["dim"]}

    def ack_link(self, lid):
        with self.lock:
            if self.link and self.link["id"] == lid:
                self.link = None
        return {"ok": True}

    # ---------- Durum ve güncelleme ----------

    def health(self):
        h = {}
        try:
            du = shutil.disk_usage("/")
            h["diskFreeGb"] = round(du.free / 1e9, 1)
        except OSError:
            pass
        h["clockOffsetSec"] = round(self.offset, 1)
        # Kısa yeniden başlatmalar (kilit ekranı 10-20 sn içinde kendiliğinden açılır) sorun sayılmaz. Hizmet yeni
        # başladıysa (açılış, güncelleme) ve kilit ekranı henüz bağlanmadıysa ya da kimse oturum açmadıysa (giriş ekranı)
        # durum bilinmiyor: gönderilmez, yanlış "kilit ekranı çalışmıyor" bildirimi gitmez.
        alive = time.time() - self.last_ui < 90
        if alive or (time.monotonic() - self.started_at > 300 and self.has_graphical_session()):
            h["uiAlive"] = alive
        if self.update_state:
            h["update"] = self.update_state
        # İlk kurulum listesi: konsola geçiş kapalı mı, GRUB şifreli mi (okunamıyorsa gönderilmez: "bilinmiyor")
        h.update(lifecycle.security_checks())
        return h

    def os_name(self):
        try:
            with open("/etc/os-release", encoding="utf-8") as f:
                for line in f:
                    if line.startswith("PRETTY_NAME="):
                        return line.split("=", 1)[1].strip().strip('"')
        except OSError:
            pass
        return platform.platform()

    def has_graphical_session(self):
        """Etkin bir masaüstü oturumu var mı (giriş ekranında kilit ekranı programı çalışmaz)"""
        if not shutil.which("loginctl"):
            return True
        try:
            out = subprocess.run(["loginctl", "list-sessions", "--no-legend"], stdout=subprocess.PIPE, universal_newlines=True, timeout=5).stdout
            for line in out.splitlines():
                sid = line.split()[0]
                props = subprocess.run(["loginctl", "show-session", sid, "-p", "Type", "-p", "Active", "-p", "Class"], stdout=subprocess.PIPE, universal_newlines=True, timeout=5).stdout
                p = dict(x.split("=", 1) for x in props.splitlines() if "=" in x)
                if p.get("Active") == "yes" and p.get("Type") in ("x11", "wayland") and p.get("Class") == "user":
                    return True
        except Exception:
            return True
        return False

    def ensure_ui(self):
        """Kilit ekranı kapatılmışsa (ör. görev yöneticisinden) etkin oturumda yeniden açılır"""
        if time.time() - self.last_ui < 20 or not shutil.which("loginctl"):
            return
        try:
            out = subprocess.run(["loginctl", "list-sessions", "--no-legend"], stdout=subprocess.PIPE, universal_newlines=True, timeout=5).stdout
            for line in out.splitlines():
                sid = line.split()[0]
                props = subprocess.run(["loginctl", "show-session", sid, "-p", "Type", "-p", "Active", "-p", "Name", "-p", "Display"], stdout=subprocess.PIPE, universal_newlines=True, timeout=5).stdout
                p = dict(x.split("=", 1) for x in props.splitlines() if "=" in x)
                if p.get("Active") == "yes" and p.get("Type") in ("x11", "wayland") and p.get("Name"):
                    user = p["Name"]
                    home = os.path.expanduser("~" + user)
                    env = ["DISPLAY=" + (p.get("Display") or ":0"), "XAUTHORITY=" + os.path.join(home, ".Xauthority")]
                    # Ses sunucusu (PulseAudio / PipeWire) oturumun klasöründedir; verilmezse anons ve ses denemesi çalmaz
                    try:
                        run = "/run/user/{}".format(pwd.getpwnam(user).pw_uid)
                        if os.path.isdir(run):
                            env += ["XDG_RUNTIME_DIR=" + run, "DBUS_SESSION_BUS_ADDRESS=unix:path=" + run + "/bus"]
                    except KeyError:
                        pass
                    subprocess.Popen(["runuser", "-u", user, "--", "env"] + env + ["/usr/bin/okulyayin-tahta-kilit"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
                    # İlk açılış (kurulumdan hemen sonra) kurcalama sayılmaz
                    if self.last_ui > 0:
                        with self.lock:
                            self.add_event({"action": "tamper", "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "note": "kilit ekranı kapatılmıştı, yeniden açıldı"})
                    self.last_ui = time.time()
                    log("kilit ekranı yeniden açıldı:", user)
                    return
        except Exception as e:
            log("kilit ekranı açılamadı:", e)

    def watch_loop(self):
        # Kurulumdan hemen sonra da kilit ekranı açılır (yeniden başlatma gerekmez)
        time.sleep(8)
        n = 0
        while not self.stop:
            if not self.is_open():
                self.ensure_ui()
            if n % 6 == 0:
                self.guard_watchdog()
            n += 1
            time.sleep(10)

    def plan_loop(self):
        """Gün değişince ve kaçan bildirimlere karşı plan 10 dakikada bir yenilenir"""
        while not self.stop:
            time.sleep(600)
            self.clean_files()
            if self.state.get("token") and self.online:
                self.fetch_plan()
                self.fetch_files()

    def add_event(self, e):
        with self.lock:
            self.events = lifecycle.trim(self.events + [e])
            self.save_events()

    def save_events(self):
        try:
            save_json(EVENTS_PATH, self.events)
        except OSError as e:
            log("olaylar kaydedilemedi:", e)

    def post_status(self, timeout=15):
        if not self.state.get("token"):
            return False
        # Sunucu bir bildirimde en çok 50 olay alır; birikenler sonraki bildirimlerde gider
        with self.lock:
            events, self.events = self.events[:50], self.events[50:]
        try:
            _, r = self.request("POST", "/api/board/status", {"version": VERSION, "os": self.os_name(), "health": self.health(), "locked": not self.is_open(), "until": self.until_iso(), "events": events, "osUpdates": self.os_update_view()}, timeout=timeout)
        except Exception:
            with self.lock:
                self.events = events + self.events
            return False
        if events:
            with self.lock:
                self.save_events()
        self.catch_up(r)
        return True

    def catch_up(self, r):
        """Canlı bağlantının kaçırdıkları (0.29.0): sunucu bekleyen dosya sayısını ve açık dersin hazırlığını durum
        bildiriminin yanıtında da verir. İnmemiş dosya varsa indirilir; hazırlıktan gösterilmemiş olan karta eklenir."""
        if not isinstance(r, dict):
            return
        with self.lock:
            busy = bool(self.pending)
        if (r.get("files") or 0) > 0 and not busy:
            threading.Thread(target=self.fetch_files, daemon=True).start()
        if r.get("prep") and self.is_open():
            self.set_prep(r["prep"], only_new=True)

    def status_loop(self):
        """Dakikada bir ve kilit durumu ya da kilit ekranının sağlığı değişince hemen: sunucu "kilitlenmedi" ve
        "kilit ekranı çalışmıyor" sorunlarını buna göre görür ve idareye bildirir"""
        last, last_key = 0.0, None
        while not self.stop:
            key = (self.is_open(), time.time() - self.last_ui < 90)
            if key != last_key or time.time() - last >= 60:
                self.mark_alive()
                for e in lifecycle.read_watchdog(WATCHDOG_LOG):
                    self.add_event(e)
                # Birikmiş olay varsa (uzun süre bağlantısız kaldıysa) arka arkaya gönderilir
                while self.post_status() and len(self.events) and not self.stop:
                    time.sleep(1)
                last, last_key = time.time(), key
            time.sleep(5)

    # ---------- Kapanış ve açılış izi, bekçi ----------

    def mark_alive(self):
        """Dakikada bir "yaşıyorum" izi: temiz kapanış kaydı yoksa açılışta elektrik kesintisi ya da çökme buradan anlaşılır"""
        try:
            save_json(ALIVE_PATH, {"boot": lifecycle.boot_id(), "at": lifecycle.stamp()})
        except OSError:
            pass

    def on_start(self):
        """Önceki kapanışın geriye dönük olayları (yeni açılış, güncelleme, elektrik kesintisi, çökme)"""
        rec = load_json(STOP_PATH, None)
        alive = load_json(ALIVE_PATH, None)
        for path in (STOP_PATH,):
            try:
                os.unlink(path)
            except OSError:
                pass
        for e in lifecycle.start_events(rec, alive, lifecycle.boot_id(), VERSION, time.time(), uptime_sec() if os.path.exists("/proc/uptime") else None):
            self.add_event(e)
        for e in lifecycle.read_watchdog(WATCHDOG_LOG):
            self.add_event(e)
        self.mark_alive()

    def on_stop(self):
        """Hizmet kapanırken (SIGTERM): nedeni diske yazılır ve internet varsa hemen bildirilir"""
        state, jobs_text = "", ""
        if shutil.which("systemctl"):
            try:
                state = subprocess.run(["systemctl", "is-system-running"], stdout=subprocess.PIPE, universal_newlines=True, timeout=3).stdout
                jobs_text = subprocess.run(["systemctl", "list-jobs", "--no-legend"], stdout=subprocess.PIPE, universal_newlines=True, timeout=3).stdout
            except Exception:
                pass
        reason = lifecycle.stop_reason(state, jobs_text, lifecycle.dpkg_running(), self.own_stop)
        e = lifecycle.stop_event(reason, self.is_open())
        try:
            save_json(STOP_PATH, {"boot": lifecycle.boot_id(), "version": VERSION, "reason": reason, "at": lifecycle.stamp()})
        except OSError:
            pass
        log("kapanıyor:", reason)
        if e:
            self.add_event(e)
            self.post_status(timeout=4)

    def guard_watchdog(self):
        """Bekçi zamanlayıcısı durdurulmuşsa yeniden açılır (hizmet ile bekçi birbirini korur)"""
        if not shutil.which("systemctl") or not os.path.exists("/lib/systemd/system/" + WATCHDOG_TIMER):
            return
        # Kurulumdan ve güncellemeden hemen sonra (paket bekçiyi henüz açmamış olabilir) ve paket kurulurken bakılmaz
        if time.monotonic() - self.started_at < 120 or lifecycle.dpkg_running():
            return
        try:
            active = subprocess.run(["systemctl", "is-active", "--quiet", WATCHDOG_TIMER], timeout=5).returncode == 0
            if active:
                return
            subprocess.run(["systemctl", "unmask", WATCHDOG_TIMER], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
            subprocess.run(["systemctl", "enable", "--now", WATCHDOG_TIMER], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
            self.add_event({"action": "watchdog", "at": lifecycle.stamp(), "note": "durdurulan bekçi yeniden açıldı"})
            log("bekçi yeniden açıldı")
        except Exception as e:
            log("bekçi denetlenemedi:", e)

    def check_update(self, force=False):
        plan = self.plan or {}
        upd = plan.get("update")
        if not upd:
            return
        sec = planner.school_seconds(self.now(), plan.get("utcOffsetMin", 180))
        st = planner.bell_status(plan.get("periods"), sec)
        # Açık tahtada, sınavda ve acil durumda kurulmaz; dersin ilk ve teneffüsün son 5 dakikasında da beklenir
        stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        if not self.update_ok(st, plan, allow_open=True):
            # Panelden "Şimdi güncelle" denince neden beklediği görünsün
            if force:
                self.update_state = {"state": "waiting", "at": stamp}
                self.post_status()
            return
        last = {"at": 0.0, "pct": -1}

        def progress(state, pct, version):
            # Panelde ilerleme çubuğu: indirme yüzdesi en çok 3 saniyede bir, kurulumun başlaması hemen bildirilir
            self.update_state = {"state": state, "latest": version, "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), **({"pct": pct} if pct is not None else {})}
            now = time.monotonic()
            if state == "downloading" and (now - last["at"] < 3 or pct == last["pct"]) and pct not in (0, 100):
                return
            last["at"], last["pct"] = now, pct
            try:
                self.post_status(timeout=5)
            except Exception as e:
                log("ilerleme bildirilemedi:", e)

        try:
            installed, latest = updater.check_and_install(upd["manifestUrl"], VERSION, STATE_DIR, log, progress)
            self.update_state = {"state": "installing" if installed else "latest", "latest": latest, "at": stamp}
        except Exception as e:
            log("güncelleme olmadı:", e)
            self.update_state = {"state": "failed", "error": str(e)[:120], "at": stamp}
        if force or (self.update_state or {}).get("state") == "installing":
            self.post_status()

    def update_ok(self, st, plan, allow_open=False):
        """Kurulum için uygun an mı. Sınav, acil durum ve bilgisayar açıldıktan sonraki ilk 10 dakika beklenir. Tahta
        programı güncellemesi açık tahtada da kurulur (allow_open): açılalı 10 dakika olmuşsa, ses çalmıyorsa ve dosya
        aktarılmıyorsa; kilit ekranı açık kalır. Başka programların kurulumu yalnızca kilitli tahtada yapılır."""
        busy = self.in_exam() or bool(plan.get("emergency")) or uptime_sec() < planner.BOOT_UPDATE_MIN_SEC
        open_ = self.is_open()
        if self.lock_off():
            # Kilidi olmayan tahta ders dışında kilitliymiş gibi güncellenir (derste kurulum yapılmaz)
            open_ = st.get("kind") == "lesson"
        safe = False
        if open_ and allow_open:
            now = self.now()
            with self.lock:
                opened = self.opened_at
                playing = bool(self.playing) and time.time() - self.playing_at < 60
                transferring = self.files_lock.locked() or bool((self.outbox_state or {}).get("busy"))
            safe = planner.open_update_safe(now - opened if opened else None, playing, transferring)
        return planner.update_allowed(st, open_, busy, safe)

    def update_loop(self):
        # Açılıştan 2 dakika sonra, sonra 10 dakikada bir (kapalıyken yayımlanan sürüm açılınca alınır). Panelden
        # "Şimdi güncelle" denmiş ve tahta açık olduğu için bekliyorsa dakikada bir bakılır: kilitlenince hemen kurulur.
        time.sleep(120)
        while not self.stop:
            self.check_update(force=(self.update_state or {}).get("state") == "waiting")
            time.sleep(60 if (self.update_state or {}).get("state") == "waiting" else 600)

    def run_jobs(self):
        """Bekleyen kurulumları yapar: güncellemeyle aynı koşul (kilitli, sınav ve acil durum yok, ders dışında)"""
        plan = self.plan or {}
        if not self.state.get("token") or not plan:
            return
        sec = planner.school_seconds(self.now(), plan.get("utcOffsetMin", 180))
        st = planner.bell_status(plan.get("periods"), sec)
        if not self.update_ok(st, plan):
            return "blocked"
        try:
            _, rows = self.request("GET", "/api/board/jobs")
        except Exception as e:
            log("kurulumlar alınamadı:", e)
            return
        waiting = False
        for job in rows or []:
            if self.is_open():
                return
            try:
                if job.get("kind") == "deb":
                    p = job.get("params") or {}
                    path = self.fetch_deb(str(p.get("debId", ""))[:40], str(p.get("sha256", ""))[:64])
                    try:
                        jobs.install_deb(path)
                    finally:
                        try:
                            os.remove(path)
                        except OSError:
                            pass
                elif job.get("kind") == "osupdate":
                    r = self.run_os_update(job, st, plan)
                    if r is None:
                        waiting = True
                        continue
                    result = {"ok": True, "detail": r}
                    self.report_job(job, result)
                    if r.get("reboot"):
                        # Tahta açılınca bir kez "Pardus güncellemesi kuruldu" bildirimi
                        self.save_os_update(reboot=True, noticed=False, rebootBoot=lifecycle.boot_id())
                    continue
                else:
                    jobs.run(job.get("kind"), job.get("params"))
                result = {"ok": True}
                log("kurulum yapıldı:", job.get("kind"))
            except jobs.JobError as e:
                result = {"ok": False, "error": str(e)[:200]}
                log("kurulum olmadı:", job.get("kind"), e)
            except Exception as e:
                result = {"ok": False, "error": "Beklenmeyen hata."}
                log("kurulum olmadı:", job.get("kind"), e)
            self.report_job(job, result)
        return "blocked" if waiting else None

    def report_job(self, job, result):
        try:
            self.request("POST", "/api/board/jobs/{}/result".format(job.get("id")), result)
        except Exception as e:
            log("kurulum sonucu gönderilemedi:", e)

    # ---------- Pardus güncellemeleri ----------

    def save_os_update(self, **changes):
        with self.lock:
            self.os_update = dict(self.os_update, **changes)
            data = dict(self.os_update)
        try:
            save_json(OS_UPDATE_PATH, data)
        except OSError as e:
            log("güncelleme durumu kaydedilemedi:", e)

    def os_update_view(self):
        """Panelde tahta kartındaki "N güncelleme" hapı; sayılmadıysa None"""
        with self.lock:
            u = self.os_update
            if u.get("pending") is None:
                return None
            return {"pending": u.get("pending"), "checkedAt": u.get("checkedAt"), "reboot": bool(u.get("reboot"))}

    def run_os_update(self, job, st, plan):
        """Pardus güncellemesi. Uygun an değilse ya da dağıtma için beklenen süre dolmadıysa None (sonra yeniden
        bakılır). Deneme tahtasına gönderilen iş beklemeden başlar."""
        busy = self.in_exam() or bool(plan.get("emergency")) or uptime_sec() < planner.BOOT_UPDATE_MIN_SEC
        if not planner.os_update_allowed(st, self.is_open(), busy):
            return None
        jid = str(job.get("id", ""))
        params = job.get("params") or {}
        if not params.get("pilot"):
            due = dict(self.os_update.get("due") or {})
            if jid not in due:
                due = {jid: time.time() + random.uniform(0, planner.OS_UPDATE_SPREAD_SEC)}
                self.save_os_update(due=due)
            if time.time() < due[jid]:
                return None
        log("Pardus güncellemesi başlıyor")
        started = time.time()
        # Kilit ekranında "Pardus güncelleniyor · %40" hapı (yüzde yalnızca bellekte; diske yazılmaz)
        with self.lock:
            self.os_update["running"] = True
            self.os_update["progress"] = 0

        def progress(pct):
            with self.lock:
                self.os_update["progress"] = pct

        try:
            r = jobs.os_upgrade(progress)
        finally:
            with self.lock:
                self.os_update.pop("running", None)
                self.os_update.pop("progress", None)
        r["minutes"] = max(1, round((time.time() - started) / 60))
        self.save_os_update(due={}, pending=0, checkedAt=lifecycle.stamp())
        log("Pardus güncellemesi bitti:", r)
        threading.Thread(target=self.post_status, daemon=True).start()
        return r

    def os_reboot_loop(self):
        """Güncellemeden sonra yeniden başlatma bekliyorsa dakikada bir uygun an aranır (kurulum listesinden ayrı:
        sunucuya ulaşılamasa da kısa teneffüs kaçırılmasın)"""
        time.sleep(240)
        while not self.stop:
            plan = self.plan or {}
            if plan and self.os_update.get("reboot"):
                try:
                    self.maybe_os_reboot(plan)
                except Exception as e:
                    log("yeniden başlatma denetlenemedi:", e)
            time.sleep(60)

    def maybe_os_reboot(self, plan):
        if not self.os_update.get("reboot") or self.powering_off:
            return
        sec = planner.school_seconds(self.now(), plan.get("utcOffsetMin", 180))
        st = planner.bell_status(plan.get("periods"), sec)
        busy = self.in_exam() or bool(plan.get("emergency")) or uptime_sec() < planner.BOOT_UPDATE_MIN_SEC
        if not planner.os_reboot_allowed(st, self.is_open(), busy, self.lock_off()):
            return
        log("Pardus güncellemesinden sonra yeniden başlatılıyor")
        self.os_reboot()

    def os_reboot(self):
        self.save_os_update(reboot=False, rebootBoot=None)
        if os.environ.get("OYT_NO_POWEROFF"):
            return
        self.own_stop = "reboot-update"
        subprocess.run(["systemctl", "reboot"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def os_lock_view(self):
        """Kilit ekranının sol altındaki hap: güncelleme sürüyor (yüzdeyle) ya da yeniden başlatma bekliyor"""
        with self.lock:
            return planner.os_update_chip(self.os_update)

    def os_notice_ack(self):
        """Açık tahtadaki "Pardus güncellemesi kuruldu" bildirimi kapandı ("Sonra" ya da süre doldu)"""
        self.save_os_update(noticed=True)
        return {"ok": True}

    def os_reboot_now(self):
        """Açık tahtada öğretmen "Şimdi yeniden başlat"ı basılı tuttu. Yalnızca yeniden başlatma bekliyorsa ve tahta
        açıksa (kilit ekranından ya da başka bir yerden istenemez); sınav ve acil durumda yapılmaz."""
        plan = self.plan or {}
        if not self.os_update.get("reboot") or not self.is_open() or self.in_exam() or plan.get("emergency"):
            return {"error": "Şu an yeniden başlatılamaz."}
        log("Pardus güncellemesinden sonra öğretmen yeniden başlattı")
        threading.Thread(target=self.os_reboot, daemon=True).start()
        return {"ok": True}

    def os_count_loop(self):
        """Bekleyen Pardus güncellemesi sayısı: günde bir, kilitli ve ders dışındayken (panelde tahta kartında hap)"""
        time.sleep(600)
        while not self.stop:
            last = self.os_update.get("countedAt") or 0
            plan = self.plan or {}
            if self.state.get("token") and plan and time.time() - last > 86400:
                sec = planner.school_seconds(self.now(), plan.get("utcOffsetMin", 180))
                st = planner.bell_status(plan.get("periods"), sec)
                busy = self.in_exam() or bool(plan.get("emergency"))
                if planner.os_update_allowed(st, self.is_open(), busy):
                    n = jobs.pending_os_updates()
                    if n is not None:
                        self.save_os_update(pending=n, checkedAt=lifecycle.stamp(), countedAt=time.time())
                        self.post_status()
                    else:
                        self.save_os_update(countedAt=time.time() - 86400 + 3 * 3600)
            time.sleep(1800)

    def package_check(self, data):
        """Panelde "Dene": paket kurulmadan ya da kaldırılmadan sonucu bildirilir (apt-get -s)"""
        cid = str(data.get("id", ""))[:40]
        if not cid:
            return
        path = None
        try:
            if data.get("action") == "deb":
                path = self.fetch_deb(str(data.get("debId", ""))[:40], str(data.get("sha256", ""))[:64])
                result = jobs.inspect_deb(path)
            else:
                result = jobs.check(str(data.get("pkg", ""))[:64], str(data.get("action", "")))
        except jobs.JobError as e:
            result = {"error": str(e)[:200]}
        except Exception as e:
            log("paket denemesi olmadı:", e)
            result = {"error": "Deneme yapılamadı."}
        finally:
            if path:
                try:
                    os.remove(path)
                except OSError:
                    pass
        try:
            self.request("POST", "/api/board/pkgcheck/" + cid, result, timeout=20)
        except Exception as e:
            log("paket denemesi gönderilemedi:", e)

    def fetch_deb(self, deb_id, sha256):
        """.deb dosyasını indirir ve SHA-256 ile denetler (yolda değiştirilmişse kurulmaz); yalnızca root okur"""
        if not re.match(r"^[0-9a-f-]{36}$", deb_id) or not re.match(r"^[0-9a-f]{64}$", sha256):
            raise jobs.JobError("Dosya bilgisi geçersiz.")
        folder = os.path.join(STATE_DIR, "debs")
        os.makedirs(folder, mode=0o700, exist_ok=True)
        path = os.path.join(folder, deb_id + ".deb")
        req = urllib.request.Request(self.server + "/api/board/debs/" + deb_id, headers={"Authorization": "Bearer " + self.state["token"], "User-Agent": "okulyayin-tahta/" + VERSION})
        h = hashlib.sha256()
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                size = int(r.headers.get("Content-Length") or 0)
                free = shutil.disk_usage(folder).free
                if size and free < size * 4:
                    raise jobs.JobError("Diskte yer yok.")
                with open(path + ".part", "wb") as out:
                    while True:
                        chunk = r.read(256 * 1024)
                        if not chunk:
                            break
                        h.update(chunk)
                        out.write(chunk)
        except urllib.error.HTTPError as e:
            raise jobs.JobError("Dosya sunucuda yok. Yeniden yükleyin." if e.code == 404 else "Dosya indirilemedi.")
        except (urllib.error.URLError, OSError, ValueError):
            raise jobs.JobError("Dosya indirilemedi.")
        if h.hexdigest() != sha256:
            try:
                os.remove(path + ".part")
            except OSError:
                pass
            raise jobs.JobError("Dosya yolda bozulmuş ya da değiştirilmiş. Kurulmadı.")
        os.replace(path + ".part", path)
        return path

    def jobs_loop(self):
        # Açılıştan 3 dakika sonra, sonra 10 dakikada bir ya da panelden yeni iş gelince (uygun anı bekler)
        time.sleep(180)
        waiting = False
        while not self.stop:
            woke = self.jobs_wake.is_set()
            self.jobs_wake.clear()
            # Panelden yeni iş geldiyse ve şu an uygun değilse (açık tahta, ders) dakikada bir yeniden bakılır
            waiting = self.run_jobs() == "blocked" and (woke or waiting)
            self.jobs_wake.wait(60 if waiting else 600)

    # ---------- Kilit ----------

    def now(self):
        # OYT_TIME_SHIFT: yalnızca geliştirmede ekran görüntüsü için saati kaydırır
        base = getattr(self, "mono_base", None)
        t = time.monotonic() + base if base is not None else time.time() + self.offset
        return t + float(os.environ.get("OYT_TIME_SHIFT", "0"))

    def in_exam(self):
        with self.lock:
            return planner.exam_active(self.exam, self.now())

    # ---------- Tahtadan telefona dosya ----------

    def upload_file(self, path):
        """Dosyayı tahtayı açan öğretmene gönderir (çok parçalı form)"""
        boundary = "----okulyayin" + os.urandom(12).hex()
        name = os.path.basename(path).replace('"', "'")
        with open(path, "rb") as f:
            content = f.read()
        head = '--{}\r\nContent-Disposition: form-data; name="file"; filename="{}"\r\nContent-Type: application/octet-stream\r\n\r\n'.format(boundary, name).encode("utf-8")
        body = head + content + "\r\n--{}--\r\n".format(boundary).encode("utf-8")
        req = urllib.request.Request(
            self.server + "/api/board/outbox",
            data=body,
            method="POST",
            headers={"Content-Type": "multipart/form-data; boundary=" + boundary, "Authorization": "Bearer " + self.state["token"], "User-Agent": "okulyayin-tahta/" + VERSION},
        )
        with urllib.request.urlopen(req, timeout=120) as r:
            r.read()

    def outbox_send(self, paths):
        """Kilit ekranı programının seçtiği dosyalar: denetlenir, sırayla gönderilir"""
        if not self.is_open() or not self.opened_known:
            return {"ok": False, "message": "Tahta internetsiz kodla açıldığı için dosya telefona gönderilemez."}
        if not self.online:
            return {"ok": False, "message": "Tahta internete bağlı değil."}
        files = [p for p in (outbox.allowed_path(x) for x in (paths or [])[: outbox.MAX_FILES]) if p]
        if not files:
            return {"ok": False, "message": "Gönderilecek dosya seçilmedi."}
        with self.lock:
            if self.outbox_state and self.outbox_state.get("busy"):
                return {"ok": False, "message": "Gönderim sürüyor."}
            self.outbox_state = {"total": len(files), "done": 0, "error": None, "busy": True, "at": time.time()}

        def run():
            for p in files:
                try:
                    self.upload_file(p)
                    with self.lock:
                        self.outbox_state["done"] += 1
                except urllib.error.HTTPError as e:
                    msg = "Gönderilemedi."
                    try:
                        msg = json.loads(e.read().decode("utf-8")).get("message") or msg
                    except Exception:
                        pass
                    with self.lock:
                        self.outbox_state["error"] = msg
                    break
                except Exception:
                    with self.lock:
                        self.outbox_state["error"] = "Gönderilemedi. İnternet bağlantısını denetleyin."
                    break
            with self.lock:
                self.outbox_state["busy"] = False
                self.outbox_state["at"] = time.time()
            log("telefona gönderildi:", self.outbox_state["done"], "/", len(files))

        threading.Thread(target=run, daemon=True).start()
        return {"ok": True}

    # ---------- Oturum temizliği ----------

    def request_clean(self, why, new_session):
        """Kilit ekranı programı yeni istek kimliğini görünce tarayıcı hesaplarını temizler (bir kez)"""
        with self.lock:
            self.clean_id = "{:.3f}".format(time.time())
            self.session = dict(new_session, cleanId=self.clean_id)
            sess = dict(self.session)
        try:
            save_json(os.path.join(STATE_DIR, "session.json"), sess)
        except OSError:
            pass
        log("oturum temizliği:", why)

    def after_unlock(self, who):
        enabled = (self.plan or {}).get("cleanSessions", True)
        with self.lock:
            sess, need = planner.session_after_unlock(self.session, who, enabled)
        if need:
            self.request_clean("başka biri açtı", sess)
        else:
            with self.lock:
                self.session = dict(sess, cleanId=self.clean_id)
                sess = dict(self.session)
            try:
                save_json(os.path.join(STATE_DIR, "session.json"), sess)
            except OSError:
                pass

    def end_of_day_clean(self, now):
        plan = self.plan or {}
        kind = planner.bell_status(plan.get("periods"), planner.school_seconds(now, plan.get("utcOffsetMin", 180)))["kind"]
        with self.lock:
            sess, need = planner.session_end_of_day(self.session, plan.get("cleanSessions", True), kind, self.is_open())
        if need:
            self.request_clean("gün sonu", sess)

    def lock_off(self):
        """Okulun paketinde akıllı tahta kilidi yok (Profesyonel'den Temel'e geçti): tahta kilitlemez, masaüstü açık kalır.
        Paket dönünce plan yeniden gelir ve kilit kendiliğinden başlar."""
        plan = self.plan or {}
        return bool(plan.get("lockOff")) and not plan.get("emergency")

    def until_iso(self):
        """Tahtanın kendi açık kalma süresi (internetsiz kodla ya da tahtadan uzatılınca sunucu bilmez): sunucu süre
        bitmeden "kilitlenmedi" demesin diye bildirilir"""
        with self.lock:
            u = self.unlocked_until
        return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(u)) if u else None

    def is_open(self):
        """Açık: açık kalma süresi sürüyor ve sınav sayacı yok (sınavda tahta dokunmaya kapalıdır)"""
        if self.lock_off():
            return True
        with self.lock:
            now = self.now()
            return planner.is_unlocked(self.unlocked_until, now) and not planner.exam_active(self.exam, now) and not (self.plan or {}).get("emergency")

    def try_code(self, code):
        now = self.now()
        self.tries = [t for t in self.tries if now - t < TRY_LOCK_SEC]
        if len(self.tries) >= MAX_TRIES:
            return {"ok": False, "message": "Çok fazla yanlış kod. 5 dakika sonra tekrar deneyin."}
        secret = self.state.get("secret")
        kind = crypto.verify_offline(secret, code, now) if secret else None
        if kind == "remove":
            with self.lock:
                self.add_event({"action": "tamper", "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now)), "note": "kaldırma koduyla kaldırıldı"})
            threading.Thread(target=self.uninstall, args=("kaldırma kodu",), daemon=True).start()
            return {"ok": True, "message": "Program kaldırılıyor…"}
        until = planner.offline_unlock_until(kind, self.plan or {}, now, (self.plan or {}).get("utcOffsetMin", 180)) if kind else None
        if not until:
            self.tries.append(now)
            if len(self.tries) >= MAX_TRIES:
                with self.lock:
                    self.add_event({"action": "tamper", "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now)), "note": "art arda yanlış kod"})
            msg = "Kod doğru ama teneffüste yalnızca idare kodu geçerli." if kind == "lesson" else "Kod yanlış ya da süresi geçti."
            return {"ok": False, "message": msg}
        with self.lock:
            self.unlocked_until = until
            self.add_event({"action": "offline-unlock", "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now)), "note": "idare kodu" if kind == "admin" else "ders kodu"})
        self.tries = []
        # İnternetsiz kodla açanın kim olduğu bilinmez: önceki oturum temizlenir, dosya telefona gönderilemez
        with self.lock:
            self.opened_at = now
            self.opened_known = False
            self.opened_who = None
            self.opened_by = None
            self.outbox_state = None
        self.after_unlock(None)
        return {"ok": True}

    def to_desktop(self, password):
        """Bağlanmamış tahtada yönetici şifresiyle masaüstüne dönüş (okula bağlı tahtada hiç çalışmaz)"""
        with self.lock:
            paired = bool(self.state.get("token"))
        if paired:
            return {"ok": False, "message": "Tahta okula bağlı. Telefonla açın."}
        r = self.desktop.attempt(password, time.monotonic())
        log("masaüstüne dönüş:", "açıldı" if r.get("ok") else "yanlış şifre")
        return r

    def fetch_voice(self, name):
        """Sesli anons kaydını indirir (kilit ekranı programı çalar)"""
        safe = re.sub(r"[^A-Za-z0-9_.-]", "", name)[:80]
        if not safe:
            return None
        folder = os.path.join(RUN_DIR, "ses")
        try:
            os.makedirs(folder, exist_ok=True)
            os.chmod(folder, 0o755)
            path = os.path.join(folder, safe)
            req = urllib.request.Request(self.server + "/api/board/voice/" + safe, headers={"Authorization": "Bearer " + self.state["token"], "User-Agent": "okulyayin-tahta/" + VERSION})
            with urllib.request.urlopen(req, timeout=20) as r, open(path, "wb") as out:
                shutil.copyfileobj(r, out)
            os.chmod(path, 0o644)
            return path
        except Exception as e:
            log("sesli anons alınamadı:", e)
            return None

    # ---------- USB bellek ----------

    def usb_loop(self):
        """USB bellek (yalnızca depolama sürücüsü; dokunmatik, klavye, fare etkilenmez): okulun seçimine göre kilitliyken
        ya da her zaman engellenir. Durum değişince uygulanır."""
        while not self.stop:
            mode = (self.plan or {}).get("usb") or "locked"
            open_ = self.is_open()
            block = mode == "always" and not (open_ and self.unlock_admin) or mode == "locked" and not open_
            if block != self.usb_blocked:
                try:
                    usb_storage(block)
                    self.usb_blocked = block
                    log("USB bellek", "engellendi" if block else "serbest")
                except Exception as e:
                    log("USB bellek ayarlanamadı:", e)
            time.sleep(5)

    # ---------- Ön panel tuşları ----------

    def panel_keys_loop(self):
        """Ön panel tuşları (ses, parlaklık, kaynak), uyku düğmesi ve klavye: okul kapatmadıysa tahta kilitliyken kapatılır
        (güç düğmesi ve dokunmatik her zaman çalışır). Sınavda kapatılmaz
        (dinleme sınavında ses gerekebilir), bağlanmamış tahtada da kapatılmaz (kurulum). Aygıtlar 30 saniyede bir taranır
        (takılan, çıkarılan aygıt)."""
        pk = self.panel_keys
        # Basışlar ayrı iş parçacığında okunur (ölçüm; ayrılmış aygıtın olayları başka yere gitmez). Hizmet kapanınca
        # aygıtlar da kapanır ve ayırma kendiliğinden kalkar; tuşlar kilitli kalmaz.
        threading.Thread(target=self.panel_keys_reader, daemon=True).start()
        last_scan = 0
        while not self.stop:
            now = time.monotonic()
            if now - last_scan >= 30:
                last_scan = now
                try:
                    pk.rescan()
                except Exception as e:
                    log("ön panel tuşları taranamadı:", e)
            plan = self.plan or {}
            locked = bool(self.plan) and not self.is_open()
            grab = plan.get("panelKeysLock", True) is not False and not self.in_exam()
            # Güç düğmesi yalnızca ders günü içinde (ilk dersten son derse) engellenir: gün sonunda öğretmen tahtayı
            # düğmeyle kapatabilir, unutulan tahta zaten kendini kapatır
            day = planner.bell_status(plan.get("periods"), planner.school_seconds(self.now(), plan.get("utcOffsetMin", 180)))["kind"]
            power = day in ("lesson", "break", "lunch") and not plan.get("emergency")
            try:
                pk.apply(locked, grab, power)
            except Exception as e:
                log("ön panel tuşları ayarlanamadı:", e)
            time.sleep(2)
        pk.release_all()

    def panel_keys_reader(self):
        while not self.stop:
            self.panel_keys.read_once()

    # ---------- Tahtadan kilitle ve uzat ----------

    def lock_now(self):
        """Üstteki "Şimdi kilitle" ve görev çubuğundaki "Kilitle": hemen kilitlenir, sunucuya bildirilir. Bağlanmamış
        tahtada "Masaüstüne dön" ile açılmış masaüstü de kapanır (bağlama ekranına dönülür)."""
        if self.desktop.active():
            self.desktop.clear()
            log("masaüstü kilitlendi, bağlama ekranına dönüldü")
            return {"ok": True}
        with self.lock:
            was_open = self.unlocked_until is not None
            self.unlocked_until = None
            self.lesson_end = None
        if was_open:
            log("tahtadan kilitlendi")

            def tell():
                try:
                    self.request("POST", "/api/board/lock", {})
                except Exception:
                    with self.lock:
                        self.add_event({"action": "auto-lock", "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "note": "tahtadan kilitlendi"})

            threading.Thread(target=tell, daemon=True).start()
        return {"ok": True}

    def extend_now(self):
        """Üstteki "+2 dk": internet varsa sunucu karar verir (aynı kural, kayda düşer), yoksa tahta aynı sınırla uzatır"""
        now = self.now()
        if self.online:
            try:
                _, r = self.request("POST", "/api/board/extend", {})
                if r and r.get("ok"):
                    with self.lock:
                        self.unlocked_until = iso_to_unix(r["until"])
                    return {"ok": True}
                return {"ok": False, "message": (r or {}).get("reason") or "Uzatılamadı."}
            except Exception:
                pass
        with self.lock:
            nxt = planner.extend_target(self.unlocked_until, self.lesson_end, now, (self.plan or {}).get("utcOffsetMin", 180))
            if nxt is None:
                if self.unlocked_until is not None and self.unlocked_until - now > planner.WARN_SEC:
                    return {"ok": False, "message": "Süre uzatma, kilitlenmeye 1 dakika kala açılır."}
                return {"ok": False, "message": "En çok dersin bitişinden 10 dakika sonrasına kadar uzatılır."}
            self.unlocked_until = nxt
            self.add_event({"action": "offline-unlock", "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now)), "note": "tahtadan +2 dk (internet yokken)"})
        return {"ok": True}

    # ---------- Ders sonrası kapanma ----------

    def shutdown_loop(self):
        """Dersler bittikten sonra okulun belirlediği süre dolunca kilitli ve kullanılmayan tahta kendini kapatır
        (unutulan tahta gece açık kalmaz). Kapanmadan 1 dakika önce kilit ekranında geri sayım çıkar; açılırsa vazgeçilir."""
        while not self.stop:
            time.sleep(10)
            now = self.now()
            if self.plan:
                self.end_of_day_clean(now)
            if self.is_open() or self.in_exam() or (self.plan or {}).get("emergency"):
                self.locked_since = None
                self.shutdown_at = None
                continue
            if self.locked_since is None:
                self.locked_since = now
            plan = self.plan or {}
            left = planner.shutdown_due(plan, now, plan.get("utcOffsetMin", 180), self.locked_since)
            if left is None or left > planner.SHUTDOWN_WARN_SEC:
                self.shutdown_at = None
                continue
            # Her durumda en az 1 dakikalık geri sayım gösterilir (biri tahtadaysa karekodla açıp vazgeçirir)
            if self.shutdown_at is None:
                self.shutdown_at = now + planner.SHUTDOWN_WARN_SEC
                continue
            if now >= self.shutdown_at and not self.powering_off:
                self.powering_off = True
                with self.lock:
                    self.add_event({"action": "shutdown", "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "note": "dersler bitti, kullanılmadığı için kapandı"})
                self.post_status()
                log("dersler bitti, tahta kapanıyor")
                if os.environ.get("OYT_NO_POWEROFF"):
                    continue
                self.own_stop = "auto"
                subprocess.run(["systemctl", "poweroff"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def ui_state(self):
        self.last_ui = time.time()
        now = self.now()
        # Kilidin dışında hesaplanır (aynı kilidi ikinci kez almaz)
        sent = self.opener_sent_file()
        with self.lock:
            if not self.state.get("token"):
                if self.desktop.active():
                    # Yönetici şifresiyle masaüstüne dönüldü: bağlanana ya da yeniden açılışa kadar kilit ekranı yok
                    return {"mode": "desktop", "version": VERSION}
                code = (self.pairing or {}).get("code")
                return {"mode": "pairing", "code": code, "pairQr": "{}/tahta-bagla#{}".format(self.server, code) if code else None, "server": self.server, "version": VERSION, "netError": netcheck.REASONS.get(self.net_error) if self.net_error and not code else None}
            plan = self.plan or {}
            # Karekod ve altındaki sayı aynı 30 sn'lik adımda birlikte yenilenir (ayrı sayaç yok)
            step = crypto.scan_step(now)
            if not self.qr or self.qr[2] != step:
                self.qr = crypto.scan_pair(self.server, self.state["secret"], self.state["boardId"], step)
            offset_min = plan.get("utcOffsetMin", 180)
            em = plan.get("emergency")
            if em:
                # Acil durum her şeyin üstünde: tahta açık ya da sınavda olsa da
                return {"mode": "emergency", "online": self.online_view(), "emergency": em, "version": VERSION}
            if plan.get("lockOff"):
                # Paket: kilit yok, kilit ekranı görünmez (acil durum yine her şeyin üstünde)
                return {"mode": "desktop", "version": VERSION}
            notice = None
            if self.notice and now < self.notice["until"]:
                notice = {"id": self.notice.get("id"), "text": self.notice["text"], "full": self.notice["full"], "by": self.notice.get("by"), "left": int(self.notice["until"] - now), "voice": self.notice.get("voice"), "beep": self.notice.get("beep", False)}
            if planner.exam_active(self.exam, now):
                return {"mode": "exam", "online": self.online_view(), "exam": planner.exam_view(self.exam, plan, now, offset_min), "notice": notice, "version": VERSION}
            open_ = planner.is_unlocked(self.unlocked_until, now)
            return {
                "mode": "unlocked" if open_ else "locked",
                "online": self.online_view(),
                "view": planner.lock_view(plan, now, offset_min, self.pano_images(plan)) if plan else None,
                "qr": self.qr[0],
                # Karekodun yazılabilen biçimi: kamera okumazsa öğretmen bu sayıyı telefona yazar (karekodla birlikte değişir)
                "qrNumber": self.qr[3],
                "qrLeft": max(0, int(crypto.scan_step_end(step) - now)),
                "warn": planner.warn_remaining(self.unlocked_until, now) if open_ else None,
                "offerOut": bool(open_ and planner.outbox_offer(self.unlocked_until, now)),
                # "Tahta açık" kartı: kilitlenmeye kalan süre ve açanın adı
                "openLeft": max(0, int(self.unlocked_until - now)) if open_ else None,
                "openedBy": self.opened_by if open_ else None,
                "canExtend": bool(open_ and planner.extend_target(self.unlocked_until, self.lesson_end, now, offset_min)),
                "afterHours": bool(open_ and not self.lesson_end),
                "shutdownIn": max(0, int(self.shutdown_at - now)) if self.shutdown_at and not open_ else None,
                "notice": notice,
                "logo": os.path.join(LOGO_DIR, "logo") if os.path.exists(os.path.join(LOGO_DIR, "logo")) else None,
                "lockBg": self.lock_bg_view(plan),
                # Telefondan gelen site: yalnızca tahta açıkken
                "link": {"id": self.link["id"], "url": self.link["url"], "by": self.link["by"]} if open_ and self.link and now < self.link["until"] else None,
                # Bu ders için hazırladıklarınız: yalnızca tahta açıkken
                "prep": self.prep_view() if open_ else None,
                # İdareden çağrı: yalnızca tahta açıkken
                "call": {"id": self.call["id"], "title": self.call["title"], "text": self.call["text"]} if open_ and self.call and now < self.call["until"] else None,
                # Gelen dosyalar yalnızca tahta açıkken gösterilir (kilitliyken öğrenci açamasın); kilitliyken yalnızca sayısı
                "files": self.file_rows() if open_ else [],
                "waiting": len(self.inbox) + len(self.pending),
                "volumeMax": int(plan.get("volumeMax") or 100),
                "clean": self.clean_id,
                # Tahtadan telefona dosya: tahta açıkken; açan biliniyorsa ve internet varsa gönderilir
                "outbox": {"since": self.opened_at or now, "can": bool(self.opened_known and self.online and sent), "state": self.outbox_state} if open_ else None,
                # Gürültü uyarısı: kilitliyken teneffüste, öğle arasında ve boş derste (hassasiyet ya da None)
                "noise": planner.noise_watch(plan, now, offset_min) if not open_ and plan else None,
                # Pardus güncellemesi: kilitliyken sol altta hap; açıkken bir kez "kuruldu" bildirimi
                "osUpdate": self.os_lock_view() if not open_ else None,
                "osNotice": bool(open_ and self.os_update.get("reboot") and not self.os_update.get("noticed")),
                "version": VERSION,
            }


USB_CONF = "/etc/modprobe.d/okulyayin-usb.conf"


def usb_storage(block):
    """USB depolama sürücülerini (usb-storage, uas) kapatır ya da açar. Takılı bellek varsa bağı koparılır."""
    if os.environ.get("OYT_NO_USB"):
        return
    if block:
        with open(USB_CONF, "w") as f:
            f.write("# Okul Yayın tahta kilidi: USB bellek engelli (tahta açılınca kalkar)\ninstall usb-storage /bin/false\ninstall uas /bin/false\n")
        for drv in ("uas", "usb-storage"):
            base = "/sys/bus/usb/drivers/" + drv
            try:
                for name in os.listdir(base):
                    if re.match(r"^\d+-[\d.]+:\d+\.\d+$", name):
                        with open(os.path.join(base, "unbind"), "w") as f:
                            f.write(name)
            except OSError:
                pass
        subprocess.run(["modprobe", "-r", "uas", "usb_storage"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        try:
            os.unlink(USB_CONF)
        except OSError:
            pass
        subprocess.run(["modprobe", "usb_storage"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.run(["modprobe", "uas"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        agent = self.server.agent
        for raw in self.rfile:
            try:
                msg = json.loads(raw.decode("utf-8"))
            except ValueError:
                break
            op = msg.get("op")
            if op == "state":
                out = agent.ui_state()
            elif op == "file-ack":
                out = agent.ack_file(str(msg.get("id", ""))[:40])
            elif op == "link-ack":
                out = agent.ack_link(str(msg.get("id", ""))[:40])
            elif op == "code":
                out = agent.try_code(str(msg.get("code", ""))[:12])
            elif op == "lock-now":
                out = agent.lock_now()
            elif op == "outbox-send":
                out = agent.outbox_send(msg.get("paths"))
            elif op == "extend":
                out = agent.extend_now()
            elif op == "prep-done":
                out = agent.prep_done()
            elif op == "os-notice-ack":
                out = agent.os_notice_ack()
            elif op == "os-reboot-now":
                out = agent.os_reboot_now()
            elif op == "call-ack":
                out = agent.ack_call(str(msg.get("id", ""))[:40])
            elif op == "desktop":
                out = agent.to_desktop(str(msg.get("password", ""))[:200])
            elif op == "audio":
                out = agent.set_audio(msg)
            else:
                out = {"error": "bilinmeyen istek"}
            self.wfile.write((json.dumps(out, ensure_ascii=False) + "\n").encode("utf-8"))
            self.wfile.flush()


class SocketServer(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True


def main():
    updater.rollback_if_needed(STATE_DIR, VERSION, log)
    os.makedirs(STATE_DIR, exist_ok=True)
    os.makedirs(RUN_DIR, exist_ok=True)
    os.chmod(STATE_DIR, 0o700)
    os.makedirs(FILES_DIR, exist_ok=True)
    os.chmod(FILES_DIR, 0o755)
    agent = Agent()
    agent.clean_files()
    agent.on_start()

    def on_term(signum, frame):
        agent.stop = True
        try:
            agent.on_stop()
        finally:
            sys.exit(0)

    signal.signal(signal.SIGTERM, on_term)
    if os.path.exists(SOCKET_PATH):
        os.unlink(SOCKET_PATH)
    srv = SocketServer(SOCKET_PATH, Handler)
    srv.agent = agent
    # Kilit ekranı oturum kullanıcısıyla çalışır: sokete herkes bağlanabilir, gizli bilgi verilmez
    os.chmod(SOCKET_PATH, 0o666)
    for target in (agent.stream_loop, agent.status_loop, agent.update_loop, agent.jobs_loop, agent.os_count_loop, agent.os_reboot_loop, agent.watch_loop, agent.plan_loop, agent.shutdown_loop, agent.usb_loop, agent.panel_keys_loop):
        threading.Thread(target=target, daemon=True).start()
    updater.mark_healthy(STATE_DIR)
    log("başladı, sürüm", VERSION, "sunucu", agent.server)
    try:
        srv.serve_forever()
    finally:
        agent.stop = True


if __name__ == "__main__":
    sys.exit(main())
