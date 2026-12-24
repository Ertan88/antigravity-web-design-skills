"""python3 -m unittest discover -s tests (tahta klasöründe)"""

import json
import os
import shutil
import subprocess
import tempfile
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from okulyayin_tahta import crypto, diagnostics, grub, jobs, lifecycle, outbox, panelkeys, planner, sessions, updater  # noqa: E402

PERIODS = [
    {"no": 1, "start": "08:30", "end": "09:10"},
    {"no": 2, "start": "09:30", "end": "10:10"},
    {"no": 3, "start": "10:30", "end": "11:10"},
    {"no": 4, "start": "12:00", "end": "12:40"},
]
PLAN = {
    "school": {"name": "Örnek Anadolu Lisesi"},
    "board": {"name": "10-A tahtası", "className": "10-A", "floor": "1. Kat", "breakExempt": False},
    "periods": PERIODS,
    "lessons": [{"no": 2, "subject": "Matematik", "teachers": ["Ayşe Yılmaz"]}, {"no": 3, "subject": "Fizik", "teachers": ["Cem Kaya"]}],
    "duty": [{"area": "1. Kat", "teacherName": "Burak Demir"}],
}
# 2 Aralık 2026 00:00 İstanbul = 1 Aralık 21:00 UTC
DAY0 = 1796158800
at = lambda hhmm: DAY0 + planner.clock_sec(hhmm)


class CryptoTest(unittest.TestCase):
    # Sunucudaki hesapla aynı değerler (apps/api/src/lib/boards.ts signQr ve offlineCode ile üretildi)
    SECRET = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"

    def test_qr_signature_matches_server(self):
        sig = crypto.sign_qr(self.SECRET, "0b5c3f0e-1111-4a2b-9c3d-123456789abc", "nonce12345", 1796200000)
        self.assertEqual(sig, "hLEoGqzGLB5VslKsZQ5L0g")
        self.assertEqual(len(sig), 22)

    def test_offline_codes(self):
        t = 1796200000
        lesson = crypto.offline_code(self.SECRET, "lesson", t)
        admin = crypto.offline_code(self.SECRET, "admin", t)
        self.assertNotEqual(lesson, admin)
        self.assertEqual(crypto.verify_offline(self.SECRET, lesson, t), "lesson")
        self.assertEqual(crypto.verify_offline(self.SECRET, admin, t + 25), "admin")
        self.assertIsNone(crypto.verify_offline(self.SECRET, lesson, t + 300))
        self.assertIsNone(crypto.verify_offline(self.SECRET, "12", t))
        self.assertEqual(lesson, "192175")

    def test_qr_is_not_a_link(self):
        """Telefonun kamerası karekodu adres saymaz; uygulamanın ve sunucunun aradığı parçalar yerinde kalır"""
        board = "11111111-2222-3333-4444-555555555555"
        text = crypto.scan_pair(self.SECRET, board, 59_000_000)[0]
        pair = crypto.pair_qr("AB12CD")
        self.assertIn("/tahta#" + board + ".", text)
        self.assertRegex(pair, r"/tahta-bagla#AB12CD$")
        for t in (text, pair):
            self.assertNotRegex(t, r"(?i)https?:|www\.|://|^\S+\.\S+/|^[a-z][a-z0-9+.-]*:")

    def test_scan_pair_changes_together(self):
        # Karekod ve altındaki sayı aynı 30 sn'lik adımdan üretilir: adım içinde ikisi de aynı, adım değişince ikisi de değişir
        board = "0b5c3f0e-1111-4a2b-9c3d-123456789abc"
        t = 1796200035  # adımın ortası (adım 30 sn'lik)
        step = crypto.scan_step(t)
        self.assertEqual(step, crypto.scan_step(t + 14))
        self.assertNotEqual(step, crypto.scan_step(t + 15))
        text, exp, st, number = crypto.scan_pair(self.SECRET, board, step)
        self.assertEqual(st, step)
        # Sayı sunucunun beklediği "scan" kodu (o adım)
        self.assertEqual(number, crypto.totp_at(crypto.offline_key(self.SECRET, "scan"), step))
        # Karekod adımın sonundan biraz sonra biter (okutma payı) ve imzası doğrudur
        self.assertEqual(exp, crypto.scan_step_end(step) + crypto.SCAN_GRACE)
        board_id, nonce, exp_s, sig = text.split("#", 1)[1].split(".")
        self.assertEqual(int(exp_s), exp)
        self.assertEqual(sig, crypto.sign_qr(self.SECRET, board_id, nonce, exp))
        nxt = crypto.scan_pair(self.SECRET, board, step + 1)
        self.assertNotEqual(nxt[3], number)
        self.assertEqual(nxt[1] - exp, crypto.STEP)


