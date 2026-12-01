"""python3 -m unittest discover -s tests (tahta klasöründe)"""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from okulyayin_tahta import crypto, planner  # noqa: E402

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


class PlannerTest(unittest.TestCase):
    def test_bell_status(self):
        self.assertEqual(planner.bell_status(PERIODS, planner.clock_sec("08:00"))["kind"], "before")
        self.assertEqual(planner.bell_status(PERIODS, planner.clock_sec("09:45"))["kind"], "lesson")
        self.assertEqual(planner.bell_status(PERIODS, planner.clock_sec("10:15"))["kind"], "break")
        self.assertEqual(planner.bell_status(PERIODS, planner.clock_sec("11:30"))["kind"], "lunch")
        self.assertEqual(planner.bell_status(PERIODS, planner.clock_sec("13:00"))["kind"], "after")
        self.assertEqual(planner.bell_status([], 0)["kind"], "off")

    def test_lock_view_break(self):
        v = planner.lock_view(PLAN, at("10:15"), 180)
        self.assertEqual(v["clock"], "10:15")
        self.assertEqual(v["ring_label"], "TENEFFÜS")
        self.assertEqual(v["ring"][0], "15:00")
        self.assertEqual(v["headline"], "Sıradaki: 3. ders · 10:30")
        self.assertEqual(v["details"], [("Sınıf", "10-A"), ("Ders", "Fizik"), ("Öğretmen", "Cem Kaya"), ("Nöbetçi", "Burak Demir")] if v.get("announcements") else [("Sınıf", "10-A"), ("Ders", "Fizik"), ("Öğretmen", "Cem Kaya")])
        self.assertEqual(v["place"], "10-A dersliği · 1. Kat")
        self.assertEqual(v["duty"], ("1. Kat", "Burak Demir"))

    def test_offline_unlock_rules(self):
        self.assertEqual(planner.offline_unlock_until("lesson", PLAN, at("09:45"), 180), at("10:10"))
        self.assertIsNone(planner.offline_unlock_until("lesson", PLAN, at("10:15"), 180))
        self.assertEqual(planner.offline_unlock_until("admin", PLAN, at("10:15"), 180), at("10:25"))

    def test_warn(self):
        self.assertEqual(planner.warn_remaining(at("10:10"), at("10:08")), 120)
        self.assertIsNone(planner.warn_remaining(at("10:10"), at("10:05")))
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
        self.assertFalse(planner.update_allowed(st("09:45"), False, False))  # ders
        self.assertFalse(planner.update_allowed(st("13:00"), True, False))  # açık tahta
        self.assertFalse(planner.update_allowed(st("13:00"), False, True))  # sınav ya da acil durum

    def test_lock_view_announcements(self):
        plan = dict(PLAN, announcements=[{"title": "Veli toplantısı", "body": None}])
        v = planner.lock_view(plan, at("10:15"), 180)
        self.assertEqual(v["announcements"][0]["title"], "Veli toplantısı")
        self.assertIsNone(v["duty"])
        self.assertEqual(v["details"][-1], ("Nöbetçi", "Burak Demir"))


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


if __name__ == "__main__":
    unittest.main()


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
        now = at("09:58")
        self.assertEqual(planner.extend_target(at("10:00"), "10:00", now, 180), at("10:02"))
        self.assertEqual(planner.extend_target(at("10:09"), "10:00", now, 180), at("10:10"))
        self.assertIsNone(planner.extend_target(at("10:10"), "10:00", now, 180))
        self.assertIsNone(planner.extend_target(at("10:05"), None, now, 180))

    def test_offline_teacher_code_after_lessons(self):
        day0 = 1796158800
        at = lambda hhmm: day0 + planner.clock_sec(hhmm)
        plan = {"periods": self.PER, "afterHours": {"minutes": 45}}
        self.assertEqual(planner.offline_unlock_until("lesson", plan, at("15:00"), 180), at("15:45"))
        self.assertIsNone(planner.offline_unlock_until("lesson", plan, at("09:15"), 180))

    def test_shutdown_after_minutes_and_idle(self):
        day0 = 1796158800
        at = lambda hhmm: day0 + planner.clock_sec(hhmm)
        plan = {"periods": self.PER, "afterHours": {"minutes": 30, "shutdown": True}}
        self.assertIsNone(planner.shutdown_due(plan, at("10:20"), 180, at("10:00")))
        self.assertEqual(planner.shutdown_due(plan, at("10:31"), 180, at("10:00")), 0)
        self.assertEqual(planner.shutdown_due(plan, at("10:31"), 180, at("10:30")), 240)
        self.assertIsNone(planner.shutdown_due(dict(plan, afterHours={"minutes": 30, "shutdown": False}), at("11:00"), 180, at("10:00")))
