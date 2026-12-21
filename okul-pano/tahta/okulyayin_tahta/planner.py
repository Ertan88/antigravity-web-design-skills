"""Kilit kararı ve kilit ekranının içeriği: saf fonksiyonlar (sunucudaki zil hesabıyla aynı kural).

Tahta, sunucudan aldığı günün planına (zil, dersler, nöbetçi, kilit durumu) bakar. Tahta yalnızca "açık kalma sonu"
(unlocked_until) gelecekteyse açıktır; bunun dışında her zaman kilitlidir. Açma kararını sunucu verir (kim açar
kuralı); internet yoksa tahta ders kodunu yalnızca ders saatinde, idare kodunu her zaman kabul eder.
"""

import re
import calendar
import time

LUNCH_MIN = 30
# Kilitlenmeye bu kadar kala üstte uyarı çıkar ve "+2 dk" açılır (önce açık görünmez; sunucudaki kuralla aynı)
WARN_SEC = 60
# Bu derste kaydedilen dosyayı "Telefona gönder" sorusu daha önce gelir (göndermeye zaman kalsın)
OUTBOX_OFFER_SEC = 120
# Tahtadaki "+2 dk": sunucudaki kuralla aynı (dersin bitişinden en çok 10 dk sonrasına kadar)
EXTEND_STEP_SEC = 120
EXTEND_MAX_SEC = 600
# Dersler bittikten sonra kilitli ve kullanılmayan tahta en az bu kadar kilitli kalınca kapanır
SHUTDOWN_IDLE_SEC = 300
SHUTDOWN_WARN_SEC = 60
# Sınav süresi dolunca "Süre doldu" en çok bu kadar görünür (sunucudaki EXAM_GRACE_MIN ile aynı)
EXAM_GRACE_SEC = 15 * 60
EXAM_SOON_SEC = 5 * 60
EXAM_NOTE = "Sınav kâğıdınıza ad, soyad ve sınıf bilginizi yazmayı unutmayın. Başarılar."
EXAM_END_NOTE = "Sınav bitti. Kâğıdınızı teslim ediniz."


def clock_sec(hhmm):
    h, m = hhmm.split(":")
    return int(h) * 3600 + int(m) * 60