class PlannerTest(unittest.TestCase):
    def test_bell_status(self):
        self.assertEqual(planner.bell_status(PERIODS, planner.clock_sec("08:00"))["kind"], "before")
        self.assertEqual(planner.bell_status(PERIODS, planner.clock_sec("09:45"))["kind"], "lesson")
        self.assertEqual(planner.bell_status(PERIODS, planner.clock_sec("10:15"))["kind"], "break")
        self.assertEqual(planner.bell_status(PERIODS, planner.clock_sec("11:30"))["kind"], "lunch")
        self.assertEqual(planner.bell_status(PERIODS, planner.clock_sec("13:00"))["kind"], "after")
        self.assertEqual(planner.bell_status([], 0)["kind"], "off")

    def test_fmt_date(self):
        # 2 Aralık 2026 09:00 UTC, okul saati UTC+3
        t = 1796202000
        self.assertEqual(planner.fmt_date(t, 180), "2 Aralık 2026 Çarşamba")

    def test_lock_view_break(self):
        v = planner.lock_view(PLAN, at("10:15"), 180)
        self.assertEqual(v["clock"], "10:15")
        self.assertEqual(v["ring_label"], "TENEFFÜS")
        self.assertEqual(v["ring"][0], "15:00")
        self.assertEqual(v["headline"], "Sıradaki: 3. ders · 10:30")
        # Nöbetçi her zaman üstteki bilgi satırlarında; altta bugünkü dersler (sınıf adı satırlarda yazmaz)
        self.assertEqual(v["details"], [("Sınıf", "10-A"), ("Ders", "Fizik"), ("Öğretmen", "Cem Kaya"), ("Nöbetçi", "Burak Demir")])
        self.assertEqual(v["todayTitle"], "BUGÜNKÜ DERSLER")
        self.assertEqual(v["today"][0], ("09:30–10:10", "Matematik · Ayşe Yılmaz", "past"))
        self.assertEqual(v["today"][1], ("10:30–11:10", "Fizik · Cem Kaya", "now"))
        self.assertEqual(v["place"], "10-A dersliği · 1. Kat")

    def test_offline_unlock_rules(self):
        self.assertEqual(planner.offline_unlock_until("lesson", PLAN, at("09:45"), 180), at("10:10"))
        # Teneffüste öğretmen ve idare açar: sıradaki ders bitene kadar
        self.assertEqual(planner.offline_unlock_until("lesson", PLAN, at("10:15"), 180), at("11:10"))
        self.assertEqual(planner.offline_unlock_until("admin", PLAN, at("10:15"), 180), at("11:10"))
        self.assertIsNone(planner.offline_unlock_until("remove", PLAN, at("10:15"), 180))

    def test_warn(self):
        self.assertEqual(planner.warn_remaining(at("10:10"), at("10:09")), 60)
        self.assertIsNone(planner.warn_remaining(at("10:10"), at("10:08")))
        # Telefona gönderme sorusu 2 dk kala, uyarıdan önce
        self.assertTrue(planner.outbox_offer(at("10:10"), at("10:08")))
        self.assertFalse(planner.outbox_offer(at("10:10"), at("10:07")))
        self.assertIsNone(planner.warn_remaining(None, at("10:05")))

    def test_exam(self):
        exam = {"title": "Matematik · Yazılı", "note": None, "by": "Ayşe Yılmaz", "startedAt": at("09:30"), "until": at("10:10")}
        v = planner.exam_view(exam, PLAN, at("09:50"), 180)
        self.assertEqual((v["left"], v["state"], v["start"], v["end"], v["place"]), ("20:00", "running", "09:30", "10:10", "10-A · 1. Kat"))
        self.assertAlmostEqual(v["progress"], 0.5)
        self.assertEqual(planner.exam_view(exam, PLAN, at("10:07"), 180)["state"], "soon")
        self.assertEqual(planner.exam_view(exam, PLAN, at("10:12"), 180)["state"], "expired")
        # Teneffüse taşsa da sınav ekranı kalır; süre dolduktan 15 dakika sonra olağan kurala döner
        self.assertTrue(planner.exam_active(exam, at("10:20")))
        self.assertFalse(planner.exam_active(exam, at("10:26")))
        self.assertFalse(planner.exam_active(None, at("10:00")))
        # Öğretmen yazmadıysa varsayılan hatırlatma ve sınav sonu yazısı
        self.assertEqual(v["note"], planner.EXAM_NOTE)
        self.assertEqual(v["endNote"], "Sınav bitti. Kâğıdınızı teslim ediniz.")
        self.assertEqual(planner.exam_view(dict(exam, note="Optik form", endNote="Kalemler bırakılsın"), PLAN, at("09:50"), 180)["endNote"], "Kalemler bırakılsın")

    def test_update_allowed(self):
        st = lambda h: planner.bell_status(PERIODS, planner.clock_sec(h))
        self.assertTrue(planner.update_allowed(st("08:00"), False, False))  # dersten önce
        self.assertTrue(planner.update_allowed(st("09:12"), False, False))  # teneffüs, 18 dk kaldı
        self.assertFalse(planner.update_allowed(st("09:27"), False, False))  # teneffüs, 3 dk kaldı
        self.assertTrue(planner.update_allowed(st("11:20"), False, False))  # öğle arası
        self.assertTrue(planner.update_allowed(st("09:45"), False, False))  # kilitli tahta, ders başlayalı 5 dk'dan çok
        self.assertFalse(planner.update_allowed(st("09:31"), False, False))  # dersin ilk 5 dakikası (öğretmen açacak)
        self.assertFalse(planner.update_allowed(st("09:45"), True, False))  # derste açık tahta
        self.assertFalse(planner.update_allowed(st("13:00"), True, False))  # açık tahta
        self.assertFalse(planner.update_allowed(st("13:00"), False, True))  # sınav ya da acil durum
        # Açık tahta: yalnızca kurulum güvenliyse (açılalı 10 dk, ses yok, aktarım yok)
        self.assertTrue(planner.update_allowed(st("09:45"), True, False, True))
        self.assertFalse(planner.update_allowed(st("09:31"), True, False, True))  # dersin ilk 5 dakikası yine beklenir
        self.assertFalse(planner.update_allowed(st("09:45"), True, True, True))  # sınav

    def test_os_update_allowed(self):
        st = lambda h: planner.bell_status(PERIODS, planner.clock_sec(h))
        self.assertTrue(planner.os_update_allowed(st("08:00"), False, False))  # dersten önce
        self.assertTrue(planner.os_update_allowed(st("09:12"), False, False))  # teneffüs, 18 dk kaldı
        self.assertFalse(planner.os_update_allowed(st("09:45"), False, False))  # derste kilitli tahtada da başlamaz
        self.assertFalse(planner.os_update_allowed(st("08:00"), True, False))  # açık tahta
        self.assertFalse(planner.os_update_allowed(st("08:00"), False, True))  # sınav ya da acil durum
        # Yeniden başlatma: teneffüste en az 4 dakika kalmalı
        self.assertTrue(planner.os_reboot_allowed(st("09:12"), False, False))
        self.assertFalse(planner.os_reboot_allowed(st("09:27"), False, False))
        self.assertFalse(planner.os_reboot_allowed(st("09:45"), False, False))
        self.assertFalse(planner.os_reboot_allowed(st("09:12"), True, False))
        # Kilidi olmayan tahta (hep açık görünür): yalnızca okul saatleri dışında, teneffüste değil (0.30.1)
        self.assertTrue(planner.os_reboot_allowed(st("08:00"), True, False, True))
        self.assertFalse(planner.os_reboot_allowed(st("09:12"), True, False, True))
        self.assertFalse(planner.os_reboot_allowed(st("09:45"), True, False, True))
        self.assertFalse(planner.os_reboot_allowed(st("08:00"), True, True, True))
        self.assertIn("Pardus", lifecycle.stop_event("reboot-update", False, self.NOW if hasattr(self, "NOW") else 0)["note"])

    def test_os_reboot_done(self):
        """0.30.1: bilgisayar kapanıp açılınca bekleyen yeniden başlatma yapılmış sayılır"""
        self.assertFalse(planner.os_reboot_done({}, "b2", 1000))
        self.assertFalse(planner.os_reboot_done({"reboot": True, "rebootBoot": "b1"}, "b1", 1000))  # aynı açılış
        self.assertTrue(planner.os_reboot_done({"reboot": True, "rebootBoot": "b1"}, "b2", 1000))  # yeniden açılmış
        self.assertFalse(planner.os_reboot_done({"reboot": True, "rebootBoot": "b1"}, None, 1000))  # kimlik okunamadı
        # Eski kayıt (kimlik yok): güncelleme bu açılıştan önce bittiyse yapılmış sayılır
        done = planner.parse_stamp("2026-12-19T10:00:00Z")
        self.assertTrue(planner.os_reboot_done({"reboot": True, "checkedAt": "2026-12-19T10:00:00Z"}, "b2", done + 3600))
        self.assertFalse(planner.os_reboot_done({"reboot": True, "checkedAt": "2026-12-19T10:00:00Z"}, "b2", done - 3600))
        self.assertFalse(planner.os_reboot_done({"reboot": True, "checkedAt": "bozuk"}, "b2", done))

    def test_dpkg_running_ignores_shutdown_helper(self):
        """0.30.1: unattended-upgrades kapanış yardımcısı sürekli çalışır; kurulum sayılmaz"""
        with tempfile.TemporaryDirectory() as d:
            def proc(pid, comm, cmd):
                os.makedirs(os.path.join(d, pid))
                with open(os.path.join(d, pid, "comm"), "w") as f:
                    f.write(comm + "\n")
                with open(os.path.join(d, pid, "cmdline"), "wb") as f:
                    f.write(cmd)
            proc("10", "unattended-upgr", b"/usr/bin/python3\0/usr/share/unattended-upgrades/unattended-upgrade-shutdown\0--wait-for-signal\0")
            proc("11", "bash", b"bash\0")
            self.assertFalse(lifecycle.dpkg_running(d))
            proc("12", "unattended-upgr", b"/usr/bin/python3\0/usr/bin/unattended-upgrade\0")
            self.assertTrue(lifecycle.dpkg_running(d))
            shutil.rmtree(os.path.join(d, "12"))
            proc("13", "dpkg", b"dpkg\0-i\0x.deb\0")
            self.assertTrue(lifecycle.dpkg_running(d))

    def test_open_update_safe(self):
        self.assertTrue(planner.open_update_safe(11 * 60, False, False))
        self.assertFalse(planner.open_update_safe(3 * 60, False, False))  # öğretmen dersi yeni başlattı
        self.assertFalse(planner.open_update_safe(None, False, False))  # açılış anı bilinmiyor
        self.assertFalse(planner.open_update_safe(30 * 60, True, False))  # video ya da ses çalıyor
        self.assertFalse(planner.open_update_safe(30 * 60, False, True))  # dosya iniyor ya da gönderiliyor

    def test_ui_keep_state(self):
        # Hizmet güncellemede yeniden başlarken açık tahta 1 dakikaya kadar açık kalır; kilitli tahta kısa sürede kilitli
        self.assertTrue(planner.ui_keep_state({"mode": "unlocked"}, 30))
        self.assertFalse(planner.ui_keep_state({"mode": "unlocked"}, 61))
        self.assertTrue(planner.ui_keep_state({"mode": "locked"}, 3))
        self.assertFalse(planner.ui_keep_state({"mode": "locked"}, 5))
        self.assertFalse(planner.ui_keep_state(None, 1))

    def test_lock_view_announcements(self):
        plan = dict(PLAN, announcements=[{"title": "Veli toplantısı", "body": None}])
        v = planner.lock_view(plan, at("10:15"), 180)
        self.assertEqual(v["announcements"][0]["title"], "Veli toplantısı")
        self.assertIsNone(v["duty"])
        self.assertEqual(v["details"][-1], ("Nöbetçi", "Burak Demir"))


class PanelKeysTest(unittest.TestCase):
    def test_classify(self):
        K, A = panelkeys.EV_KEY, panelkeys.EV_ABS
        # Panel tuş aygıtı: kapatılır
        r = panelkeys.classify("Panel Keys", {K}, {114, 115, 225}, set())
        self.assertTrue(r[0])
        self.assertIn("ses artır", r[1])
        # Panel tuşu yok
        self.assertIsNone(panelkeys.classify("Mouse", {K, 2}, {0x110}, set()))
        self.assertIsNone(panelkeys.classify("x", {A}, set(), {0}))
        # Güç düğmesi her zaman çalışır
        self.assertFalse(panelkeys.classify("Power Button", {K}, {115}, set())[0])
        self.assertEqual(panelkeys.classify("Hotkeys", {K}, {115, 116}, set()), (False, "güç düğmesi de bu aygıtta"))
        # Dokunmatik ve fare dokunulmaz; güç tuşu yalnız olan aygıt ilgisiz
        self.assertFalse(panelkeys.classify("Touch", {K, A}, {115}, {0x35})[0])
        self.assertEqual(panelkeys.classify("Combo", {K, 2}, set(range(1, 60)) | {0x110}, set()), (False, "fareyle aynı aygıt"))
        self.assertIsNone(panelkeys.classify("Power Button", {K}, {116}, set()))
        # Klavye ve uyku düğmesi kapatılır
        self.assertEqual(panelkeys.classify("AT Keyboard", {K}, set(range(1, 120)) - {116, 142}, set()), (True, "klavye"))
        self.assertEqual(panelkeys.classify("Sleep Button", {K}, {142}, set()), (True, "uyku"))

    def test_bits_and_ioctl(self):
        self.assertEqual(panelkeys.bits(bytes([0b101, 0b1])), {0, 2, 8})
        self.assertEqual(panelkeys.EVIOCGRAB, 0x40044590)
        self.assertEqual(panelkeys.EVIOCGNAME(256), 0x81004506)

    def test_view_without_devices(self):
        pk = panelkeys.PanelKeys(log=lambda *a: None)
        self.assertEqual(pk.view()["panelKeys"], None)
        pk.report = [{"path": "/x", "name": "Video Bus", "ok": True, "why": "ses"}, {"path": "/k", "name": "Keyboard", "ok": True, "why": "klavye"}, {"path": "/y", "name": "Hotkeys", "ok": False, "why": "güç düğmesi de bu aygıtta"}]
        pk.locked = True
        pk._count()
        v = pk.view()
        self.assertEqual((v["panelKeys"], v["panelKeysPressed"]), (1, 1))
        self.assertIn("dokunulmaz", v["panelKeyDevices"])


class PanoTest(unittest.TestCase):
    PANO = {
        "announcements": True,
        "ticker": ["Voleybol takımı il birincisi"],
        "exams": [
            {"date": "2026-12-02", "periodNo": 2, "subject": "Kimya", "kind": "written"},
            {"date": "2026-12-02", "periodNo": 3, "subject": "Fizik", "kind": "practical"},
            {"date": "2026-12-03", "periodNo": 1, "subject": "Tarih", "kind": "written"},
            {"date": "2026-12-08", "periodNo": 4, "subject": "Matematik", "kind": "common"},
        ],
        "duty": [{"area": "Bahçe", "teacherName": "Can Öz"}, {"area": "1. kat", "teacherName": "Burak Demir"}],
        "ownArea": "1. Kat",
    }

    def plan(self, **pano):
        return dict(PLAN, announcements=[{"title": "Bilim şenliği", "body": "Sergi Cuma", "imageUrl": "/uploads/x/a.jpg"}], pano=dict(self.PANO, **pano))

    def test_break_shows_pano_lesson_keeps_old_screen(self):
        v = planner.lock_view(self.plan(), at("10:15"), 180, {"/uploads/x/a.jpg": "/tmp/a"})
        p = v["pano"]
        self.assertEqual(p["announcements"][0]["image"], "/tmp/a")
        self.assertEqual(p["ticker"], ["Voleybol takımı il birincisi"])
        # Tahtanın katı başta; biten sınav (2. ders, 10:10) yazılmaz
        self.assertEqual(p["duty"]["rows"][0], ("1. kat", "Burak Demir"))
        self.assertEqual(p["duty"]["own"], "1. kat")
        self.assertEqual(p["exams"], [("Bugün", "Fizik · Uygulama", "3. ders"), ("Yarın", "Tarih", "1. ders"), ("8 Aralık", "Matematik · Ortak sınav", "4. ders")])
        self.assertEqual(v["strip"], "Fizik · Cem Kaya")
        self.assertNotIn(("Nöbetçi", "Burak Demir"), v["details"])
        # Derste kilit ekranı değişmez; duyuru yok, altta sıradaki ders (tasarım C)
        d = planner.lock_view(self.plan(), at("09:45"), 180)
        self.assertNotIn("pano", d)
        self.assertNotIn("announcements", d)
        self.assertEqual(d["next"], "3. ders 10:30 · Fizik · Cem Kaya")
        self.assertIn("announcements", v)
        self.assertEqual(d["details"][-1], ("Nöbetçi", "Burak Demir"))
        # Ders dışında da gösterilir
        self.assertIn("pano", planner.lock_view(self.plan(), at("13:00"), 180))

    def test_off_or_empty_keeps_old_screen(self):
        self.assertNotIn("pano", planner.lock_view(PLAN, at("10:15"), 180))
        self.assertNotIn("pano", planner.lock_view(dict(PLAN, pano=None), at("10:15"), 180))
        empty = dict(PLAN, pano={"announcements": False, "ticker": None, "exams": None, "duty": None})
        self.assertNotIn("pano", planner.lock_view(empty, at("10:15"), 180))
        # Sınav kartı açık ama sınav yok: kart "yok" yazar
        v = planner.lock_view(dict(PLAN, pano={"announcements": True, "ticker": None, "exams": [], "duty": None}), at("10:15"), 180)
        self.assertEqual(v["pano"]["exams"], [])
        self.assertIsNone(v["pano"]["duty"])

    def test_image_urls(self):
        self.assertEqual(planner.pano_image_urls(self.plan()), ["/uploads/x/a.jpg"])
        self.assertEqual(planner.pano_image_urls(self.plan(announcements=False)), [])
        bad = dict(PLAN, pano=self.PANO, announcements=[{"title": "x", "imageUrl": "file:///etc/passwd"}])
        self.assertEqual(planner.pano_image_urls(bad), [])