def fmt_clock(sec):
    sec = max(0, int(sec)) % 86400
    return "{:02d}:{:02d}".format(sec // 3600, (sec % 3600) // 60)


def fmt_mmss(sec):
    sec = max(0, int(sec))
    if sec >= 3600:
        return "{}:{:02d}:{:02d}".format(sec // 3600, (sec % 3600) // 60, sec % 60)
    return "{:02d}:{:02d}".format(sec // 60, sec % 60)


TR_MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"]
TR_DAYS = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"]


def fmt_date(now_utc, offset_min):
    """Okulun saatiyle bugünün tarihi (ör. 2 Aralık 2026 Çarşamba)"""
    t = time.gmtime(now_utc + offset_min * 60)
    return "{} {} {} {}".format(t.tm_mday, TR_MONTHS[t.tm_mon - 1], t.tm_year, TR_DAYS[t.tm_wday])


def school_seconds(now_utc, offset_min):
    """Okulun saatiyle günün saniyesi"""
    return int(now_utc + offset_min * 60) % 86400


def sorted_periods(periods):
    return sorted(periods or [], key=lambda p: clock_sec(p["start"]))


def lunch_index(periods, threshold_min=LUNCH_MIN):
    """Günün en uzun arası eşikten uzunsa o arayı izleyen dersin sırası (öğle arası)"""
    best, idx = 0, -1
    for i in range(1, len(periods)):
        gap = clock_sec(periods[i]["start"]) - clock_sec(periods[i - 1]["end"])
        if gap > best:
            best, idx = gap, i
    return idx if best >= threshold_min * 60 else -1


def bell_status(periods, sec, threshold_min=LUNCH_MIN):
    """Sunucudaki computeBellStatus ile aynı: off | before | lesson | break | lunch | after"""
    ps = sorted_periods(periods)
    if not ps:
        return {"kind": "off"}
    first_start = clock_sec(ps[0]["start"])
    if sec < first_start:
        return {"kind": "before", "next": ps[0], "remaining": first_start - sec, "total": None}
    lunch_at = lunch_index(ps, threshold_min)
    for i, p in enumerate(ps):
        start, end = clock_sec(p["start"]), clock_sec(p["end"])
        if start <= sec < end:
            return {"kind": "lesson", "period": p, "next": ps[i + 1] if i + 1 < len(ps) else None, "remaining": end - sec, "total": end - start}
        if i + 1 < len(ps):
            nstart = clock_sec(ps[i + 1]["start"])
            if end <= sec < nstart:
                kind = "lunch" if i + 1 == lunch_at else "break"
                return {"kind": kind, "prev": p, "next": ps[i + 1], "remaining": nstart - sec, "total": nstart - end}
    return {"kind": "after", "last": ps[-1]}


def lesson_info(plan, no):
    for l in plan.get("lessons") or []:
        if l.get("no") == no:
            return l
    return None


def is_unlocked(unlocked_until, now_utc):
    return unlocked_until is not None and now_utc < unlocked_until


def offline_unlock_until(kind, plan, now_utc, offset_min):
    """İnternetsiz kodla açılış (öğretmen ve idare aynı): derste ders sonuna kadar; teneffüs, öğle arası ve ilk dersten
    önce sıradaki ders bitene kadar; dersler bittikten sonra ve ders olmayan günde okulun belirlediği süre (etüt, kurs).
    Açılamıyorsa None."""
    if kind not in ("lesson", "admin"):
        return None
    sec = school_seconds(now_utc, offset_min)
    st = bell_status(plan.get("periods"), sec)
    if st["kind"] == "lesson":
        return now_utc + st["remaining"]
    if plan.get("board", {}).get("breakExempt") and st["kind"] in ("break", "lunch"):
        last = sorted_periods(plan.get("periods"))[-1]
        return now_utc + (clock_sec(last["end"]) - sec)
    if st["kind"] in ("break", "lunch", "before"):
        return now_utc + (clock_sec(st["next"]["end"]) - sec)
    return now_utc + int((plan.get("afterHours") or {}).get("minutes") or 30) * 60


def extend_target(unlocked_until, lesson_end, now_utc, offset_min):
    """Tahtadan "+2 dk" (internet yokken): yeni bitiş ya da uzatılamıyorsa None. Yalnızca kilitlenmeye
    WARN_SEC (1 dk) kala açılır."""
    if unlocked_until is None or not lesson_end or unlocked_until <= now_utc or unlocked_until - now_utc > WARN_SEC:
        return None
    sec = school_seconds(now_utc, offset_min)
    cap = now_utc + (clock_sec(lesson_end) + EXTEND_MAX_SEC - sec)
    nxt = min(unlocked_until + EXTEND_STEP_SEC, cap)
    return nxt if nxt > unlocked_until else None


def shutdown_due(plan, now_utc, offset_min, locked_since):
    """Dersler bitti, kapanma süresi doldu ve tahta en az 5 dakikadır kilitli: kapanmaya kalan saniye (<= 0 hemen),
    kapanma yoksa None. Okul kapattıysa (afterHours.shutdown false) ya da bugün ders yoksa kapanmaz."""
    ah = plan.get("afterHours") or {}
    if not ah.get("shutdown") or locked_since is None:
        return None
    ps = sorted_periods(plan.get("periods"))
    if not ps:
        return None
    sec = school_seconds(now_utc, offset_min)
    at = clock_sec(ps[-1]["end"]) + int(ah.get("minutes") or 30) * 60
    if sec < at:
        return None
    idle_end = locked_since + SHUTDOWN_IDLE_SEC
    return max(0, int(idle_end - now_utc))


def lesson_details(info, board):
    """Ders bilgisi alt alta: sınıf (atölyede o saatte gelen sınıf), ders, öğretmen"""
    if not info:
        return []
    rows = []
    cls = info.get("className") or (board.get("className") if board.get("kind") != "workshop" else None)
    if cls:
        rows.append(("Sınıf", cls))
    if info.get("subject"):
        rows.append(("Ders", info["subject"]))
    if info.get("teachers"):
        rows.append(("Öğretmen", ", ".join(info["teachers"])))
    return rows


def workshop_today(plan, sec, with_class=True):
    """Atölyenin günü (tasarım A): aynı sınıf ve dersin art arda saatleri tek satırda birleşir.
    Her satır: (saat aralığı, "11-B · Ders · Öğretmen", durum) durum: "past", "now" (sürüyor ya da sıradaki), "later"."""
    blocks = []
    for p in sorted_periods(plan.get("periods")):
        info = lesson_info(plan, p.get("no"))
        if not info or not (info.get("subject") or info.get("className")):
            continue
        key = (info.get("className") if with_class else None, info.get("subject"), tuple(info.get("teachers") or []))
        if blocks and blocks[-1]["key"] == key and blocks[-1]["last"] == p["no"] - 1:
            blocks[-1]["end"] = p["end"]
            blocks[-1]["last"] = p["no"]
        else:
            blocks.append({"key": key, "start": p["start"], "end": p["end"], "last": p["no"]})
    rows, marked = [], False
    for b in blocks:
        label = " · ".join(x for x in [b["key"][0], b["key"][1], ", ".join(b["key"][2])] if x)
        if clock_sec(b["end"]) <= sec:
            state = "past"
        elif not marked:
            state, marked = "now", True
        else:
            state = "later"
        rows.append(("{}–{}".format(b["start"], b["end"]), label, state))
    return rows


EXAM_KIND = {"practical": "Uygulama", "common": "Ortak sınav"}


def _norm_area(a):
    return re.sub(r"\s+", "", (a or "").replace("I", "ı").replace("İ", "i").lower())


def exam_day_label(date_iso, today_iso):
    """Sınav günü: Bugün, Yarın ya da "15 Aralık" """
    try:
        d = time.strptime(date_iso, "%Y-%m-%d")
        t = time.strptime(today_iso, "%Y-%m-%d")
    except (TypeError, ValueError):
        return date_iso or ""
    days = round((calendar.timegm(d) - calendar.timegm(t)) / 86400)
    if days == 0:
        return "Bugün"
    if days == 1:
        return "Yarın"
    return "{} {}".format(d.tm_mday, TR_MONTHS[d.tm_mon - 1])


def pano_image_urls(plan):
    """İndirilecek duyuru görselleri: pano açıksa ve duyurular gösteriliyorsa (en çok 5)"""
    pano = (plan or {}).get("pano")
    if not isinstance(pano, dict) or not pano.get("announcements"):
        return []
    urls = []
    for a in (plan.get("announcements") or [])[:5]:
        u = a.get("imageUrl")
        if isinstance(u, str) and (u.startswith("/uploads/") or u.startswith("https://")) and len(u) < 500 and u not in urls:
            urls.append(u)
    return urls


def pano_view(plan, now_utc, offset_min, sec, images=None):
    """Kilit ekranında pano bilgileri (tasarım C): teneffüste ve ders dışında. Kapalıysa ya da gösterecek bir şey
    yoksa None (kilit ekranı eski hâlinde). duty ve exams None ise kart çıkmaz; [] ise "yok" yazar."""
    pano = plan.get("pano")
    if not isinstance(pano, dict):
        return None
    images = images or {}
    anns = []
    if pano.get("announcements"):
        for a in plan.get("announcements") or []:
            if a.get("title"):
                anns.append({"title": a["title"], "body": a.get("body") or "", "image": images.get(a.get("imageUrl")) if a.get("imageUrl") else None})
    ticker = [t for t in (pano.get("ticker") or []) if isinstance(t, str) and t.strip()] if pano.get("ticker") is not None else None
    duty = None
    if isinstance(pano.get("duty"), list):
        own = _norm_area(pano.get("ownArea"))
        rows = [(d.get("area") or "", d.get("teacherName") or "") for d in pano["duty"] if d.get("teacherName")]
        # Tahtanın katı başta (renkli yazılır); diğerleri sunucudaki sırayla
        rows.sort(key=lambda r: 0 if own and _norm_area(r[0]) == own else 1)
        duty = {"rows": rows, "own": rows[0][0] if rows and own and _norm_area(rows[0][0]) == own else None} if rows else None
    exams = None
    if isinstance(pano.get("exams"), list):
        today = time.strftime("%Y-%m-%d", time.gmtime(now_utc + offset_min * 60))
        ends = {p.get("no"): clock_sec(p["end"]) for p in plan.get("periods") or [] if p.get("end")}
        exams = []
        for e in pano["exams"]:
            date = e.get("date") or ""
            if date < today:
                continue
            # Bugün biten sınav yazılmaz
            if date == today and e.get("periodNo") in ends and ends[e["periodNo"]] <= sec:
                continue
            subject = e.get("subject") or ""
            kind = EXAM_KIND.get(e.get("kind"))
            exams.append((exam_day_label(date, today), subject + (" · " + kind if kind else ""), "{}. ders".format(e.get("periodNo"))))
    if not anns and not ticker and duty is None and exams is None:
        return None
    return {"announcements": anns, "ticker": ticker, "duty": duty, "exams": exams}


def lock_view(plan, now_utc, offset_min, images=None):
    """Kilit ekranında görünenler (tasarım A); teneffüste ve ders dışında pano bilgileri (tasarım C)"""
    sec = school_seconds(now_utc, offset_min)
    st = bell_status(plan.get("periods"), sec)
    board = plan.get("board") or {}
    school = plan.get("school") or {}
    room = "{} dersliği".format(board["className"]) if board.get("kind") != "workshop" and board.get("className") else board.get("name")
    view = {
        "school": school.get("name") or "",
        "schoolType": school.get("type") or "",
        "primary": school.get("primary") or "",
        "seconds": "{:02d}".format(int(now_utc + offset_min * 60) % 60),
        "place": " · ".join(x for x in [room, board.get("floor")] if x),
        "clock": fmt_clock(sec),
        "date": fmt_date(now_utc, offset_min),
        "phase": st["kind"],
        "ring": None,
        "ring_label": "",
        "headline": "",
        "subline": "",
        "duty": None,
        # Alt alta bilgi satırları: (başlık, değer) ör. ("Sınıf", "11-A"), ("Ders", "Matematik"), ("Öğretmen", "Ayşe Yılmaz")
        "details": [],
        "band": "Ders saatinde öğretmenler, nöbetçi ve idare karekodu okutarak açar. Teneffüste tahta kilitli kalır."
        if board.get("openers", "all") == "all"
        else "Tahtayı dersin öğretmeni, nöbetçi öğretmen ya da idare açar. Teneffüste tahta kilitli kalır.",
    }
    if board.get("needsSetup"):
        # Kurulum anahtarıyla bağlandı: idare okutarak sınıfını ve katını seçer
        view["headline"] = "Kurulum bekliyor"
        view["subline"] = "İdare karekodu okutarak sınıfı ve katı seçer"
        return view
    if st["kind"] in ("break", "lunch", "before"):
        nxt = st["next"]
        info = lesson_info(plan, nxt["no"])
        view["ring_label"] = {"break": "TENEFFÜS", "lunch": "ÖĞLE ARASI", "before": "DERSE"}[st["kind"]]
        view["ring"] = (fmt_mmss(st["remaining"]), 1.0 - (st["remaining"] / st["total"]) if st.get("total") else 0.0)
        view["headline"] = "Sıradaki: {}. ders · {}".format(nxt["no"], nxt["start"])
        if info:
            view["details"] = lesson_details(info, board)
    elif st["kind"] == "lesson":
        p = st["period"]
        info = lesson_info(plan, p["no"])
        view["ring_label"] = "DERS"
        view["ring"] = (fmt_mmss(st["remaining"]), 1.0 - st["remaining"] / st["total"])
        view["headline"] = "{}. ders · {}–{}".format(p["no"], p["start"], p["end"])
        view["details"] = lesson_details(info, board)
        if not view["details"]:
            view["subline"] = "Öğretmen karekodu okutarak açar"
        # Derste duyuru yok (tasarım C): altta bu tahtanın sıradaki dersi (sınıf tahtasında sınıf adı yazmaz)
        nxt = st.get("next")
        if nxt:
            more = [v for k, v in lesson_details(lesson_info(plan, nxt["no"]), board) if k != "Sınıf" or board.get("kind") == "workshop"]
            view["next"] = " · ".join(["{}. ders {}".format(nxt["no"], nxt["start"])] + more)
        else:
            view["next"] = "Günün son dersi · Bitiş {}".format(p["end"])
    elif st["kind"] == "after":
        view["headline"] = "Dersler bitti"
        view["subline"] = "Etüt ve kurs için öğretmenler karekodla açabilir"
    else:
        view["headline"] = "Bugün ders yok"
        view["subline"] = "Tahta kilitli"
    # Altta günün dersleri: sınıfta ve atölyede aynı başlık (sınıf tahtasında sınıf adı her satırda yazmaz)
    if not board.get("needsSetup"):
        view["today"] = workshop_today(plan, sec, with_class=board.get("kind") == "workshop")
        view["todayTitle"] = "BUGÜNKÜ DERSLER"
    # Nöbetçi üstteki bilgi satırlarında (atölye ve laboratuvarda gösterilmez)
    duty = [] if board.get("kind") == "workshop" else (plan.get("duty") or [])
    anns = [a for a in (plan.get("announcements") or []) if a.get("title")]
    if anns and st["kind"] != "lesson":
        view["announcements"] = anns
    # Pano bilgileri yalnızca ders dışında (derste kilit ekranı değişmez)
    pv = None if st["kind"] == "lesson" else pano_view(plan, now_utc, offset_min, sec, images)
    if pv:
        view["pano"] = pv
        # Durum şeridinin alt satırı: sıradaki dersin adı ve öğretmeni (nöbetçi kartta yazar)
        # Sınıf tahtasında sınıf adı karekod kartında yazar; atölyede o saatte gelen sınıf yazılır
        skip = "Sınıf" if board.get("kind") != "workshop" else None
        view["strip"] = " · ".join(v for k, v in view["details"] if v and k != skip) or view.get("subline", "")
        return view
    if duty and duty[0].get("teacherName"):
        view["details"] = view["details"] + [("Nöbetçi", duty[0]["teacherName"])]
    return view


def exam_active(exam, now_utc):
    """Sınav sürüyor ya da süresi yeni doldu: tahta sınav ekranında kalır (dokunulamaz)"""
    return bool(exam) and now_utc < exam["until"] + EXAM_GRACE_SEC


def exam_view(exam, plan, now_utc, offset_min):
    """Sınav ekranı (tasarım B): halka, kalan süre, ders, başlangıç, bitiş, sınavı başlatan"""
    board = (plan or {}).get("board") or {}
    sec = school_seconds(now_utc, offset_min)
    total = max(1.0, exam["until"] - exam["startedAt"])
    left = exam["until"] - now_utc
    expired = left <= 0
    return {
        "school": ((plan or {}).get("school") or {}).get("name") or "",
        "schoolType": ((plan or {}).get("school") or {}).get("type") or "",
        "primary": ((plan or {}).get("school") or {}).get("primary") or "",
        "seconds": "{:02d}".format(int(now_utc + offset_min * 60) % 60),
        "clock": fmt_clock(sec),
        "title": exam.get("title") or "Sınav",
        "place": " · ".join(x for x in [board.get("className") or board.get("name"), board.get("floor")] if x),
        "note": exam.get("note") or EXAM_NOTE,
        "endNote": exam.get("endNote") or EXAM_END_NOTE,
        "left": "00:00" if expired else fmt_mmss(left),
        "progress": 1.0 if expired else min(1.0, max(0.0, 1.0 - left / total)),
        "state": "expired" if expired else ("soon" if left <= EXAM_SOON_SEC else "running"),
        "start": fmt_clock(school_seconds(exam["startedAt"], offset_min)),
        "end": fmt_clock(school_seconds(exam["until"], offset_min)),
        "by": exam.get("by") or "",
    }


UPDATE_BREAK_MIN_SEC = 5 * 60
# Açık tahtada kurulum için tahtanın en az bu kadar süredir açık olması gerekir (öğretmen dersi yeni başlatıyorsa beklenir)
OPEN_UPDATE_MIN_SEC = 10 * 60
# Tahta açıldıktan (bilgisayar) sonra bu kadar süre kurulmaz: açılış kilidi ve ilk işler bitsin
BOOT_UPDATE_MIN_SEC = 10 * 60
# Hizmete ulaşılamazken (güncellemede yeniden başlıyor) kilit ekranının son durumu koruduğu süre (saniye, tik)
UI_KEEP_OPEN_SEC = 60
UI_KEEP_SEC = 4


def update_allowed(st, is_open, busy, open_safe=False):
    """Güncelleme kurulabilir mi: sınav, acil durum yok; tahta kilitli ya da açıkken kurulması güvenli (bkz.
    open_update_safe). Kurulum yarım dakika kadar sürer; kilit ekranı açık kalır, yalnızca hizmet yeniden başlar.
    Öğretmenin tahtayı açacağı anlar atlanır: teneffüsün son 5 dakikası ve dersin ilk 5 dakikası."""
    if busy or (is_open and not open_safe):
        return False
    if st["kind"] in ("after", "off", "before"):
        return True
    if st["kind"] == "lesson":
        return st.get("total", 0) - st.get("remaining", 0) >= UPDATE_BREAK_MIN_SEC
    return st["kind"] in ("break", "lunch") and st.get("remaining", 0) >= UPDATE_BREAK_MIN_SEC


# Pardus güncellemesi: bütün tahtalara gönderilince her tahta 0-20 dakika arası rastgele bekler (okulun interneti tıkanmaz)
OS_UPDATE_SPREAD_SEC = 20 * 60
# Pardus güncellemesinden sonra yeniden başlatma: teneffüste en az bu kadar süre kalmalı
OS_REBOOT_BREAK_MIN_SEC = 4 * 60


def os_update_allowed(st, is_open, busy):
    """Pardus güncellemesi başlayabilir mi: tahta kilitli, sınav ve acil durum yok, ders dışında (ders başında
    öğretmen tahtayı açsa da kurulum arka planda sürer; yalnızca yeniden başlatma ertelenir)"""
    if busy or is_open:
        return False
    if st["kind"] in ("after", "off", "before"):
        return True
    return st["kind"] in ("break", "lunch") and st.get("remaining", 0) >= UPDATE_BREAK_MIN_SEC


def os_update_chip(u):
    """Kilit ekranındaki Pardus güncellemesi hapı: {"state": "running", "progress": yüzde} ya da {"state": "reboot"}"""
    u = u or {}
    if u.get("running"):
        p = u.get("progress")
        return {"state": "running", "progress": int(p) if isinstance(p, (int, float)) else None}
    if u.get("reboot"):
        return {"state": "reboot"}
    return None


def os_reboot_allowed(st, is_open, busy, lock_off=False):
    """Güncellemeden sonra kendiliğinden yeniden başlatma: kilitli, sınav ve acil durum yok, ders dışında. Kilidi
    olmayan tahta hep açık görünür: yalnızca okul saatleri dışında (derslerden önce ya da sonra) yeniden başlar;
    teneffüste biri tahtayı kullanıyor olabilir."""
    if busy:
        return False
    if lock_off:
        return st["kind"] in ("after", "off", "before")
    if is_open:
        return False
    if st["kind"] in ("after", "off", "before"):
        return True
    return st["kind"] in ("break", "lunch") and st.get("remaining", 0) >= OS_REBOOT_BREAK_MIN_SEC


def os_reboot_done(u, boot, booted_at):
    """Bekleyen yeniden başlatma, bilgisayar kapanıp açıldığı için zaten yapılmış mı (güncelleme uygulanmıştır).
    Kayıtta güncellemenin bittiği açılışın kimliği varsa o karşılaştırılır. Eski kayıtta (0.30.1 öncesi) kimlik
    yoksa güncellemenin bittiği an (checkedAt) bu açılıştan önceyse yapılmış sayılır."""
    u = u or {}
    if not u.get("reboot"):
        return False
    if u.get("rebootBoot"):
        return bool(boot) and u["rebootBoot"] != boot
    at = parse_stamp(u.get("checkedAt"))
    return at is not None and booted_at is not None and at < booted_at


def parse_stamp(s):
    """"2026-12-21T09:15:00Z" → UTC saniye; okunamazsa None"""
    try:
        return calendar.timegm(time.strptime(str(s), "%Y-%m-%dT%H:%M:%SZ"))
    except (TypeError, ValueError):
        return None


def remote_off_refusal(bulk, is_open, exam, emergency, updating):
    """Uzaktan kapatma (0.30.0) yapılmazsa nedeni, yapılırsa None. Toplu kapatmada açık tahta (ders sürüyor) atlanır;
    tek tahtayı açan öğretmen ya da idare bilerek kapatır. Sınav, acil durum ve güncelleme kurulurken hiç kapanmaz."""
    if updating:
        return "güncelleme kuruluyor"
    if exam:
        return "sınav sürüyor"
    if emergency:
        return "acil durum var"
    if bulk and is_open:
        return "tahta derste açık"
    return None


def open_update_safe(opened_for, playing, transferring):
    """Açık tahtada kurulum güvenli mi: açılalı en az 10 dakika olmuş, ses ya da video çalmıyor, dosya inmiyor ya da
    telefona gönderilmiyor. Açılış anı bilinmiyorsa (hizmet yeniden başladıysa) beklenir."""
    return opened_for is not None and opened_for >= OPEN_UPDATE_MIN_SEC and not playing and not transferring


def ui_keep_state(last, miss):
    """Hizmet yanıt vermiyorsa kilit ekranı son durumu korur mu. Güncellemede hizmet birkaç saniye yeniden başlar:
    açık tahtada 1 dakikaya kadar açık kalır (öğretmenin ekranı kilitlenmesin), diğer durumlarda 4 saniye; sonra
    güvenli taraf: kilitli."""
    if not last:
        return False
    return miss <= (UI_KEEP_OPEN_SEC if last.get("mode") == "unlocked" else UI_KEEP_SEC)


def warn_remaining(unlocked_until, now_utc):
    """Açık tahtada kilitlenmeye kalan süre uyarı aralığındaysa saniye, değilse None"""
    if unlocked_until is None:
        return None
    left = unlocked_until - now_utc
    return int(left) if 0 < left <= WARN_SEC else None


def outbox_offer(unlocked_until, now_utc):
    """Kaydedilen dosyayı telefona gönderme sorusunun zamanı geldi mi (kilitlenmeye 2 dk ve daha az)"""
    if unlocked_until is None:
        return False
    return 0 < unlocked_until - now_utc <= OUTBOX_OFFER_SEC


# ---------- Gürültü uyarısı ----------

# Hassasiyete göre eşik (dBFS, mikrofonun tam ölçeğine göre): az hassas daha yüksek ses ister
NOISE_DB = {"low": -12.0, "mid": -18.0, "high": -24.0}
NOISE_WINDOW_SEC = 6.0  # son 6 saniyenin
NOISE_RATIO = 0.6  # en az %60'ı eşiğin üstündeyse (tek bir kapı çarpması uyarı vermez)
NOISE_COOLDOWN_SEC = 90  # iki uyarı arasında en az
NOISE_CARD_SEC = 6  # uyarı kartı ekranda kalır


def noise_watch(plan, now_utc, offset_min):
    """Gürültü ölçülür mü: okul (ve tahta) açtıysa; teneffüs, öğle arası ya da ders saatinde (tahta kilitliyse boş
    ders). Ders öncesi, sonrası ve ders olmayan gün ölçülmez. Kilitli olup olmadığına çağıran bakar."""
    n = (plan or {}).get("noise") or {}
    if not n.get("on"):
        return None
    st = bell_status(plan.get("periods"), school_seconds(now_utc, offset_min))
    if st["kind"] not in ("break", "lunch", "lesson"):
        return None
    return n.get("level") if n.get("level") in NOISE_DB else "mid"


class NoiseDetector:
    """Ses düzeyleri (dBFS, zamanla) gelir; son pencerenin çoğu eşiğin üstündeyse ve bekleme süresi geçtiyse uyarır.
    Ses kaydedilmez: yalnızca o anki düzey tutulur, birkaç saniyelik pencere dışındakiler atılır."""

    def __init__(self):
        self.samples = []
        self.last_alert = -1e9

    def reset(self):
        self.samples = []

    def feed(self, db, t, level):
        threshold = NOISE_DB.get(level, NOISE_DB["mid"])
        self.samples.append((t, db >= threshold))
        self.samples = [x for x in self.samples if x[0] > t - NOISE_WINDOW_SEC]
        span = self.samples[-1][0] - self.samples[0][0]
        if span < NOISE_WINDOW_SEC * 0.8 or t - self.last_alert < NOISE_COOLDOWN_SEC:
            return False
        loud = sum(1 for _, x in self.samples if x)
        if loud >= len(self.samples) * NOISE_RATIO:
            self.last_alert = t
            self.samples = []
            return True
        return False


def level_db(pcm):
    """16 bit işaretli, tek kanallı ham sesin düzeyi (dBFS); sessizlik -90"""
    import array

    a = array.array("h")
    a.frombytes(pcm[: len(pcm) - len(pcm) % 2])
    if not a:
        return -90.0
    import math

    rms = math.sqrt(sum(x * x for x in a) / len(a))
    return 20 * math.log10(rms / 32768.0) if rms > 0 else -90.0


# ---------- Oturum temizliği ----------


def session_after_unlock(sess, who, enabled):
    """Tahta açıldı: önceki kişiden başka biri (ya da kimliği bilinmeyen, ör. internetsiz kod) açtıysa temizlik
    gerekir. Aynı öğretmen sonraki derste yeniden açarsa hiçbir şey silinmez. (yeni durum, temizlik gerekli mi)"""
    sess = dict(sess or {})
    need = bool(enabled and sess.get("dirty") and (not who or who != sess.get("who")))
    sess.update({"who": who or None, "dirty": True})
    return sess, need


def session_end_of_day(sess, enabled, kind, is_open):
    """Gün sonu (dersler bitti ya da ders yok) ve tahta kilitli: kullanıldıysa temizlenir"""
    sess = dict(sess or {})
    if enabled and sess.get("dirty") and not is_open and kind in ("after", "off"):
        return {"who": None, "dirty": False}, True
    return sess, False


# Kilit ekranı arka planı (panelde seçilir): üç duraklı radyal geçiş renkleri; "teal" eski varsayılan görünümdür
LOCK_THEMES = {
    "teal": ((0.075, 0.25, 0.42), (0.043, 0.10, 0.18), (0.03, 0.067, 0.114)),
    "purple": ((0.30, 0.14, 0.44), (0.13, 0.06, 0.21), (0.07, 0.04, 0.12)),
    "blue": ((0.10, 0.30, 0.66), (0.05, 0.12, 0.28), (0.03, 0.06, 0.15)),
    "brown": ((0.42, 0.24, 0.11), (0.18, 0.10, 0.05), (0.09, 0.05, 0.03)),
    "gray": ((0.27, 0.30, 0.34), (0.11, 0.12, 0.14), (0.06, 0.07, 0.08)),
}
# Görsel üstündeki koyulaştırma (1 az … 4 çok): yazılar her görselde okunsun
LOCK_DIM = {1: 0.30, 2: 0.45, 3: 0.60, 4: 0.75}


def lock_bg(bg):
    """Planın lockBg alanı: bilinmeyen tema teal, koyulaştırma 1-4"""
    bg = bg or {}
    theme = bg.get("theme") if bg.get("theme") in LOCK_THEMES or bg.get("theme") == "image" else "teal"
    try:
        dim = min(4, max(1, int(bg.get("dim") or 3)))
    except (TypeError, ValueError):
        dim = 3
    url = bg.get("imageUrl") if theme == "image" and isinstance(bg.get("imageUrl"), str) else None
    if theme == "image" and not url:
        theme = "teal"
    return {"theme": theme, "imageUrl": url, "dim": dim}


def safe_link(url):
    """Telefondan gelen site adresi: yalnızca http ve https, boşluksuz ve kısa (dosya ve program adresleri açılmaz)"""
    if not isinstance(url, str) or len(url) > 1000 or not re.match(r"^https?://[^\s/@]+\.[^\s/@]+", url):
        return None
    if any(c in url for c in "\n\r\t \"'`<>\\"):
        return None
    return url


def safe_folder(name):
    """Ders hazırlığı dosyalarının klasör adı (dersin adı): yol ayırıcı, gizli ad ve denetim karakteri olmaz"""
    if not isinstance(name, str):
        return None
    name = re.sub(r"[\x00-\x1f/\\:*?\"<>|]", " ", name)
    name = re.sub(r"\s+", " ", name).strip().strip(".").strip()[:60]
    return name or None


def now():
    return time.time()