class NoiseTest(unittest.TestCase):
    def test_watch_only_in_break_lunch_and_lesson(self):
        plan = dict(PLAN, noise={"on": True, "level": "high"})
        self.assertEqual(planner.noise_watch(plan, at("09:15"), 180), "high")  # teneffüs
        self.assertEqual(planner.noise_watch(plan, at("09:45"), 180), "high")  # ders saati (tahta kilitliyse boş ders)
        self.assertEqual(planner.noise_watch(plan, at("11:30"), 180), "high")  # öğle arası
        self.assertIsNone(planner.noise_watch(plan, at("08:00"), 180))  # ders öncesi
        self.assertIsNone(planner.noise_watch(plan, at("13:00"), 180))  # dersler bitti
        self.assertIsNone(planner.noise_watch(dict(PLAN, noise={"on": False}), at("09:15"), 180))
        self.assertIsNone(planner.noise_watch(PLAN, at("09:15"), 180))

    def test_detector_needs_sustained_noise_and_cooldown(self):
        d = planner.NoiseDetector()
        t = 0.0
        # Tek bir yüksek ses (kapı çarpması) uyarı vermez
        fired = []
        for i in range(40):
            t = i * 0.25
            fired.append(d.feed(-5.0 if i == 20 else -40.0, t, "mid"))
        self.assertFalse(any(fired))
        # Altı saniye süren gürültü uyarır
        fired = [d.feed(-10.0, t + 0.25 * (i + 1), "mid") for i in range(30)]
        self.assertTrue(any(fired))
        t += 0.25 * 30
        # Bekleme süresi dolmadan yeniden uyarmaz
        self.assertFalse(any(d.feed(-10.0, t + 0.25 * (i + 1), "mid") for i in range(100)))
        # Az hassas ayarda aynı ses eşiğin altında kalır
        d2 = planner.NoiseDetector()
        self.assertFalse(any(d2.feed(-16.0, 0.25 * i, "low") for i in range(60)))
        d3 = planner.NoiseDetector()
        self.assertTrue(any(d3.feed(-16.0, 0.25 * i, "mid") for i in range(60)))

    def test_level_db(self):
        import struct

        self.assertAlmostEqual(planner.level_db(struct.pack("<4h", 16384, -16384, 16384, -16384)), -6.02, places=1)
        self.assertEqual(planner.level_db(b"\x00\x00" * 100), -90.0)
        self.assertEqual(planner.level_db(b""), -90.0)



class DiagnosticsTest(unittest.TestCase):
    def test_touch(self):
        devices = (
            'I: Bus=0003\nN: Name="ILITEK Multi-Touch"\nB: ABS=2608000 3\n\n'
            'I: Bus=0011\nN: Name="AT Translated Set 2 keyboard"\nB: KEY=402000000 3803078f800d001\n\n'
            'I: Bus=0003\nN: Name="Wacom Pen"\nB: ABS=3\n'
        )
        self.assertEqual(diagnostics.count_touch(devices), 2)
        self.assertEqual(diagnostics.count_touch('N: Name="Mouse"\nB: REL=3\n'), 0)
        self.assertIsNone(diagnostics.count_touch(None))

    def test_display_audio(self):
        self.assertEqual(diagnostics.count_displays(["connected\n", "disconnected\n", None]), 1)
        self.assertIsNone(diagnostics.count_displays([]))
        self.assertEqual(diagnostics.count_audio(" 0 [PCH            ]: HDA-Intel - HDA Intel PCH\n                      HDA Intel PCH at 0xf7f10000\n"), 1)
        self.assertEqual(diagnostics.count_audio("--- no soundcards ---\n"), 0)



class JobsTest(unittest.TestCase):
    def test_unknown_rejected(self):
        with self.assertRaises(jobs.JobError):
            jobs.run("app", {"app": "rm -rf /"})
        with self.assertRaises(jobs.JobError):
            jobs.run("komut", {})
        with self.assertRaises(jobs.JobError):
            jobs.run("wifi", {"ssid": "Okul", "password": "kisa"})
        with self.assertRaises(jobs.JobError):
            jobs.run("shortcut", {"name": "EBA", "url": "https://eba.gov.tr/a b;rm"})
        with self.assertRaises(jobs.JobError):
            jobs.run("homepage", {"url": "file:///etc/passwd"})
        # Paket adı: seçenek ya da kabuk karakteri olamaz
        for bad in ("-o", "--allow-remove-essential", "vlc; rm -rf /", "a", "../x", ""):
            with self.assertRaises(jobs.JobError):
                jobs.resolve(bad, "install")
        with self.assertRaises(jobs.JobError):
            jobs.check("vlc", "purge")

    def test_package_names(self):
        self.assertEqual(jobs.resolve("inkscape", "install"), ["inkscape"])
        self.assertEqual(jobs.resolve(" Kturtle ", "remove"), ["kturtle"])
        self.assertEqual(jobs.resolve("libreoffice-calc", "install"), ["libreoffice-calc"])

    def _build_deb(self, folder, pkg, postinst=None, essential=False):
        root = os.path.join(folder, pkg)
        os.makedirs(os.path.join(root, "DEBIAN"))
        with open(os.path.join(root, "DEBIAN", "control"), "w") as f:
            f.write("Package: {}\nVersion: 1.2\nArchitecture: all\nMaintainer: Örnek Yazılım <ornek@example.org>\nDescription: Örnek program\n".format(pkg) + ("Essential: yes\nPriority: required\n" if essential else ""))
        if postinst:
            p = os.path.join(root, "DEBIAN", "postinst")
            with open(p, "w") as f:
                f.write(postinst)
            os.chmod(p, 0o755)
        out = os.path.join(folder, pkg + ".deb")
        subprocess.run(["dpkg-deb", "--build", "--root-owner-group", root, out], check=True, stdout=subprocess.DEVNULL)
        return out

    @unittest.skipUnless(shutil.which("dpkg-deb"), "dpkg-deb yok")
    def test_deb_inspection(self):
        with tempfile.TemporaryDirectory() as d:
            path = self._build_deb(d, "ornek-program", "#!/bin/sh\necho 'deb https://ornek.example.org stable main' > /etc/apt/sources.list.d/ornek.list\n")
            f = jobs._deb_fields(path)
            self.assertEqual((f["Package"], f["Version"], f["Architecture"]), ("ornek-program", "1.2", "all"))
            self.assertEqual(jobs._deb_scripts(path), (["postinst"], True))
            plain = self._build_deb(d, "sade-program")
            self.assertEqual(jobs._deb_scripts(plain), ([], False))
            # Tahta programının kendisi bu yolla kurulmaz
            own = self._build_deb(d, "okulyayin-tahta")
            info = jobs.inspect_deb(own)
            self.assertFalse(info["ok"])
            self.assertEqual(info["blocked"], ["okulyayin-tahta"])
            # Sistemin temel paketi (ör. base-files) de kurulmaz
            base = self._build_deb(d, "base-files-ornek", essential=True)
            self.assertEqual(jobs.inspect_deb(base)["blocked"], ["base-files-ornek"])
        with tempfile.NamedTemporaryFile(suffix=".deb") as bad:
            bad.write(b"not a deb")
            bad.flush()
            with self.assertRaises(jobs.JobError):
                jobs._deb_fields(bad.name)

    def test_removal_never_takes_protected(self):
        self.assertEqual(jobs._blocked_removal(["vlc", "vlc-bin"]), [])
        self.assertIn("okulyayin-tahta", jobs._blocked_removal(["python3-gi", "okulyayin-tahta"]))
        self.assertIn("network-manager", jobs._blocked_removal(["network-manager:amd64"]))




class WorkshopTodayTest(unittest.TestCase):
    def test_blocks_merge_and_mark_next(self):
        per = [{"no": 1, "start": "08:30", "end": "09:10"}, {"no": 2, "start": "09:20", "end": "10:00"}, {"no": 3, "start": "10:10", "end": "10:50"}]
        les = [{"no": 1, "subject": "Elektrik", "className": "10-A", "teachers": ["Can Er"]}, {"no": 2, "subject": "Elektrik", "className": "10-A", "teachers": ["Can Er"]}, {"no": 3, "subject": "Pano", "className": "12-A", "teachers": ["Ali Kaya"]}]
        rows = planner.workshop_today({"periods": per, "lessons": les}, planner.clock_sec("10:05"))
        self.assertEqual(rows, [("08:30–10:00", "10-A · Elektrik · Can Er", "past"), ("10:10–10:50", "12-A · Pano · Ali Kaya", "now")])


class AfterHoursTest(unittest.TestCase):
    PER = [{"no": 1, "start": "08:30", "end": "09:10"}, {"no": 2, "start": "09:20", "end": "10:00"}]

    def test_extend_two_minutes_capped(self):
        day0 = 1796158800  # okul saatiyle gece yarısı (offset 180)
        at = lambda hhmm: day0 + planner.clock_sec(hhmm)
        now = at("09:59")
        self.assertEqual(planner.extend_target(at("10:00"), "10:00", now, 180), at("10:02"))
        # Kilitlenmeye 1 dakikadan çok varken uzatılamaz
        self.assertIsNone(planner.extend_target(at("10:00"), "10:00", at("09:58"), 180))
        self.assertEqual(planner.extend_target(at("10:09"), "10:00", at("10:08"), 180), at("10:10"))
        self.assertIsNone(planner.extend_target(at("10:10"), "10:00", at("10:09"), 180))
        self.assertIsNone(planner.extend_target(at("10:05"), None, now, 180))

    def test_offline_teacher_code_after_lessons(self):
        day0 = 1796158800
        at = lambda hhmm: day0 + planner.clock_sec(hhmm)
        plan = {"periods": self.PER, "afterHours": {"minutes": 45}}
        self.assertEqual(planner.offline_unlock_until("lesson", plan, at("15:00"), 180), at("15:45"))
        # Teneffüste sıradaki ders bitene kadar
        self.assertEqual(planner.offline_unlock_until("lesson", plan, at("09:15"), 180), at("10:00"))

    def test_shutdown_after_minutes_and_idle(self):
        day0 = 1796158800
        at = lambda hhmm: day0 + planner.clock_sec(hhmm)
        plan = {"periods": self.PER, "afterHours": {"minutes": 30, "shutdown": True}}
        self.assertIsNone(planner.shutdown_due(plan, at("10:20"), 180, at("10:00")))
        self.assertEqual(planner.shutdown_due(plan, at("10:31"), 180, at("10:00")), 0)
        self.assertEqual(planner.shutdown_due(plan, at("10:31"), 180, at("10:30")), 240)
        self.assertIsNone(planner.shutdown_due(dict(plan, afterHours={"minutes": 30, "shutdown": False}), at("11:00"), 180, at("10:00")))


class SessionCleanTest(unittest.TestCase):
    def test_same_teacher_keeps_session_other_cleans(self):
        s, need = planner.session_after_unlock({}, "ayse", True)
        self.assertFalse(need)  # ilk açılış: temizlenecek bir şey yok
        s, need = planner.session_after_unlock(s, "ayse", True)
        self.assertFalse(need)  # aynı öğretmen sonraki derste
        s, need = planner.session_after_unlock(s, "cem", True)
        self.assertTrue(need)  # başka öğretmen
        s, need = planner.session_after_unlock(s, None, True)
        self.assertTrue(need)  # internetsiz kod: kim olduğu bilinmez
        self.assertFalse(planner.session_after_unlock({"who": "a", "dirty": True}, "b", False)[1])  # ayar kapalı

    def test_end_of_day(self):
        used = {"who": "ayse", "dirty": True}
        self.assertTrue(planner.session_end_of_day(used, True, "after", False)[1])
        self.assertFalse(planner.session_end_of_day(used, True, "break", False)[1])
        self.assertFalse(planner.session_end_of_day(used, True, "after", True)[1])  # tahta açıkken silinmez
        self.assertFalse(planner.session_end_of_day({"dirty": False}, True, "after", False)[1])
        self.assertEqual(planner.session_end_of_day(used, True, "off", False)[0], {"who": None, "dirty": False})

    def test_clean_removes_accounts_keeps_bookmarks(self):
        import sqlite3
        import tempfile

        home = tempfile.mkdtemp()
        ff = os.path.join(home, ".mozilla/firefox/abc.default-release")
        os.makedirs(os.path.join(ff, "storage/default/https+++eba.gov.tr"))
        for n in ("cookies.sqlite", "logins.json", "key4.db", "sessionstore.jsonlz4", "prefs.js"):
            open(os.path.join(ff, n), "w").close()
        con = sqlite3.connect(os.path.join(ff, "places.sqlite"))
        con.executescript("CREATE TABLE moz_places(id INTEGER PRIMARY KEY, url TEXT); CREATE TABLE moz_historyvisits(id INTEGER PRIMARY KEY, place_id INTEGER);"
                          "CREATE TABLE moz_inputhistory(place_id INTEGER); CREATE TABLE moz_bookmarks(id INTEGER PRIMARY KEY, fk INTEGER);"
                          "INSERT INTO moz_places VALUES (1,'https://eba.gov.tr'),(2,'https://mail.example/inbox');"
                          "INSERT INTO moz_historyvisits VALUES (1,1),(2,2); INSERT INTO moz_bookmarks VALUES (1,1);")
        con.commit()
        con.close()
        ch = os.path.join(home, ".config/google-chrome/Default")
        os.makedirs(os.path.join(ch, "Network"))
        os.makedirs(os.path.join(ch, "Local Storage"))
        for n in ("Network/Cookies", "Login Data", "History", "Bookmarks", "Preferences"):
            open(os.path.join(ch, n), "w").close()
        removed = sessions.clean(home)
        self.assertTrue(removed)
        for n in ("cookies.sqlite", "logins.json", "key4.db", "sessionstore.jsonlz4", "storage/default"):
            self.assertFalse(os.path.exists(os.path.join(ff, n)), n)
        self.assertTrue(os.path.exists(os.path.join(ff, "prefs.js")))
        con = sqlite3.connect(os.path.join(ff, "places.sqlite"))
        self.assertEqual(con.execute("SELECT COUNT(*) FROM moz_historyvisits").fetchone()[0], 0)
        self.assertEqual([r[0] for r in con.execute("SELECT url FROM moz_places")], ["https://eba.gov.tr"])  # yer imi kalır
        con.close()
        for n in ("Network/Cookies", "Login Data", "History", "Local Storage"):
            self.assertFalse(os.path.exists(os.path.join(ch, n)), n)
        for n in ("Bookmarks", "Preferences"):
            self.assertTrue(os.path.exists(os.path.join(ch, n)), n)


class OutboxTest(unittest.TestCase):
    def setUp(self):
        import tempfile
        import time as _t

        self.root = tempfile.mkdtemp()
        self.home = os.path.join(self.root, "ogretmen")
        desk = os.path.join(self.home, "Masaüstü")
        os.makedirs(os.path.join(desk, "Fizik"))
        os.makedirs(os.path.join(self.home, ".gizli"))
        now = _t.time()
        self.since = now - 600
        for rel, age in (("Masaüstü/Ders notu.pdf", 60), ("Masaüstü/Fizik/Deney.xlsx", 120), ("Masaüstü/eski.pdf", 7200), ("Masaüstü/betik.sh", 10), (".gizli/sir.pdf", 10)):
            path = os.path.join(self.home, rel)
            with open(path, "w") as f:
                f.write("x" * 100)
            os.utime(path, (now - age, now - age))

    def test_recent_files_since_unlock(self):
        names = [f["name"] for f in outbox.recent_files(self.home, self.since)]
        self.assertEqual(names, ["Ders notu.pdf", "Deney.xlsx"])  # eski dosya, betik ve gizli klasör yok

    def test_safe_link_only_http(self):
        self.assertEqual(planner.safe_link("https://eba.gov.tr/"), "https://eba.gov.tr/")
        self.assertEqual(planner.safe_link("http://ornek.edu.tr/a?b=1"), "http://ornek.edu.tr/a?b=1")
        for bad in ["javascript:alert(1)", "file:///etc/passwd", "https://u:p@a.b/", "https://a b.c", "smb://x.y/z", None, "https://" + "a" * 1000 + ".com"]:
            self.assertIsNone(planner.safe_link(bad))

    def test_safe_folder(self):
        self.assertEqual(planner.safe_folder("Türk Dili ve Edebiyatı"), "Türk Dili ve Edebiyatı")
        self.assertEqual(planner.safe_folder("../etc"), "etc")
        self.assertEqual(planner.safe_folder("Fizik/Kimya"), "Fizik Kimya")
        for bad in [None, "", "..", " / ", 5]:
            self.assertIsNone(planner.safe_folder(bad))

    def test_lock_bg(self):
        self.assertEqual(planner.lock_bg(None), {"theme": "teal", "imageUrl": None, "dim": 3})
        self.assertEqual(planner.lock_bg({"theme": "purple", "dim": 9})["dim"], 4)
        self.assertEqual(planner.lock_bg({"theme": "image", "imageUrl": None})["theme"], "teal")
        self.assertEqual(planner.lock_bg({"theme": "image", "imageUrl": "/uploads/a/b.jpg", "dim": 1}), {"theme": "image", "imageUrl": "/uploads/a/b.jpg", "dim": 1})
        self.assertEqual(planner.lock_bg({"theme": "kirmizi"})["theme"], "teal")

    def test_allowed_path(self):
        ok = os.path.join(self.home, "Masaüstü", "Ders notu.pdf")
        self.assertEqual(outbox.allowed_path(ok, self.root), os.path.realpath(ok))
        self.assertIsNone(outbox.allowed_path(os.path.join(self.home, "Masaüstü", "betik.sh"), self.root))
        self.assertIsNone(outbox.allowed_path(os.path.join(self.home, ".gizli", "sir.pdf"), self.root))
        self.assertIsNone(outbox.allowed_path("/etc/passwd", self.root))
        self.assertIsNone(outbox.allowed_path(os.path.join(self.home, "Masaüstü", "..", "..", "..", "etc", "passwd"), self.root))
        link = os.path.join(self.home, "Masaüstü", "kisayol.pdf")
        os.symlink("/etc/hostname", link)
        self.assertIsNone(outbox.allowed_path(link, self.root))



class LifecycleTest(unittest.TestCase):
    NOW = 1796200000.0

    def test_stop_reason(self):
        self.assertEqual(lifecycle.stop_reason("stopping\n", "12 poweroff.target start waiting", False), "off")
        self.assertEqual(lifecycle.stop_reason("stopping", "3 reboot.target start running", False), "reboot")
        # Güncellemede (dpkg) hizmetin yeniden başlaması kurcalama sayılmaz
        self.assertEqual(lifecycle.stop_reason("running", "", True), "update")
        self.assertEqual(lifecycle.stop_reason("running", "", False), "service")
        self.assertEqual(lifecycle.stop_reason("degraded", "", False), "service")
        # Durum sorgusu yanıt vermese de kuyruktaki kapanma hedefi yeter
        self.assertEqual(lifecycle.stop_reason("", "5 poweroff.target start waiting", False), "off")
        # Program kendisi kapattıysa (dersler bitti, panelden yeniden başlatma) o neden geçerli
        self.assertEqual(lifecycle.stop_reason("stopping", "", False, "auto"), "auto")

    def test_stop_event(self):
        self.assertEqual(lifecycle.stop_event("off", False, self.NOW)["action"], "power-off")
        self.assertEqual(lifecycle.stop_event("reboot", False, self.NOW)["note"], "yeniden başlatıldı")
        e = lifecycle.stop_event("service", True, self.NOW)
        self.assertEqual((e["action"], e["note"]), ("service-stop", "tahta açıkken"))
        # Kendiliğinden kapanma ayrıca kaydedilir; güncelleme açılışta bildirilir
        self.assertIsNone(lifecycle.stop_event("auto", False, self.NOW))
        self.assertIsNone(lifecycle.stop_event("update", False, self.NOW))

    def test_start_after_clean_shutdown(self):
        ev = lifecycle.start_events({"boot": "a", "version": "0.18.0", "reason": "off"}, {"boot": "a", "at": "x"}, "b", "0.18.0", self.NOW, 120)
        self.assertEqual([e["action"] for e in ev], ["power-on"])
        self.assertEqual(ev[0]["at"], lifecycle.stamp(self.NOW - 120))

    def test_start_after_update(self):
        ev = lifecycle.start_events({"boot": "a", "version": "0.18.0", "reason": "update"}, None, "a", "0.19.0", self.NOW, 5000)
        self.assertEqual([(e["action"], e.get("note")) for e in ev], [("update", "0.18.0 → 0.19.0")])

    def test_start_after_power_cut(self):
        ev = lifecycle.start_events(None, {"boot": "a", "at": "2026-12-02T10:05:00Z"}, "b", "0.18.0", self.NOW, 60)
        self.assertEqual([e["action"] for e in ev], ["power-lost", "power-on"])
        self.assertEqual(ev[0]["at"], "2026-12-02T10:05:00Z")

    def test_start_after_crash(self):
        ev = lifecycle.start_events(None, {"boot": "a", "at": "2026-12-02T10:05:00Z"}, "a", "0.18.0", self.NOW, 9000)
        self.assertEqual([e["action"] for e in ev], ["service-crash"])

    def test_first_install(self):
        self.assertEqual(lifecycle.start_events(None, None, "a", "0.18.0", self.NOW, 60), [])

    def test_watchdog_log(self):
        d = tempfile.mkdtemp()
        try:
            path = os.path.join(d, "bekci.jsonl")
            with open(path, "w") as f:
                f.write('{"at":"2026-12-02T10:06:00Z","what":"disabled,stopped"}\nbozuk\n{"at":"2026-12-02T10:09:00Z","what":"bilinmeyen"}\n')
            ev = lifecycle.read_watchdog(path)
            self.assertEqual([e["note"] for e in ev], ["devre dışı bırakılan kilit hizmetini yeniden etkinleştirdi", "durdurulan kilit hizmetini yeniden açtı"])
            self.assertFalse(os.path.exists(path))
            # İkinci okumada boş (günlük okunup silindi)
            self.assertEqual(lifecycle.read_watchdog(path), [])
        finally:
            shutil.rmtree(d)

    def test_trim(self):
        self.assertEqual(len(lifecycle.trim([{"i": i} for i in range(1000)])), lifecycle.MAX_PENDING)


if __name__ == "__main__":
    unittest.main()


def test_security_checks(tmp_path):
    from okulyayin_tahta import lifecycle
    xorg, grub = tmp_path / "x.conf", tmp_path / "grub.cfg"
    assert lifecycle.security_checks(str(xorg), str(grub)) == {"vtLock": False, "grubPassword": False}
    xorg.write_text('Section "ServerFlags"\n    Option "DontVTSwitch" "true"\nEndSection\n')
    grub.write_text("set superusers=\"root\"\npassword_pbkdf2 root grub.pbkdf2.sha512.10000.AA\n")
    assert lifecycle.security_checks(str(xorg), str(grub)) == {"vtLock": True, "grubPassword": True}


def test_netcheck_classify_and_clock():
    import socket
    import ssl
    import urllib.error
    from okulyayin_tahta import netcheck
    cert = ssl.SSLCertVerificationError(1, "[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: certificate is not yet valid")
    assert netcheck.classify(urllib.error.URLError(cert)) == "clock"
    other = ssl.SSLCertVerificationError(1, "certificate verify failed: self signed certificate in certificate chain")
    assert netcheck.classify(urllib.error.URLError(other)) == "cert"
    assert netcheck.classify(urllib.error.URLError(socket.gaierror(-2, "Name or service not known"))) == "dns"
    assert netcheck.classify(urllib.error.URLError(socket.timeout("timed out"))) == "timeout"
    assert netcheck.classify(urllib.error.HTTPError("u", 403, "Forbidden", None, None)) == "blocked"
    assert netcheck.classify(urllib.error.URLError(ConnectionResetError())) == "blocked"
    ts = netcheck.parse_http_date("Wed, 09 Dec 2026 07:30:00 GMT")
    assert ts == 1796801400.0
    assert netcheck.needs_fix(ts, ts - 4 * 365 * 86400)
    assert not netcheck.needs_fix(ts, ts - 20)
    assert not netcheck.needs_fix(None, ts)


class DesktopEscapeTest(unittest.TestCase):
    """Bağlanmamış tahtada "Masaüstüne dön": yönetici şifresi, kilitli hesap, 5 yanlıştan sonra bekleme"""

    def test_password_and_gate(self):
        from okulyayin_tahta import desktop

        d = tempfile.mkdtemp()
        try:
            h = desktop._crypt("Gizli42", "$6$deneme12$")
            with open(os.path.join(d, "shadow"), "w") as f:
                f.write("root:!:19000::::::\netapadmin:{}:19000::::::\nogrenci:{}:19000::::::\nkilitli:!{}:19000::::::\n".format(h, h, h))
            with open(os.path.join(d, "group"), "w") as f:
                f.write("sudo:x:27:etapadmin,kilitli\nusers:x:100:ogrenci\n")
            sh, gr = os.path.join(d, "shadow"), os.path.join(d, "group")
            self.assertEqual(desktop.admin_users(gr), ["etapadmin", "kilitli"])
            self.assertTrue(desktop.check_password("Gizli42", sh, gr))
            self.assertFalse(desktop.check_password("gizli42", sh, gr))
            self.assertFalse(desktop.check_password("", sh, gr))
            # Yönetici olmayan hesabın şifresi geçmez
            with open(gr, "w") as f:
                f.write("sudo:x:27:kilitli\n")
            self.assertFalse(desktop.check_password("Gizli42", sh, gr))

            flag = os.path.join(d, "run", "masaustu")
            g = desktop.Gate(flag)
            chk = lambda pw: pw == "dogru"  # noqa: E731
            for i in range(4):
                self.assertIn("kaldı", g.attempt("yanlis", 100 + i, chk)["message"])
            self.assertEqual(g.attempt("yanlis", 104, chk)["wait"], 297)
            # Beklerken doğru şifre de denenmez
            self.assertFalse(g.attempt("dogru", 200, chk)["ok"])
            self.assertFalse(g.active())
            self.assertEqual(g.attempt("dogru", 401, chk), {"ok": True})
            self.assertTrue(g.active())
            g.clear()
            self.assertFalse(g.active())
        finally:
            shutil.rmtree(d)


class UpdateProgressTest(unittest.TestCase):
    """Güncelleme ilerlemesi (panelde dolan hap): indirme yüzdesi bildirilir"""

    def test_download_reports_percent(self):
        d = tempfile.mkdtemp()
        try:
            src = os.path.join(d, "paket.deb")
            with open(src, "wb") as f:
                f.write(b"x" * 200_000)
            seen = []
            updater.download("file://" + src, os.path.join(d, "indirilen.deb"), progress=lambda done, total: seen.append((done, total)))
            self.assertEqual(seen[-1], (200_000, 200_000))
            self.assertGreater(len(seen), 1)
            with open(os.path.join(d, "indirilen.deb"), "rb") as f:
                self.assertEqual(len(f.read()), 200_000)
        finally:
            shutil.rmtree(d)


@unittest.skipUnless(shutil.which("dpkg-deb"), "dpkg-deb yok")
class UpdateVersionTest(unittest.TestCase):
    """Bildirimdeki sürüm imzalı değildir: eski imzalı paket "yeni" diye sunulursa kurulmaz"""

    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.state = os.path.join(self.d, "durum")
        self.saved = (updater.gpg_ok, updater.install)
        self.installed = []
        updater.gpg_ok = lambda deb, sig: True
        updater.install = self.installed.append

    def tearDown(self):
        updater.gpg_ok, updater.install = self.saved
        shutil.rmtree(self.d)

    def offer(self, real, claimed):
        root = os.path.join(self.d, "kok")
        os.makedirs(os.path.join(root, "DEBIAN"), exist_ok=True)
        with open(os.path.join(root, "DEBIAN", "control"), "w") as f:
            f.write("Package: deneme\nVersion: {}\nArchitecture: all\nMaintainer: Deneme <a@b.invalid>\nDescription: deneme\n".format(real))
        deb = os.path.join(self.d, "p.deb")
        subprocess.run(["dpkg-deb", "--build", root, deb], check=True, stdout=subprocess.DEVNULL)
        open(deb + ".sig", "w").close()
        manifest = os.path.join(self.d, "tahta.json")
        with open(manifest, "w") as f:
            json.dump({"version": claimed, "file": "p.deb", "sha256": updater.sha256_of(deb), "sig": "p.deb.sig"}, f)
        return updater.check_and_install("file://" + manifest, "0.30.0", self.state, lambda *_: None)

    def test_old_package_with_new_number_refused(self):
        with self.assertRaises(RuntimeError):
            self.offer("0.20.0", "0.31.0")
        self.assertEqual(self.installed, [])

    def test_matching_version_installs(self):
        self.assertEqual(self.offer("0.31.0", "0.31.0"), (True, "0.31.0"))
        self.assertEqual(len(self.installed), 1)


class AudioEnvTest(unittest.TestCase):
    def test_fills_missing_session_vars(self):
        from okulyayin_tahta import audioenv

        d = tempfile.mkdtemp()
        try:
            open(os.path.join(d, "bus"), "w").close()
            env = audioenv.session_audio_env({"XDG_RUNTIME_DIR": d}, 1000)
            self.assertEqual(env["DBUS_SESSION_BUS_ADDRESS"], "unix:path=" + os.path.join(d, "bus"))
            kept = audioenv.session_audio_env({"XDG_RUNTIME_DIR": d, "DBUS_SESSION_BUS_ADDRESS": "x"}, 1000)
            self.assertEqual(kept["DBUS_SESSION_BUS_ADDRESS"], "x")
            self.assertNotIn("XDG_RUNTIME_DIR", audioenv.session_audio_env({}, 987654))
        finally:
            shutil.rmtree(d)


class LockOffTest(unittest.TestCase):
    """Paket: akıllı tahta kilidi pakette yoksa tahta açık kalır; acil durum yine her şeyin üstündedir"""

    def agent(self, plan):
        import threading

        from okulyayin_tahta import service

        a = service.Agent.__new__(service.Agent)
        a.plan = plan
        a.lock = threading.RLock()
        a.offset = 0
        a.unlocked_until = 0
        a.exam = None
        return a

    def test_lock_off_opens_board(self):
        self.assertTrue(self.agent({"lockOff": True}).is_open())
        self.assertFalse(self.agent({}).is_open())

    def test_emergency_wins(self):
        a = self.agent({"lockOff": True, "emergency": {"type": "fire"}})
        self.assertFalse(a.lock_off())
        self.assertFalse(a.is_open())


class GrubTest(unittest.TestCase):
    """Açılış menüsü şifresi: okulun belirlediği özet kurulur; elle konan şifreye dokunulmaz"""

    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.p = grub.Paths(self.root)
        os.makedirs(os.path.dirname(self.p.linux_script))
        os.makedirs(os.path.dirname(self.p.apt_hook))
        os.makedirs(os.path.dirname(self.p.grub_cfg))
        with open(self.p.linux_script, "w") as f:
            f.write('#!/bin/sh\nCLASS="--class gnu-linux --class os"\necho menu\n')
        self.runs = 0

    def tearDown(self):
        shutil.rmtree(self.root)

    def fake_update(self):
        """update-grub yerine: şifre betiği varsa menü şifreli, açılış satırı 10_linux'taki CLASS ile"""
        self.runs += 1
        with open(self.p.linux_script) as f:
            cls = f.read().split('CLASS="')[1].split('"')[0]
        text = "menuentry 'Pardus' {} {{\n}}\n".format(cls)
        if os.path.exists(self.p.pass_script):
            text = "password_pbkdf2 okul x\n" + text
        with open(self.p.grub_cfg, "w") as f:
            f.write(text)

    def test_hash_format(self):
        h = grub.pbkdf2("deneme123")
        self.assertTrue(grub.valid_hash(h))
        self.assertFalse(grub.valid_hash("grub.pbkdf2.sha512.10000.abc.def\npassword x"))

    def test_apply_and_remove_managed(self):
        h = grub.pbkdf2("deneme123")
        self.assertEqual(grub.sync_action(h, self.p), "apply")
        grub.apply(h, self.p, self.fake_update)
        self.assertTrue(grub.boots_without_password(self.p))
        self.assertEqual(grub.managed_hash(self.p), h)
        self.assertIsNone(grub.sync_action(h, self.p))
        self.assertEqual(grub.sync_action(None, self.p), "remove")
        grub.sync(None, self.p, self.fake_update)
        self.assertFalse(os.path.exists(self.p.pass_script))
        with open(self.p.linux_script) as f:
            self.assertNotIn("--unrestricted", f.read())

    def test_manual_password_kept(self):
        grub.apply(grub.pbkdf2("elle1234"), self.p, self.fake_update, managed=False)
        self.assertIsNone(grub.sync_action(None, self.p))
        self.assertTrue(os.path.exists(self.p.pass_script))

    def test_rollback_when_boot_would_ask(self):
        def broken():
            self.runs += 1
            with open(self.p.grub_cfg, "w") as f:
                f.write("password_pbkdf2 okul x\nmenuentry 'Pardus' --class os {\n}\n")

        with self.assertRaises(RuntimeError):
            grub.apply(grub.pbkdf2("deneme123"), self.p, broken)
        self.assertFalse(os.path.exists(self.p.pass_script))
        self.assertIsNone(grub.managed_hash(self.p))


class OsUpdateIndicatorTest(unittest.TestCase):
    """Pardus güncellemesi göstergesi: kilit ekranında hap, ilerleme yüzdesi"""

    def test_chip(self):
        self.assertIsNone(planner.os_update_chip({}))
        self.assertEqual(planner.os_update_chip({"running": True, "progress": 40}), {"state": "running", "progress": 40})
        self.assertEqual(planner.os_update_chip({"running": True}), {"state": "running", "progress": None})
        self.assertEqual(planner.os_update_chip({"reboot": True, "noticed": True}), {"state": "reboot"})

    def test_progress_counts_download_unpack_setup(self):
        lines = ["Get:1 http://depo a 1.0", "Get:2 http://depo b 2.0", "Unpacking a (1.0) ...", "Reading x", "Unpacking b (2.0) ...", "Setting up a (1.0) ...", "Setting up b (2.0) ..."]
        done, pcts = 0, []
        for ln in lines:
            done, p = jobs.upgrade_progress(ln, 2, done)
            pcts.append(p)
        self.assertEqual(pcts, [16, 33, 50, 50, 66, 83, 99])
        self.assertEqual(jobs.upgrade_progress("Get:1 x", 0, 0), (0, 0))


class CatchUpTest(unittest.TestCase):
    """0.29.0: tahta saati sistem saati atlayınca kaymaz; durum yanıtındaki hazırlık yalnızca gösterilmeyenleri ekler"""

    def agent(self):
        import threading
        from unittest import mock

        from okulyayin_tahta import service

        a = service.Agent.__new__(service.Agent)
        a.lock = threading.RLock()
        a.offset = 0
        a.prep = None
        a.prep_seen = set()
        a.pending = {}
        a.plan = {}
        a.exam = None
        a.unlocked_until = None
        return a, mock, service

    def test_clock_ignores_wall_jump(self):
        a, mock, service = self.agent()
        a.mono_base = 1_000_000.0 - 50.0  # sunucu saati 1.000.000 iken monoton sayaç 50
        with mock.patch.object(service.time, "monotonic", return_value=110.0), mock.patch.object(service.time, "time", return_value=1_000_000.0 - 300):
            self.assertAlmostEqual(a.now(), 1_000_060.0)

    def test_prep_only_new(self):
        a, _, _ = self.agent()
        a.set_prep({"files": [{"id": "f1", "name": "a.pdf"}], "links": [{"url": "https://eba.gov.tr", "name": "EBA"}]})
        a.prep_done()
        a.set_prep({"files": [{"id": "f1", "name": "a.pdf"}], "links": [{"url": "https://eba.gov.tr", "name": "EBA"}]}, only_new=True)
        self.assertIsNone(a.prep)
        a.set_prep({"files": [{"id": "f2", "name": "b.pdf"}], "links": []}, only_new=True)
        self.assertEqual(list(a.prep["files"]), ["f2"])


class RemoteOffTest(unittest.TestCase):
    """0.30.0: uzaktan kapatma. Sınav, acil durum ve güncelleme sırasında kapanmaz; toplu kapatmada açık tahta atlanır.
    Sonuç her durumda olay olarak bildirilir (sunucu "kapandı"yı yalnızca tahta bildirince yazar)."""

    def test_refusal(self):
        from okulyayin_tahta import planner

        self.assertIsNone(planner.remote_off_refusal(False, True, False, False, False))
        self.assertIsNone(planner.remote_off_refusal(True, False, False, False, False))
        self.assertEqual(planner.remote_off_refusal(True, True, False, False, False), "tahta derste açık")
        self.assertEqual(planner.remote_off_refusal(False, False, True, False, False), "sınav sürüyor")
        self.assertEqual(planner.remote_off_refusal(False, False, False, True, False), "acil durum var")
        self.assertEqual(planner.remote_off_refusal(False, False, False, False, True), "güncelleme kuruluyor")

    def agent(self):
        import threading

        from okulyayin_tahta import service

        a = service.Agent.__new__(service.Agent)
        a.lock = threading.RLock()
        a.offset = 0
        a.plan = {}
        a.exam = None
        a.unlocked_until = None
        a.os_update = {}
        a.update_state = None
        a.powering_off = False
        a.events = []
        a.save_events = lambda: None
        a.posted = 0

        def post(timeout=15):
            a.posted += 1
            return True

        a.post_status = post
        return a, service

    def test_events(self):
        import os
        from unittest import mock

        a, service = self.agent()
        with mock.patch.dict(os.environ, {"OYT_NO_POWEROFF": "1"}), mock.patch.object(service.lifecycle, "dpkg_running", return_value=False), mock.patch.object(service.subprocess, "run") as run:
            a.remote_off({"by": "Ayşe YILMAZ"})
            self.assertEqual(a.events[-1]["action"], "remote-off")
            self.assertEqual(a.events[-1]["note"], "Ayşe YILMAZ")
            a.plan = {"emergency": {"type": "fire"}}
            a.remote_off({})
            self.assertEqual(a.events[-1]["action"], "remote-off-refused")
            self.assertEqual(a.events[-1]["note"], "acil durum var")
            run.assert_not_called()
        self.assertEqual(a.posted, 2)
