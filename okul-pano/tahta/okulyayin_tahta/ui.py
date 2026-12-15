"""Kilit ekranı (kullanıcı oturumu, XDG autostart): tasarım A "Okul vitrini".

Tam ekran, her şeyin üstünde; kilitliyken klavye, fare ve dokunma bu pencereye yakalanır (kısayollar, Alt+F4, menü
çalışmaz). Açıkken pencere gizlenir; kilitlenmeye 2 dakika kala altta uyarı bandı çıkar. Bütün bilgi hizmetten (yerel
soket) gelir; bu süreç hiçbir gizli bilgi tutmaz.
"""

import json
import math
import os
import re
import filecmp
import shutil
import subprocess
import socket
import sys
import tempfile
import threading
import time
import wave

import cairo
import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
gi.require_version("Pango", "1.0")
gi.require_version("PangoCairo", "1.0")
from gi.repository import Gdk, GdkPixbuf, Gio, GLib, Gtk, Pango, PangoCairo  # noqa: E402

from . import VERSION, audioenv, crypto, outbox, planner, qrcodegen, sessions  # noqa: E402

audioenv.session_audio_env()


SOCKET_PATH = os.environ.get("OYT_SOCKET", "/run/okulyayin-tahta/ui.sock")
FONT = "Plus Jakarta Sans, Noto Sans, DejaVu Sans"
# Yazı boyutu piksel olarak verilir (96 dpi'deki punto karşılığı): sistemin yazı ölçeği ya da dpi ayarı değişince
# (ilk kurulumda Pardus bunu açılıştan sonra ayarlayabiliyor) yazılar büyüyüp küçülmez, düzen kaymaz
PX_PER_PT = 96 / 72.0


def font_desc(size, weight):
    desc = Pango.FontDescription.from_string(FONT)
    desc.set_absolute_size(max(1, int(size)) * PX_PER_PT * Pango.SCALE)
    desc.set_weight(weight)
    return desc


def system_stopping():
    """Bilgisayar kapanıyor ya da yeniden başlıyor mu"""
    try:
        out = subprocess.run(["systemctl", "is-system-running"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=2, universal_newlines=True).stdout
        return out.strip() == "stopping"
    except Exception:
        return False

INK = (1, 1, 1)
GOLD = (0.96, 0.72, 0.24)
GREEN = (0.37, 0.83, 0.60)
# Kilit ekranındaki sayı dokununca bu kadar görünür (tasarım 1A)
ORANGE = (0.98, 0.55, 0.22)
OPENING_SEC = 2.2
RED = (0.96, 0.33, 0.33)
TEAL = (0.055, 0.37, 0.40)


class Client:
    """Hizmetle satır satır JSON"""

    def __init__(self):
        self.sock = None
        self.buf = b""

    def call(self, msg):
        for _ in range(2):
            try:
                if self.sock is None:
                    self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
                    self.sock.settimeout(2)
                    self.sock.connect(SOCKET_PATH)
                    self.buf = b""
                self.sock.sendall((json.dumps(msg) + "\n").encode("utf-8"))
                while b"\n" not in self.buf:
                    chunk = self.sock.recv(65536)
                    if not chunk:
                        raise OSError("kapandı")
                    self.buf += chunk
                line, self.buf = self.buf.split(b"\n", 1)
                return json.loads(line.decode("utf-8"))
            except (OSError, ValueError):
                try:
                    if self.sock:
                        self.sock.close()
                finally:
                    self.sock = None
        return None


def text(cr, s, x, y, size, color=INK, weight=Pango.Weight.BOLD, alpha=1.0, align="left", max_w=None, lines=None, spacing=0):
    layout = PangoCairo.create_layout(cr)
    desc = font_desc(size, weight)
    layout.set_font_description(desc)
    layout.set_text(s, -1)
    if spacing:
        attrs = Pango.AttrList()
        attrs.insert(Pango.attr_letter_spacing_new(int(spacing * Pango.SCALE)))
        layout.set_attributes(attrs)
    if max_w:
        layout.set_width(int(max_w * Pango.SCALE))
        layout.set_ellipsize(Pango.EllipsizeMode.END)
        if lines:
            # Birden çok satıra kırılır; sığmayan son satır "…" ile biter
            layout.set_wrap(Pango.WrapMode.WORD_CHAR)
            layout.set_height(-lines)
    w, h = layout.get_pixel_size()
    if lines and max_w and align == "center":
        # Çok satırlı ortalı metin: satırlar kutunun içinde ortalanır
        layout.set_alignment(Pango.Alignment.CENTER)
        x -= max_w / 2
    elif align == "right":
        x -= w
    elif align == "center":
        x -= w / 2
    cr.set_source_rgba(color[0], color[1], color[2], alpha)
    cr.move_to(x, y)
    PangoCairo.show_layout(cr, layout)
    return w, h


def measure_wrap(cr, s, size, max_w, weight=Pango.Weight.BOLD):
    """Sözcükten kırılınca yükseklik, satır sayısı ve bir sözcüğün genişliğe sığmayıp sığmadığı"""
    layout = PangoCairo.create_layout(cr)
    desc = font_desc(size, weight)
    layout.set_font_description(desc)
    layout.set_text(s, -1)
    layout.set_width(int(max_w * Pango.SCALE))
    layout.set_wrap(Pango.WrapMode.WORD)
    w, h = layout.get_pixel_size()
    return h, layout.get_line_count(), w > max_w + 1


def tr_upper(s):
    return (s or "").replace("i", "İ").replace("ı", "I").upper()


def rrect(cr, x, y, w, h, r):
    cr.new_sub_path()
    cr.arc(x + w - r, y + r, r, -math.pi / 2, 0)
    cr.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    cr.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
    cr.arc(x + r, y + r, r, math.pi, 3 * math.pi / 2)
    cr.close_path()


def glass(cr, x, y, w, h, r):
    rrect(cr, x, y, w, h, r)
    cr.set_source_rgba(1, 1, 1, 0.08)
    cr.fill_preserve()
    cr.set_source_rgba(1, 1, 1, 0.14)
    cr.set_line_width(1.5)
    cr.stroke()


_logo_cache = {}


def hex_rgb(h, default=(0.12, 0.55, 0.68)):
    try:
        h = h.lstrip("#")
        return tuple(int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
    except (ValueError, AttributeError, IndexError):
        return default


def draw_school_icon(cr, cx, cy, size, color):
    """Logo yoksa okul simgesi (panodaki gibi): çatı, bina, kapı"""
    cr.save()
    cr.set_source_rgba(color[0], color[1], color[2], 1)
    cr.set_line_width(size * 0.07)
    cr.set_line_join(1)
    u = size / 2
    cr.move_to(cx - u * 0.9, cy - u * 0.25)
    cr.line_to(cx, cy - u * 0.85)
    cr.line_to(cx + u * 0.9, cy - u * 0.25)
    cr.stroke()
    cr.rectangle(cx - u * 0.7, cy - u * 0.25, u * 1.4, u * 1.05)
    cr.stroke()
    cr.rectangle(cx - u * 0.18, cy + u * 0.35, u * 0.36, u * 0.45)
    cr.fill()
    cr.restore()


def draw_logo_badge(cr, bx, by, box, s, primary, logo):
    """Panodaki logo kutusu: okul renginde zemin ve çerçeve, içinde logo (yoksa okul simgesi)"""
    rrect(cr, bx, by, box, box, box * 0.23)
    cr.set_source_rgba(primary[0], primary[1], primary[2], 0.24)
    cr.fill_preserve()
    cr.set_source_rgba(primary[0], primary[1], primary[2], 0.35)
    cr.set_line_width(1.5)
    cr.stroke()
    inner = box * 0.875
    pix = None
    if logo:
        try:
            key = (logo, os.path.getmtime(logo), int(inner))
            pix = _logo_cache.get(key)
            if pix is None:
                pix = GdkPixbuf.Pixbuf.new_from_file_at_scale(logo, int(inner), int(inner), True)
                if len(_logo_cache) > 6:
                    _logo_cache.clear()
                _logo_cache[key] = pix
        except Exception:
            pix = None
    if pix is not None:
        Gdk.cairo_set_source_pixbuf(cr, pix, bx + (box - pix.get_width()) / 2, by + (box - pix.get_height()) / 2)
        cr.paint()
    else:
        draw_school_icon(cr, bx + box / 2, by + box / 2, box * 0.52, (0.85, 0.9, 1.0))


def draw_opening(cr, w, h, s, v, logo, progress):
    """Tahta açılırken (2 sn): okul logosu ve adı, "ETKİLEŞİMLİ TAHTA AÇILIYOR", dolan çubuk; sonra kaybolur"""
    g = cairo_radial(cr, w, h)
    cr.set_source(g)
    cr.paint()
    primary = hex_rgb(v.get("primary") or "#1f8bad")
    box = 150 * s
    draw_logo_badge(cr, (w - box) / 2, h * 0.24, box, s, primary, logo)
    text(cr, tr_upper(v.get("school", "")), w / 2, h * 0.24 + box + 30 * s, 40 * s, weight=Pango.Weight.HEAVY, align="center", max_w=w - 200 * s)
    if v.get("schoolType"):
        mix = tuple(0.62 + 0.38 * c for c in primary)
        text(cr, tr_upper(v["schoolType"]), w / 2, h * 0.24 + box + 92 * s, 19 * s, color=mix, weight=Pango.Weight.SEMIBOLD, align="center", spacing=1.2 * s)
    text(cr, "ETKİLEŞİMLİ TAHTA AÇILIYOR", w / 2, h * 0.66, 30 * s, align="center", spacing=4 * s)
    bw = 520 * s
    bx, by = (w - bw) / 2, h * 0.66 + 70 * s
    rrect(cr, bx, by, bw, 10 * s, 5 * s)
    cr.set_source_rgba(1, 1, 1, 0.16)
    cr.fill()
    rrect(cr, bx, by, max(10 * s, bw * min(1.0, progress)), 10 * s, 5 * s)
    cr.set_source_rgb(*GREEN)
    cr.fill()


def cairo_radial(cr, w, h):
    import cairo

    g = cairo.RadialGradient(w / 2, h * 0.45, 0, w / 2, h * 0.45, max(w, h) * 0.7)
    g.add_color_stop_rgb(0, 0.07, 0.25, 0.29)
    g.add_color_stop_rgb(1, 0.02, 0.05, 0.08)
    return g


def draw_header(cr, w, s, pad, v, logo, live=None):
    """Üst satır panodaki gibi: logo kutusu (96 px, köşeleri 22 px, okul renginde), büyük harfle okul adı ve türü.
    Sağda saniyeli saat (derslik karekod kartının altında büyük yazılır)."""
    primary = hex_rgb(v.get("primary") or "#1f8bad")
    box = 96 * s
    bx, by = pad, pad - 8 * s
    draw_logo_badge(cr, bx, by, box, s, primary, logo)
    tx = bx + box + 20 * s
    tw = w - tx - 560 * s
    text(cr, tr_upper(v.get("school", "")), tx, by - 2 * s, 43 * s, weight=Pango.Weight.HEAVY, max_w=tw, spacing=-0.6 * s)
    if v.get("schoolType"):
        mix = tuple(0.62 * 1 + 0.38 * c for c in primary)
        text(cr, tr_upper(v["schoolType"]), tx, by + 60 * s, 19.5 * s, color=mix, weight=Pango.Weight.SEMIBOLD, max_w=tw, spacing=1.2 * s)
    # Saat: saat ve dakika büyük, saniye küçük. Her saniye yalnızca bu bölge yeniden çizilir (live).
    def clock_part(c, vv):
        clock = vv.get("clock", "")
        sec = vv.get("seconds", "")
        sw, _ = text(c, sec, -10000, -10000, 40 * s, alpha=0.6) if sec else (0, 0)
        text(c, clock, w - pad - (sw + 6 * s if sec else 0), pad - 22 * s, 82 * s, align="right")
        if sec:
            text(c, sec, w - pad, pad + 34 * s, 40 * s, alpha=0.6, align="right")

    if live:
        live((int(w - 560 * s), int(pad - 30 * s), int(560 * s), int(118 * s)), clock_part)
    else:
        clock_part(cr, v)
    # Saatin altında tarih
    if v.get("date"):
        text(cr, v["date"], w - pad, pad + 90 * s, 22 * s, alpha=0.75, weight=Pango.Weight.SEMIBOLD, align="right")


def pw_key(c, shift):
    """Ekran klavyesindeki harf: Shift ile Türkçe büyük harf (i → İ, ı → I)"""
    if not shift:
        return c
    return {"i": "İ", "ı": "I"}.get(c, c.upper())


def draw_brand(cr, cx, y, s, left=False, size=1.0):
    """okulyayın logosu ve yazısı (uygulamadaki renklerle); left=True ise cx sol kenardır"""
    m = 40 * s * size
    k = m / 64.0
    fs = 24 * s * size
    wd, _ = text(cr, "okul", -10000, -10000, fs, weight=Pango.Weight.HEAVY)
    wy, _ = text(cr, "yayın", -10000, -10000, fs, weight=Pango.Weight.HEAVY)
    total = m + 12 * s * size + wd + wy
    x = cx if left else cx - total / 2
    cr.save()
    cr.translate(x, y)
    cr.scale(k, k)
    rrect(cr, 0, 0, 64, 64, 15)
    cr.set_source_rgb(0.055, 0.369, 0.4)
    cr.fill()
    cr.set_source_rgb(1, 1, 1)
    cr.set_line_width(3.5)
    rrect(cr, 9, 16, 46, 30, 7)
    cr.stroke()
    rrect(cr, 15, 22, 7, 18, 2)
    cr.fill()
    rrect(cr, 25, 22, 24, 18, 2.5)
    cr.fill()
    cr.set_source_rgb(0.055, 0.369, 0.4)
    cr.move_to(34, 26.5)
    cr.line_to(41.5, 31)
    cr.line_to(34, 35.5)
    cr.close_path()
    cr.fill()
    cr.arc(52, 15, 5.5, 0, 2 * math.pi)
    cr.set_source_rgb(0.96, 0.72, 0.24)
    cr.fill_preserve()
    cr.set_source_rgb(0.055, 0.369, 0.4)
    cr.set_line_width(3)
    cr.stroke()
    cr.set_source_rgb(1, 1, 1)
    rrect(cr, 25, 50, 14, 3.5, 1.75)
    cr.fill()
    cr.restore()
    tx = x + m + 12 * s * size
    ty = y + (m - fs * 1.45) / 2
    text(cr, "okul", tx, ty, fs, weight=Pango.Weight.HEAVY)
    text(cr, "yayın", tx + wd, ty, fs, weight=Pango.Weight.HEAVY, color=(0.96, 0.72, 0.24))


class LockWindow(Gtk.Window):
    def __init__(self, app, monitor, primary):
        # Açılır pencere (pencere yöneticisinin dışında): görev çubuğu dahil her şeyin üstünde durur
        super().__init__(type=Gtk.WindowType.POPUP)
        self.app = app
        self.primary = primary
        self.set_decorated(False)
        self.set_keep_above(True)
        self.set_skip_taskbar_hint(True)
        self.set_skip_pager_hint(True)
        self.set_type_hint(Gdk.WindowTypeHint.SPLASHSCREEN)
        geo = monitor.get_geometry()
        self.move(geo.x, geo.y)
        self.set_default_size(geo.width, geo.height)
        self.connect("delete-event", lambda *a: True)
        self.area = Gtk.DrawingArea()
        self.area.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.TOUCH_MASK)
        self.area.connect("draw", self.on_draw)
        self.area.connect("button-press-event", self.on_press)
        self.area.connect("touch-event", self.on_touch)
        self.add(self.area)
        self.hits = []
        self.monitor = monitor
        self.ticker_rect = None
        self.ticker_args = None
        # Kilit ekranı bir kez resme çizilip saklanır (frame); her saniye ve her karede yalnızca değişen parçalar
        # (saat, sayaç halkası, karekod çubuğu, kayan yazı) bu resmin üstüne çizilir. Ekranın tamamı yalnızca içerik
        # değişince yeniden çizilir: zayıf işlemcide tam çizim kareleri kaçırır, kayan yazı takılır.
        self.building = False
        self.live_parts = []
        self.frame = None
        self.frame_key = None
        self.frame_hits = []
        self.cur_cr = None
        self.cur_view = {}
        # Kayan yazı ekranın yenilenmesiyle aynı anda ilerler (50 ms'lik sayaç takılarak kayar)
        self.area.add_tick_callback(self.on_frame)
        self.connect("key-press-event", self.on_key)

    # ---------- çizim ----------

    def on_frame(self, widget, clock):
        FRAME_TIME[0] = clock.get_frame_time() / 1e6
        if self.primary and self.get_visible():
            if self.ticker_rect:
                widget.queue_draw_area(*self.ticker_rect)
            # Saklanan ekranda karekod çubuğu da her karede akıcı azalır (yalnızca kendi bölgesi)
            if self.frame_key is not None and getattr(self, "bar_rect", None):
                widget.queue_draw_area(*self.bar_rect)
        return True

    def live(self, rect, fn):
        """Sık değişen parça: saklanan ekran çizilirken yalnızca kaydedilir, her yenilemede üstüne çizilir"""
        if self.building:
            self.live_parts.append((rect, fn))
        else:
            fn(self.cur_cr, self.cur_view)

    def cacheable(self, st):
        """Saklanan ekran yalnızca sade kilit ekranında: tuş takımı, anons, gürültü kartı, internet uyarısı (yanıp söner)
        ve karekod sayısı (geri sayım) gösterilirken her şey eskisi gibi baştan çizilir"""
        now = time.monotonic()
        return (
            st.get("mode") == "locked" and bool(st.get("view")) and self.primary and st.get("online")
            and not self.app.opening_until and self.app.keypad is None and not st.get("notice")
            and self.app.noise_until <= now and not self.app.number_shown
        )

    def key_for(self, st, w, h, sf):
        """Saklanan ekranın anahtarı: saniyelik değerler (saat, halka, karekod süresi) dışındaki her şey"""
        v = dict(st.get("view") or {})
        v["ring"] = bool(v.get("ring"))
        v.pop("clock", None)
        v.pop("seconds", None)
        rest = {k: x for k, x in st.items() if k not in ("view", "qrLeft")}
        # Duyurular sırayla döner (panoda 10, eski düzende 8 saniyede bir)
        t = time.time()
        if (v.get("pano") or {}).get("announcements"):
            turn = int(t // 10)
        elif v.get("announcements"):
            turn = int(t // 8)
        else:
            turn = 0
        return json.dumps([v, rest, turn, w, h, sf], sort_keys=True, default=str)

    def refresh(self):
        """Saniyelik yenileme: içerik aynıysa yalnızca canlı parçalar, değiştiyse bütün ekran"""
        st = self.app.state or {}
        a = self.area
        if self.frame is not None and self.frame_key is not None and self.cacheable(st) and self.key_for(st, a.get_allocated_width(), a.get_allocated_height(), a.get_scale_factor()) == self.frame_key:
            for r, _ in self.live_parts:
                a.queue_draw_area(*r)
        else:
            a.queue_draw()

    def draw_cached(self, widget, cr, w, h, s, st):
        sf = widget.get_scale_factor()
        key = self.key_for(st, w, h, sf)
        if self.frame is None or key != self.frame_key:
            surf = cairo.ImageSurface(cairo.FORMAT_RGB24, int(w * sf), int(h * sf))
            surf.set_device_scale(sf, sf)
            c = cairo.Context(surf)
            self.hits = []
            self.live_parts = []
            self.building = True
            try:
                paint_background(c, w, h, st.get("lockBg"))
                self.draw_locked(c, w, h, s, st)
                if st.get("shutdownIn") is not None:
                    draw_notice_band(c, w, s, {"text": "Dersler bitti. Tahta {} sonra kapanacak.".format(_mmss(st["shutdownIn"])), "sub": "Kullanmak için karekodu okutun; tahta açılınca kapanmaz."})
            finally:
                self.building = False
            self.frame, self.frame_key, self.frame_hits = surf, key, self.hits
        self.hits = self.frame_hits
        cr.set_source_surface(self.frame, 0, 0)
        cr.paint()
        x1, y1, x2, y2 = cr.clip_extents()
        v = st.get("view") or {}
        for (rx, ry, rw, rh), fn in self.live_parts:
            if rx < x2 and rx + rw > x1 and ry < y2 and ry + rh > y1:
                fn(cr, v)

    def ticker_only(self, cr, st):
        """Yalnızca kayan yazının bölgesi yeniden çiziliyorsa ekranın geri kalanı baştan çizilmez"""
        r, args = self.ticker_rect, self.ticker_args
        if not r or not args or self.app.keypad is not None or st.get("notice") or self.app.noise_until > time.monotonic():
            return False
        try:
            rects = cr.copy_clip_rectangle_list()
        except Exception:
            return False
        x, y, rw, rh = r
        return bool(rects) and all(q.x >= x and q.y >= y and q.x + q.width <= x + rw and q.y + q.height <= y + rh for q in rects)

    def on_draw(self, widget, cr):
        w, h = widget.get_allocated_width(), widget.get_allocated_height()
        s = min(w / 1920.0, h / 1080.0)
        st = self.app.state or {}
        mode = st.get("mode")
        if self.cacheable(st):
            self.draw_cached(widget, cr, w, h, s, st)
            return
        self.frame = None
        self.frame_key = None
        self.live_parts = []
        if mode == "locked" and self.ticker_only(cr, st):
            paint_background(cr, w, h, st.get("lockBg"))
            draw_ticker(cr, *self.ticker_args)
            return
        self.hits = []
        # Okulun seçtiği arka plan yalnızca kilit ekranında; sınav, acil durum ve bağlama ekranı her zaman aynı
        paint_background(cr, w, h, st.get("lockBg") if mode == "locked" else None)
        if self.app.opening_until and self.primary:
            p = 1.0 - max(0.0, self.app.opening_until - time.monotonic()) / OPENING_SEC
            draw_opening(cr, w, h, s, self.app.opening_view or {}, self.app.opening_logo, p)
            return
        if mode == "emergency":
            self.draw_emergency(cr, w, h, s, st.get("emergency") or {})
            return
        notice = st.get("notice")
        if notice and notice.get("full"):
            draw_full_notice(cr, w, h, s, notice)
            return
        if not self.primary:
            if mode == "exam":
                e = st.get("exam") or {}
                text(cr, "SINAV · KALAN SÜRE", w / 2, h / 2 - 150 * s, 30 * s, alpha=0.7, align="center")
                text(cr, e.get("left", ""), w / 2, h / 2 - 100 * s, 180 * s, align="center")
                return
            v = st.get("view") or {}
            text(cr, v.get("clock", ""), w / 2, h / 2 - 90 * s, 140 * s, align="center")
            return
        if mode == "exam":
            self.draw_exam(cr, w, h, s, st.get("exam") or {})
            return
        if mode == "pairing" or st == {}:
            self.draw_pairing(cr, w, h, s, st)
        else:
            self.draw_locked(cr, w, h, s, st)
            if self.app.keypad is not None:
                self.draw_keypad(cr, w, h, s)
        if notice:
            draw_notice_band(cr, w, s, notice)
        elif st.get("shutdownIn") is not None and mode == "locked":
            draw_notice_band(cr, w, s, {"text": "Dersler bitti. Tahta {} sonra kapanacak.".format(_mmss(st["shutdownIn"])), "sub": "Kullanmak için karekodu okutun; tahta açılınca kapanmaz."})
        if mode == "locked" and self.app.noise_until > time.monotonic():
            draw_noise_card(cr, w, h, s, self.app.noise.db)

    def draw_emergency(self, cr, w, h, s, em):
        """Acil durum: bütün tahtalarda kırmızı tam ekran, panodaki talimatlar; kapatılamaz"""
        cr.set_source_rgb(0.73, 0.11, 0.11)
        cr.paint()
        x = 120 * s
        text(cr, "ACİL DURUM", x, 200 * s, 32 * s, alpha=0.85)
        text(cr, em.get("title", ""), x, 250 * s, 150 * s, max_w=w - 2 * x)
        y = 520 * s
        for line in (em.get("instructions") or [])[:5]:
            text(cr, "›  " + line, x + 10 * s, y, 36 * s, max_w=w - 2 * x)
            y += 70 * s
        if em.get("message"):
            cr.rectangle(0, h - 110 * s, w, 110 * s)
            cr.set_source_rgba(0, 0, 0, 0.25)
            cr.fill()
            text(cr, em["message"], x, h - 82 * s, 32 * s, max_w=w - 2 * x)

    def draw_pairing(self, cr, w, h, s, st):
        """Okula bağlama (tasarım A): üstte logo ve proje adı, solda büyük karekod, sağda üç adım. Telefon yoksa
        paneldeki kod, bağlanamıyorsa nedeni yazar. Sol altta "Masaüstüne dön" (yönetici şifresiyle)."""
        bar = 120 * s
        pad = 64 * s
        cr.rectangle(0, 0, w, bar)
        cr.set_source_rgba(1, 1, 1, 0.05)
        cr.fill()
        cr.rectangle(0, bar - 1, w, 1)
        cr.set_source_rgba(1, 1, 1, 0.08)
        cr.fill()
        draw_brand(cr, pad, (bar - 56 * s) / 2, s, left=True, size=1.4)
        text(cr, "Akıllı tahta kurulumu", w - pad, bar / 2 - 17 * s, 25 * s, alpha=0.6, weight=Pango.Weight.SEMIBOLD, align="right")
        qsize = 460 * s
        qx, qy = 180 * s, bar + (h - bar - qsize) / 2 - 30 * s
        rrect(cr, qx - 28 * s, qy - 28 * s, qsize + 56 * s, qsize + 56 * s, 32 * s)
        cr.set_source_rgb(1, 1, 1)
        cr.fill()
        if st.get("pairQr"):
            draw_qr(cr, st["pairQr"], qx, qy, qsize)
        tx = qx + qsize + 120 * s
        tw = w - tx - 120 * s
        _, th = text(cr, "Tahtayı okula bağlamak için telefonla okutun", tx, qy - 10 * s, 52 * s, max_w=tw, lines=3)
        y = qy + th + 30 * s
        steps = ["Okul Yayın uygulamasında ortadaki karekod düğmesine dokunun.", "Bu karekodu okutun.", "Sınıfı ve katı seçin. Tahta kilit ekranına geçer."]
        for n, line in enumerate(steps, 1):
            r = 24 * s
            cr.new_path()
            cr.arc(tx + r, y + r, r, 0, 2 * math.pi)
            cr.set_source_rgba(GOLD[0], GOLD[1], GOLD[2], 0.18)
            cr.fill()
            text(cr, str(n), tx + r, y + r - 15 * s, 24 * s, color=GOLD, weight=Pango.Weight.HEAVY, align="center")
            _, lh = text(cr, line, tx + 2 * r + 22 * s, y + 4 * s, 29 * s, alpha=0.9, weight=Pango.Weight.MEDIUM, max_w=tw - 2 * r - 22 * s, lines=2)
            y += max(lh, 2 * r) + 22 * s
        code = st.get("code")
        # Sunucuya ulaşılamıyorsa nedeni (saat, engelleme, DNS…) ve sunucu adresi yazar
        err = st.get("netError")
        msg = "Telefon yoksa panelde Akıllı tahtalar › Tahta ekle ile bu kodu girin: {}".format(code) if code else err or "Sunucuya bağlanılıyor…"
        _, mh = text(cr, msg, tx, y + 14 * s, 22 * s, color=GOLD if err else INK, alpha=1 if err else 0.6, weight=Pango.Weight.NORMAL, max_w=tw, lines=2)
        if err:
            text(cr, "Sunucu: {}".format(st.get("server", "")), tx, y + 24 * s + mh, 18 * s, alpha=0.5, weight=Pango.Weight.NORMAL, max_w=tw)
        # Sol alt: yönetici şifresiyle masaüstüne dönüş (yalnızca bağlanmamış tahtada)
        lx, ly = pad, h - 66 * s
        draw_lock_icon(cr, lx, ly + 2 * s, 24 * s, (0.6, 0.65, 0.68))
        lw, _ = text(cr, "Masaüstüne dön", lx + 36 * s, ly - 2 * s, 23 * s, alpha=0.55, weight=Pango.Weight.SEMIBOLD)
        self.hits.append(((lx - 24 * s, ly - 30 * s, lw + 84 * s, 84 * s), ("desk", None)))
        text(cr, "sürüm {}".format(st.get("version", "")), w - pad, h - 64 * s, 18 * s, alpha=0.4, align="right", weight=Pango.Weight.NORMAL)
        if self.app.pw is not None:
            self.draw_desk_pw(cr, w, h, s)

    # Ekran klavyesi (Türkçe Q); "?123" sembol katmanına geçer
    PW_ROWS = ["1234567890", "qwertyuıopğü", "asdfghjklşi", "zxcvbnmöç."]
    PW_SYM = ["1234567890", "!@#$%&*()-_", "+=/\\:;\"',?", "<>[]{}|^~."]

    def draw_desk_pw(self, cr, w, h, s):
        """Masaüstüne dön: yönetici şifresi ekran klavyesiyle yazılır; 5 yanlıştan sonra 5 dakika beklenir"""
        app = self.app
        cr.rectangle(0, 0, w, h)
        cr.set_source_rgba(0, 0, 0, 0.65)
        cr.fill()
        wait = max(0, int(math.ceil(app.pw_wait_until - time.monotonic())))
        pw_ = (1080 if wait else 1190) * s
        ph = (380 if wait else 880) * s
        px, py = (w - pw_) / 2, (h - ph) / 2
        rrect(cr, px, py, pw_, ph, 36 * s)
        cr.set_source_rgb(0.11, 0.16, 0.19)
        cr.fill_preserve()
        cr.set_source_rgba(1, 1, 1, 0.14)
        cr.set_line_width(2)
        cr.stroke()
        ix = px + 46 * s
        iw = pw_ - 92 * s
        if wait:
            text(cr, "Masaüstüne dön", px + pw_ / 2, py + 44 * s, 44 * s, align="center")
            text(cr, "5 kez yanlış şifre girildi.", px + pw_ / 2, py + 128 * s, 32 * s, color=GOLD, align="center")
            text(cr, "{} dakika {} saniye sonra yeniden deneyebilirsiniz.".format(wait // 60, wait % 60), px + pw_ / 2, py + 180 * s, 27 * s, alpha=0.75, weight=Pango.Weight.NORMAL, align="center")
            bw, bh = 260 * s, 76 * s
            bx, by = px + (pw_ - bw) / 2, py + ph - bh - 40 * s
            rrect(cr, bx, by, bw, bh, 18 * s)
            cr.set_source_rgba(1, 1, 1, 0.12)
            cr.fill()
            text(cr, "Tamam", bx + bw / 2, by + bh / 2 - 18 * s, 29 * s, align="center")
            self.hits.append(((bx, by, bw, bh), ("pclose", None)))
            return
        text(cr, "Masaüstüne dön", ix, py + 38 * s, 44 * s)
        text(cr, "Tahtanın yönetici şifresini girin. Kilit ekranı bir sonraki açılışa kadar kapanır.", ix, py + 108 * s, 25 * s, alpha=0.75, weight=Pango.Weight.NORMAL, max_w=iw, lines=2)
        fy, fh = py + 196 * s, 88 * s
        rrect(cr, ix, fy, iw, fh, 18 * s)
        cr.set_source_rgb(0.06, 0.10, 0.13)
        cr.fill_preserve()
        cr.set_source_rgb(*GOLD)
        cr.set_line_width(3 * s)
        cr.stroke()
        shown = app.pw if app.pw_show else "•" * len(app.pw)
        text(cr, shown or " ", ix + 28 * s, fy + 18 * s, 38 * s, max_w=iw - 200 * s)
        sw, _ = text(cr, "Gizle" if app.pw_show else "Göster", ix + iw - 28 * s, fy + 27 * s, 25 * s, alpha=0.65, align="right")
        self.hits.append(((ix + iw - sw - 56 * s, fy, sw + 56 * s, fh), ("pshow", None)))
        if app.pw_msg:
            text(cr, app.pw_msg, ix, fy + fh + 12 * s, 24 * s, color=GOLD, max_w=iw)
        rows = self.PW_SYM if app.pw_sym else self.PW_ROWS
        kh, gap = 72 * s, 12 * s
        # En geniş sıra: ⇧ (1,6) + 10 tuş + Aç (2,2) = 13,8 tuş ve 11 boşluk
        kw = (iw - 11 * gap) / 13.8
        ky = fy + fh + 56 * s
        for ri, row in enumerate(rows):
            keys = [pw_key(c, app.pw_shift) for c in row]
            if ri == 0:
                keys.append("⌫")
            if ri == 3:
                keys = ["⇧"] + keys + ["Aç"]
            widths = [kw * (1.6 if k in ("⌫", "⇧") else 2.2 if k == "Aç" else 1) for k in keys]
            total = sum(widths) + gap * (len(keys) - 1)
            kx = px + (pw_ - total) / 2
            for k, kw_ in zip(keys, widths):
                rrect(cr, kx, ky, kw_, kh, 14 * s)
                if k == "Aç":
                    cr.set_source_rgb(*GOLD)
                elif k == "⇧" and app.pw_shift:
                    cr.set_source_rgba(1, 1, 1, 0.32)
                else:
                    cr.set_source_rgba(1, 1, 1, 0.12)
                cr.fill()
                text(cr, k, kx + kw_ / 2, ky + kh / 2 - 18 * s, 29 * s, color=(0.08, 0.1, 0.11) if k == "Aç" else INK, align="center")
                self.hits.append(((kx, ky, kw_, kh), ("pk", k)))
                kx += kw_ + gap
            ky += kh + gap
        # Alt sıra: sembol katmanı ve boşluk
        sx = px + (pw_ - (kw * 2.2 + gap + kw * 7)) / 2
        for k, kw_ in (("abc" if app.pw_sym else "?123", kw * 2.2), ("boşluk", kw * 7)):
            rrect(cr, sx, ky, kw_, kh, 14 * s)
            cr.set_source_rgba(1, 1, 1, 0.12)
            cr.fill()
            text(cr, k, sx + kw_ / 2, ky + kh / 2 - 16 * s, 25 * s, alpha=0.85, align="center")
            self.hits.append(((sx, ky, kw_, kh), ("pk", k)))
            sx += kw_ + gap
        by = py + ph - 74 * s
        text(cr, "Kullanıcı: yönetici yetkili hesap", ix, by + 8 * s, 22 * s, alpha=0.55, weight=Pango.Weight.NORMAL)
        vw, _ = text(cr, "Vazgeç", ix + iw, by + 2 * s, 29 * s, alpha=0.8, align="right")
        self.hits.append(((ix + iw - vw - 40 * s, by - 20 * s, vw + 60 * s, 76 * s), ("pclose", None)))

    def draw_exam(self, cr, w, h, s, e):
        """Sınav sayacı (tasarım B): solda halka ve kalan süre, sağda sınav bilgisi. Dokunma kapalı."""
        pad = 64 * s
        state = e.get("state")
        tone = RED if state == "expired" else ORANGE if state == "soon" else GOLD
        # Üst: logo, okul ve saat
        draw_header(cr, w, s, pad, e, (self.app.state or {}).get("logo"))
        # Halka
        rx, ry, rr = pad + 330 * s, 600 * s, 300 * s
        cr.new_path()
        cr.set_line_width(40 * s)
        cr.set_source_rgba(1, 1, 1, 0.12)
        cr.new_sub_path()
        cr.arc(rx, ry, rr, 0, 2 * math.pi)
        cr.stroke()
        cr.new_path()
        cr.set_source_rgb(*tone)
        # Kalan süre: halka dolu başlar, süre ilerledikçe azalır
        frac = max(0.004, 1.0 - float(e.get("progress") or 0)) if state != "expired" else 1.0
        cr.arc(rx, ry, rr, -math.pi / 2, -math.pi / 2 + 2 * math.pi * frac)
        cr.stroke()
        left = e.get("left", "")
        text(cr, left, rx, ry - 100 * s, (112 if len(left) <= 5 else 84) * s, align="center", color=RED if state == "expired" else INK)
        text(cr, "SÜRE DOLDU" if state == "expired" else "KALAN", rx, ry + 62 * s, 30 * s, alpha=0.7, align="center")
        # Bilgi
        lx = rx + rr + 120 * s
        col_w = w - pad - lx
        label = "SÜRE DOLDU" if state == "expired" else "SINAV"
        lw, _ = text(cr, label, -10000, -10000, 26 * s)  # yalnızca genişlik ölçümü
        rrect(cr, lx, 320 * s, lw + 52 * s, 56 * s, 28 * s)
        cr.set_source_rgba(tone[0], tone[1], tone[2], 0.2)
        cr.fill()
        text(cr, label, lx + 26 * s, 331 * s, 26 * s, color=tone)
        text(cr, e.get("title", ""), lx, 400 * s, 76 * s, max_w=col_w)
        y = 540 * s
        rows = [("Başladı", e.get("start", "")), ("Bitecek", e.get("end", ""))]
        if e.get("by"):
            rows.append(("Başlatan", e["by"]))
        for k, val in rows:
            text(cr, k, lx, y, 30 * s, alpha=0.6, weight=Pango.Weight.NORMAL)
            text(cr, val, lx + 220 * s, y, 34 * s, max_w=col_w - 220 * s)
            y += 64 * s
        # Alt bant
        cr.rectangle(0, h - 96 * s, w, 96 * s)
        cr.set_source_rgba(0, 0, 0, 0.35)
        cr.fill()
        # Alt bant: sürerken hatırlatma, süre dolunca teslim uyarısı (öğretmen ikisini de değiştirebilir)
        text(cr, e.get("endNote", "") if state == "expired" else e.get("note", ""), pad, h - 72 * s, 30 * s, max_w=w - 2 * pad)

    def draw_locked(self, cr, w, h, s, st):
        v = st.get("view") or {}
        self.cur_cr, self.cur_view = cr, v
        pad = 64 * s
        # Üst: logo, okul, derslik, saat
        draw_header(cr, w, s, pad, v, st.get("logo"), self.live)
        # Teneffüste ve ders dışında pano bilgileri (tasarım C); derste ve pano kapalıyken bugünkü düzen
        self.ticker_rect = None
        self.ticker_args = None
        if v.get("pano"):
            self.draw_pano_left(cr, w, h, s, v, offline=not st.get("online"))
        else:
            # Sol: halka, durum, sıradaki ders. Derste (tasarım C) duyuru yoktur: halka ve ders bilgisi büyür,
            # altta bu tahtanın sıradaki dersi yazar.
            focus = v.get("phase") == "lesson" and v.get("next") is not None
            k = 1.25 if focus else 1.0
            top = (310 if focus else 300) * s
            ring = v.get("ring")
            rr = 140 * s * k
            rx, ry = pad + 10 * s + rr, top + rr
            cr.new_path()
            cr.set_line_width(22 * s * k)
            cr.set_source_rgba(1, 1, 1, 0.12)
            cr.new_sub_path()
            cr.arc(rx, ry, rr, 0, 2 * math.pi)
            cr.stroke()
            if ring:
                text(cr, v.get("ring_label", ""), rx, ry - 60 * s * k, 18 * s * k, alpha=0.7, align="center")

                def ring_part(c, vv, rx=rx, ry=ry, rr=rr, k=k):
                    rg = vv.get("ring")
                    if not rg:
                        return
                    c.new_path()
                    c.set_line_width(22 * s * k)
                    c.set_source_rgb(*GOLD)
                    c.arc(rx, ry, rr, -math.pi / 2, -math.pi / 2 + 2 * math.pi * max(0.02, min(1.0, rg[1])))
                    c.stroke()
                    text(c, rg[0], rx, ry - 30 * s * k, 46 * s * k, align="center")

                e = rr + 14 * s * k
                self.live((int(rx - e), int(ry - e), int(2 * e) + 1, int(2 * e) + 1), ring_part)
            else:
                text(cr, "KİLİTLİ", rx, ry - 22 * s, 34 * s, alpha=0.8, align="center")
            lx = rx + rr + 60 * s
            pw, _ = text(cr, "TAHTA KİLİTLİ", -10000, -10000, 24 * s)  # yalnızca genişlik ölçümü
            by = top + (30 if focus else 40) * s
            rrect(cr, lx, by, pw + 52 * s, 56 * s, 28 * s)
            cr.set_source_rgba(RED[0], RED[1], RED[2], 0.2)
            cr.fill()
            text(cr, "TAHTA KİLİTLİ", lx + 26 * s, by + 10 * s, 24 * s, color=RED)
            col_w = w - pad - 520 * s - 60 * s - lx
            text(cr, v.get("headline", ""), lx, by + 84 * s, 42 * s * (1.2 if focus else 1), max_w=col_w)
            y = by + (180 if focus else 160) * s
            if v.get("subline"):
                text(cr, v["subline"], lx, y, 28 * s, alpha=0.75, weight=Pango.Weight.NORMAL, max_w=col_w, lines=2)
                y += 50 * s
            # Sınıf, ders, öğretmen alt alta; başta başlığı
            dk = 1.2 if focus else 1.0
            for label, value in v.get("details") or []:
                text(cr, label, lx, y + 7 * s * dk, 19 * s * dk, alpha=0.55, weight=Pango.Weight.SEMIBOLD)
                # Uzun ders adı iki satıra bölünür
                _, th = text(cr, value, lx + 190 * s * dk, y, 27 * s * dk, max_w=col_w - 190 * s * dk, lines=2)
                y += max(48 * s * dk, th + 14 * s)
            content_top = max(top + 330 * s, y + 24 * s)
            # Duyuru varsa geniş duyuru alanı (tasarım B; nöbetçi üst satırda), yoksa nöbetçi kartı
            anns = v.get("announcements") or []
            duty = v.get("duty")
            if focus:
                # Sıradaki ders şeridi (ekranın altında; ders bilgisi yukarıda büyük yazar)
                ax, aw, ah = pad, w - pad - 520 * s - 60 * s - pad, 104 * s
                ay = max(content_top, h - 60 * s - ah)
                glass(cr, ax, ay, aw, ah, 28 * s)
                tw, _ = text(cr, "Sıradaki", ax + 40 * s, ay + 36 * s, 24 * s, color=GOLD)
                text(cr, v["next"], ax + 40 * s + tw + 22 * s, ay + 30 * s, 32 * s, max_w=aw - 100 * s - tw)
            elif anns:
                i = int(time.time() // 8) % len(anns)
                a = anns[i]
                ax, ay, aw = pad, content_top, w - pad - 520 * s - 60 * s - pad
                ah = max(200 * s, h - 60 * s - ay)
                glass(cr, ax, ay, aw, ah, 28 * s)
                label = "DUYURU" + (" · {} / {}".format(i + 1, len(anns)) if len(anns) > 1 else "")
                text(cr, label, ax + 40 * s, ay + 30 * s, 20 * s, color=GREEN)
                _, th = text(cr, a.get("title", ""), ax + 40 * s, ay + 66 * s, 34 * s, max_w=aw - 80 * s, lines=2)
                # Atölyede duyurunun altında tek satır: sonraki dersler (sıradaki ders zaten üstte yazıyor)
                later = [r for r in (v.get("today") or []) if r[2] == "later"][:2]
                room = ay + ah - (110 if later else 50) * s - (ay + 76 * s + th)
                if a.get("body") and room > 30 * s:
                    text(cr, a["body"], ax + 40 * s, ay + 76 * s + th, 22 * s, alpha=0.78, weight=Pango.Weight.NORMAL, max_w=aw - 80 * s, lines=1 if room < 70 * s else 2)
                if later:
                    cr.set_source_rgba(1, 1, 1, 0.12)
                    cr.rectangle(ax + 40 * s, ay + ah - 96 * s, aw - 80 * s, 1.5 * s)
                    cr.fill()
                    line = "   ·   ".join("{} {}".format(r[0].split("–")[0], r[1]) for r in later)
                    tw, _ = text(cr, "Sonra", ax + 40 * s, ay + ah - 80 * s, 20 * s, color=GOLD)
                    text(cr, line, ax + 40 * s + tw + 14 * s, ay + ah - 80 * s, 20 * s, alpha=0.85, weight=Pango.Weight.NORMAL, max_w=aw - 100 * s - tw)
                if len(anns) > 1:
                    for k in range(len(anns)):
                        rrect(cr, ax + 40 * s + k * 30 * s + (26 * s if k > i else 0), ay + ah - 36 * s, (40 if k == i else 14) * s, 12 * s, 6 * s)
                        cr.set_source_rgba(1, 1, 1, 1 if k == i else 0.3)
                        cr.fill()
            elif v.get("today") is not None:
                # Bugünkü dersler (sınıfta ve atölyede); uzun ders adı uygun yerden ikinci satıra geçer
                rows = v["today"]
                ax, ay, aw = pad, content_top, w - pad - 520 * s - 60 * s - pad
                ah = max(200 * s, h - 60 * s - ay)
                glass(cr, ax, ay, aw, ah, 28 * s)
                text(cr, v.get("todayTitle") or "BUGÜNKÜ DERSLER", ax + 40 * s, ay + 30 * s, 20 * s, color=GREEN)
                if not rows:
                    text(cr, "Bugün ders yok", ax + 40 * s, ay + 76 * s, 26 * s, alpha=0.7, weight=Pango.Weight.NORMAL)
                # Sürüyor ya da sıradaki ders hep görünür: sığmayan geçmiş satırlar düşer
                cur = next((i for i, r in enumerate(rows) if r[2] != "past"), len(rows))
                heights = [max(52 * s, text(cr, r[1], -10000, -10000, 25 * s, max_w=aw - 290 * s, lines=2)[1] + 22 * s) for r in rows]
                room_h = ah - 90 * s
                start = 0
                while start < cur and sum(heights[start:]) > room_h:
                    start += 1
                ry = ay + 76 * s
                for k in range(start, len(rows)):
                    span, label, state = rows[k]
                    if ry + heights[k] - 22 * s > ay + ah - 14 * s:
                        break
                    col = GOLD if state == "now" else INK
                    al = 0.45 if state == "past" else 1.0
                    text(cr, span, ax + 40 * s, ry + 3 * s, 20 * s, color=col, alpha=al * (0.9 if state != "now" else 1), weight=Pango.Weight.SEMIBOLD)
                    text(cr, label, ax + 250 * s, ry, 25 * s, color=col, alpha=al, weight=Pango.Weight.BOLD if state == "now" else Pango.Weight.NORMAL, max_w=aw - 290 * s, lines=2)
                    if k < len(rows) - 1:
                        cr.set_source_rgba(1, 1, 1, 0.08)
                        cr.rectangle(ax + 40 * s, ry + heights[k] - 8 * s, aw - 80 * s, 1.5 * s)
                        cr.fill()
                    ry += heights[k]
        # Sağ: karekod kartı (karekod, yenilenme çubuğu, "İnternet yoksa kod girin")
        cw = 520 * s
        cxk, cyk = w - pad - cw, 220 * s
        ch = h - 60 * s - cyk
        glass(cr, cxk, cyk, cw, ch, 32 * s)
        num = st.get("qrNumber")
        gap_n = 64 * s if num else 0
        qsize = min(380 * s, ch - 420 * s - gap_n)
        qx, qy = cxk + (cw - qsize) / 2, cyk + 40 * s
        rrect(cr, qx - 20 * s, qy - 20 * s, qsize + 40 * s, qsize + 40 * s, 24 * s)
        cr.set_source_rgb(1, 1, 1)
        cr.fill()
        if st.get("qr"):
            draw_qr(cr, st["qr"], qx, qy, qsize)
        if num:
            # Kamera okumazsa telefona yazılan sayı ("Sayıyı yaz", tasarım 1A): ekranda hep durmaz; "Karekod okunmuyor
            # mu?" yazısına dokununca görünür. Ayrı süresi yoktur: karekodla aynı anda değişir (alttaki çubuk ikisinin
            # yenilenmesini gösterir), kilit ekranı kapanınca yeniden yazıya döner.
            if self.app.number_shown:
                label = "Sayı:"
                digits = "{} {}".format(num[:3], num[3:])
                lw, _ = text(cr, label, -10000, -10000, 22 * s, weight=Pango.Weight.NORMAL)
                dw, _ = text(cr, digits, -10000, -10000, 38 * s, weight=Pango.Weight.HEAVY)
                # Yazı ölçümü kalemi ekran dışına götürür; yeni yol açılır
                cr.new_path()
                nx = cxk + (cw - lw - 14 * s - dw) / 2
                text(cr, label, nx, qy + qsize + 44 * s, 22 * s, alpha=0.75, weight=Pango.Weight.NORMAL)
                text(cr, digits, nx + lw + 14 * s, qy + qsize + 32 * s, 38 * s, weight=Pango.Weight.HEAVY, spacing=2)
            else:
                tw_, _ = text(cr, "Karekod okunmuyor mu?", -10000, -10000, 22 * s, weight=Pango.Weight.SEMIBOLD)
                lx, ly = cxk + (cw - tw_) / 2, qy + qsize + 40 * s
                text(cr, "Karekod okunmuyor mu?", lx, ly, 22 * s, alpha=0.85, weight=Pango.Weight.SEMIBOLD)
                cr.set_source_rgba(1, 1, 1, 0.5)
                cr.rectangle(lx, ly + 32 * s, tw_, 1.5 * s)
                cr.fill()
                # Dokunma alanı yazıdan geniş (parmakla rahat)
                self.hits.append(((cxk + 30 * s, ly - 14 * s, cw - 60 * s, 64 * s), ("number", None)))
        draw_brand(cr, cxk + cw / 2, qy + qsize + 34 * s + gap_n, s)
        # Karekodun yenilenmesine kalan süre: saniyede bir değil, akıcı azalır
        bx, by, bw = cxk + 50 * s, qy + qsize + 96 * s + gap_n, cw - 100 * s
        self.bar_rect = (int(bx - 2), int(by - 2), int(bw + 4), int(8 * s + 4))
        rrect(cr, bx, by, bw, 8 * s, 4 * s)
        cr.set_source_rgba(1, 1, 1, 0.15)
        cr.fill()

        def bar_part(c, _v):
            # Çubuk doğrudan saatin 30 sn'lik adımına bağlıdır (hizmet de karekodu ve sayıyı aynı adımdan üretir, aynı
            # bilgisayarın saatiyle): hizmetin yanıtını beklemez, sona gelince takılmadan baştan başlar
            lf = crypto.STEP - (time.time() % crypto.STEP)
            # Karekod ve sayı her 30 sn'lik adımın başında birlikte yenilenir: çubuk 30 sn'de boşalır, yenileriyle dolar
            rrect(c, bx, by, max(8 * s, bw * min(1.0, lf / crypto.STEP)), 8 * s, 4 * s)
            c.set_source_rgb(*GREEN)
            c.fill()

        self.live(self.bar_rect, bar_part)
        # Kartın altı: bu tahtanın yeri. İnternet uyarısı ya da gelen dosya yokken boş alanı dolduracak kadar büyük;
        # varken küçülür. Uzun ad (ör. atölye) kesilmez: sığana kadar küçülür, en çok üç satıra geçer.
        area_top = by + 30 * s
        area_bottom = cyk + ch - 30 * s
        offline = not st.get("online")
        waiting = (st.get("waiting") or 0) if not offline else 0
        extra = 172 * s if offline else (96 * s if waiting else 0)
        place = [p for p in (v.get("place") or "").split(" · ") if p]
        if place:
            big = tr_upper(place[0])
            sub = tr_upper(" · ".join(place[1:])) if len(place) > 1 else ""
            room_h = area_bottom - area_top - extra
            maxw = cw - 60 * s
            size, bh, n = 16 * s, 0, 1
            for px in range(int((72 if not extra else 44) * s), int(16 * s) - 1, -2):
                sub_h = px * 0.62 + 10 * s if sub else 0
                mh, mn, wide = measure_wrap(cr, big, px, maxw, Pango.Weight.HEAVY)
                if not wide and mn <= 3 and mh + sub_h <= room_h:
                    size, bh, n = px, mh, mn
                    break
            else:
                bh, n, _ = measure_wrap(cr, big, size, maxw, Pango.Weight.HEAVY)
            sub_size = max(16 * s, size * 0.5)
            block = bh + (sub_size * 1.4 + 6 * s if sub else 0)
            # Bilgi yokken ortada, varken en altta
            by0 = (area_top + (area_bottom - area_top - block) / 2) if not extra else area_bottom - block
            text(cr, big, cxk + cw / 2, by0, size, align="center", max_w=maxw, lines=max(1, n), weight=Pango.Weight.HEAVY)
            if sub:
                text(cr, sub, cxk + cw / 2, by0 + bh + 6 * s, sub_size, alpha=0.7, align="center", max_w=maxw, spacing=1.5 * s)
            area_bottom = by0 - 18 * s
        self.pulse_rect = None
        if not st.get("online"):
            # İnternet yok: kırmızı, yavaşça yanıp söner; kod ile giriş düğmesi
            kx, kw, kh = cxk + 50 * s, cw - 100 * s, 64 * s
            ky = area_bottom - kh
            ty = ky - 78 * s
            pulse = 0.55 + 0.45 * abs(math.sin(time.monotonic() * 2.2))
            text(cr, "İnternet bağlantısı yok", cxk + cw / 2, ty, 22 * s, color=RED, alpha=pulse, align="center", max_w=cw - 50 * s)
            text(cr, "Karekodu okutun, telefonda çıkan kodu girin.", cxk + cw / 2, ty + 30 * s, 16 * s, alpha=0.7, weight=Pango.Weight.NORMAL, align="center", max_w=cw - 50 * s, lines=2)
            # Yanıp sönen bölge yazının tamamını kapsar (ğ, y gibi alta sarkan harfler dahil)
            self.pulse_rect = (int(cxk), int(ty - 6 * s), int(cw), int(44 * s))
            rrect(cr, kx, ky, kw, kh, 32 * s)
            cr.set_source_rgba(RED[0], RED[1], RED[2], 0.22)
            cr.fill()
            text(cr, "Kod ile giriniz", kx + kw / 2, ky + 18 * s, 20 * s, color=RED, align="center", max_w=kw - 20 * s)
            self.hits.append(((kx, ky, kw, kh), ("keypad", None)))
        else:
            # Kilitliyken gelen dosyalar: kart (tahta açılınca sağ altta açılır)
            if waiting:
                fx, fw, fh = cxk + 40 * s, cw - 80 * s, 76 * s
                fy = area_bottom - fh
                rrect(cr, fx, fy, fw, fh, 20 * s)
                cr.set_source_rgba(GREEN[0], GREEN[1], GREEN[2], 0.14)
                cr.fill_preserve()
                cr.set_source_rgba(GREEN[0], GREEN[1], GREEN[2], 0.45)
                cr.set_line_width(2 * s)
                cr.stroke()
                cr.new_path()
                cr.arc(fx + 40 * s, fy + fh / 2, 22 * s, 0, 2 * math.pi)
                cr.set_source_rgba(GREEN[0], GREEN[1], GREEN[2], 0.25)
                cr.fill()
                draw_clip(cr, fx + 40 * s - 14 * s, fy + fh / 2 - 14 * s, 28 * s, GREEN)
                text(cr, "{} dosya geldi".format(waiting), fx + 76 * s, fy + 12 * s, 22 * s, color=GREEN, max_w=fw - 90 * s)
                text(cr, "Tahta açılınca sağ altta açılır", fx + 76 * s, fy + 42 * s, 16 * s, alpha=0.75, weight=Pango.Weight.NORMAL, max_w=fw - 90 * s)
        # Alttaki sabit açıklama yok: ekranın tamamı bilgiye ayrılır
        # Pardus güncellemesi: sol altta, kartların altındaki boşlukta tek hap (hiçbir kartı kaplamaz)
        draw_os_chip(cr, pad, h - 52 * s, s, st.get("osUpdate"))

    def draw_pano_left(self, cr, w, h, s, v, offline=False):
        """Tasarım C: üstte durum şeridi (küçük halka, kilit hapı, sıradaki ders), ortada duyuru (görselli), altta
        nöbetçi ve sınav kartları, en altta kayan yazı. Karekod kartı ve üst satır değişmez."""
        pv = v["pano"]
        pad = 64 * s
        lw_ = w - pad - 520 * s - 60 * s - pad
        y = 220 * s
        glass(cr, pad, y, lw_, 104 * s, 26 * s)
        rx, ry, rr = pad + 52 * s, y + 52 * s, 32 * s
        cr.new_path()
        cr.set_line_width(8 * s)
        cr.set_source_rgba(1, 1, 1, 0.12)
        cr.new_sub_path()
        cr.arc(rx, ry, rr, 0, 2 * math.pi)
        cr.stroke()
        ring = v.get("ring")
        if ring:
            text(cr, v.get("ring_label", ""), pad + 104 * s, y + 18 * s, 18 * s, alpha=0.7)

            def ring_part(c, vv):
                rg = vv.get("ring")
                if not rg:
                    return
                c.new_path()
                c.set_line_width(8 * s)
                c.set_source_rgb(*GOLD)
                c.arc(rx, ry, rr, -math.pi / 2, -math.pi / 2 + 2 * math.pi * max(0.02, min(1.0, rg[1])))
                c.stroke()
                text(c, rg[0], pad + 104 * s, y + 42 * s, 36 * s)

            self.live((int(pad + 8 * s), int(y + 8 * s), int(290 * s), int(90 * s)), ring_part)
        else:
            text(cr, "KİLİTLİ", pad + 104 * s, y + 36 * s, 26 * s, alpha=0.8)
        hx = pad + 300 * s
        pw, _ = text(cr, "TAHTA KİLİTLİ", -10000, -10000, 20 * s)
        rrect(cr, hx, y + 30 * s, pw + 40 * s, 44 * s, 22 * s)
        cr.set_source_rgba(RED[0], RED[1], RED[2], 0.2)
        cr.fill()
        text(cr, "TAHTA KİLİTLİ", hx + 20 * s, y + 39 * s, 20 * s, color=RED)
        tx = hx + pw + 70 * s
        room = pad + lw_ - 24 * s - tx
        text(cr, v.get("headline", ""), tx, y + 22 * s, fit_size(cr, v.get("headline", ""), 28 * s, room, 20 * s), max_w=room)
        if v.get("strip"):
            text(cr, v["strip"], tx, y + 60 * s, fit_size(cr, v["strip"], 21 * s, room, 16 * s, Pango.Weight.NORMAL), alpha=0.75, weight=Pango.Weight.NORMAL, max_w=room)
        # Kayan yazı karekod kartının alt kenarıyla aynı hizada biter
        tick_h = 72 * s
        ticker = pv.get("ticker")
        tick_y = h - 60 * s - tick_h
        bottom = (tick_y if ticker else h - 60 * s) - 20 * s
        y2 = y + 128 * s
        cards = [c for c in (("duty", pv.get("duty")), ("exam", pv.get("exams"))) if c[1] is not None]
        cards_h = 190 * s if cards else 0
        ah = bottom - y2 - (cards_h + 20 * s if cards else 0)
        anns = pv.get("announcements") or []
        if anns:
            i = int(time.time() // 10) % len(anns)
            pano_ann_card(cr, pad, y2, lw_, ah, s, anns, i)
        else:
            # Duyuru yoksa günün dersleri (bugünkü düzendeki gibi)
            pano_today_card(cr, pad, y2, lw_, ah, s, v)
        if cards:
            cw2 = (lw_ - 20 * s * (len(cards) - 1)) / len(cards)
            for k, (kind, data) in enumerate(cards):
                cx = pad + k * (cw2 + 20 * s)
                if kind == "duty":
                    pano_duty_card(cr, cx, bottom - cards_h, cw2, cards_h, s, data)
                else:
                    pano_exam_card(cr, cx, bottom - cards_h, cw2, cards_h, s, data)
        if ticker:
            self.ticker_args = (pad, tick_y, lw_, tick_h, s, ticker, offline)
            self.ticker_rect = draw_ticker(cr, *self.ticker_args, live=self.live)

    def draw_keypad(self, cr, w, h, s):
        cr.rectangle(0, 0, w, h)
        cr.set_source_rgba(0, 0, 0, 0.72)
        cr.fill()
        pw, ph = 620 * s, 880 * s
        px, py = (w - pw) / 2, (h - ph) / 2
        rrect(cr, px, py, pw, ph, 36 * s)
        cr.set_source_rgb(0.09, 0.11, 0.16)
        cr.fill_preserve()
        cr.set_source_rgba(1, 1, 1, 0.15)
        cr.set_line_width(2)
        cr.stroke()
        text(cr, "Telefondaki 6 haneli kod", px + pw / 2, py + 22 * s, 30 * s, align="center")
        text(cr, "Karekodu okutunca tahta internete bağlı değilse telefonda kod çıkar.", px + pw / 2, py + 62 * s, 16 * s, alpha=0.7, weight=Pango.Weight.NORMAL, align="center", max_w=pw - 60 * s, lines=2)
        code = self.app.keypad
        for i in range(6):
            bx = px + 50 * s + i * 88 * s
            rrect(cr, bx, py + 116 * s, 72 * s, 92 * s, 14 * s)
            cr.set_source_rgba(1, 1, 1, 0.12)
            cr.fill()
            if i < len(code):
                text(cr, code[i], bx + 36 * s, py + 128 * s, 52 * s, align="center")
        if self.app.message:
            text(cr, self.app.message, px + pw / 2, py + 220 * s, 20 * s, color=GOLD, align="center", max_w=pw - 40 * s)
        keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "Sil", "0", "Tamam"]
        kw, kh = 160 * s, 112 * s
        for i, k in enumerate(keys):
            col, row = i % 3, i // 3
            kx, ky = px + 50 * s + col * (kw + 20 * s), py + 260 * s + row * (kh + 18 * s)
            rrect(cr, kx, ky, kw, kh, 20 * s)
            if k == "Tamam":
                cr.set_source_rgb(*TEAL)
            else:
                cr.set_source_rgba(1, 1, 1, 0.1)
            cr.fill()
            text(cr, k, kx + kw / 2, ky + kh / 2 - (26 if len(k) == 1 else 18) * s, (48 if len(k) == 1 else 30) * s, align="center")
            self.hits.append(((kx, ky, kw, kh), ("key", k)))
        vx, vy = px + pw / 2 - 120 * s, py + ph - 80 * s
        text(cr, "Vazgeç", px + pw / 2, vy + 6 * s, 28 * s, alpha=0.75, align="center")
        self.hits.append(((vx, vy, 240 * s, 60 * s), ("close", None)))

    # ---------- dokunma ----------

    def on_press(self, widget, ev):
        self.hit(ev.x, ev.y)
        return True

    def on_key(self, widget, ev):
        """Takılı klavye: şifre penceresi açıkken yazılır (Enter açar, Esc kapatır)"""
        app = self.app
        if app.pw is None or time.monotonic() < app.pw_wait_until:
            return True
        name = Gdk.keyval_name(ev.keyval) or ""
        if name == "Escape":
            app.pw = None
        elif name in ("Return", "KP_Enter"):
            app.desk_key("Aç")
        elif name == "BackSpace":
            app.desk_key("⌫")
        else:
            code = Gdk.keyval_to_unicode(ev.keyval)
            ch = chr(code) if code else ""
            if ch.isprintable() and len(app.pw) < 128:
                app.pw += ch
        app.redraw()
        return True

    def on_touch(self, widget, ev):
        if ev.type == Gdk.EventType.TOUCH_BEGIN:
            self.hit(ev.x, ev.y)
        return True

    def hit(self, x, y):
        for (hx, hy, hw, hh), action in reversed(self.hits):
            if hx <= x <= hx + hw and hy <= y <= hy + hh:
                self.app.action(*action)
                return


_bg_cache = {}


def fit_size(cr, s, size, max_w, min_size, weight=Pango.Weight.BOLD):
    """Tek satıra sığması için yazı boyutu (en az min_size; yine sığmazsa sonu "…" ile biter)"""
    tw, _ = text(cr, s, -10000, -10000, size, weight=weight)
    return size if tw <= max_w or tw <= 0 else max(min_size, size * max_w / tw)


def paint_background(cr, w, h, bg):
    """Kilit ekranı arka planı (panelde seçilir): okulun görseli ekranı kaplar ve koyulaştırılır; yoksa tema rengi"""
    bg = bg or {}
    img = bg.get("image")
    if img:
        try:
            key = (img, os.path.getmtime(img), int(w), int(h))
            pix = _bg_cache.get(key)
            if pix is None:
                _, pw, ph = GdkPixbuf.Pixbuf.get_file_info(img)
                k = max(w / float(pw), h / float(ph))
                pix = GdkPixbuf.Pixbuf.new_from_file_at_scale(img, max(1, int(pw * k + 1)), max(1, int(ph * k + 1)), False)
                _bg_cache.clear()
                _bg_cache[key] = pix
            Gdk.cairo_set_source_pixbuf(cr, pix, (w - pix.get_width()) / 2.0, (h - pix.get_height()) / 2.0)
            cr.paint()
            cr.set_source_rgba(0, 0, 0, planner.LOCK_DIM.get(bg.get("dim"), 0.6))
            cr.paint()
            return
        except Exception:
            pass
    a, b, c = planner.LOCK_THEMES.get(bg.get("theme")) or planner.LOCK_THEMES["teal"]
    g = cairo.RadialGradient(w * 0.1, 0, 0, w * 0.1, 0, max(w, h) * 1.2)
    g.add_color_stop_rgb(0, *a)
    g.add_color_stop_rgb(0.45, *b)
    g.add_color_stop_rgb(1, *c)
    cr.set_source(g)
    cr.paint()


_qr_cache = {}


OS_RUN = ((0.12, 0.23, 0.54), (0.86, 0.92, 1.0))
OS_REBOOT = ((0.47, 0.21, 0.06), (1.0, 0.95, 0.78))


def os_chip_text(u):
    """Hap yazısı: Pardus güncelleniyor (yüzdeyle) ya da yeniden başlatma bekliyor"""
    if not u:
        return None
    if u.get("state") == "running":
        p = u.get("progress")
        return "Pardus güncelleniyor" + (" · %{}".format(p) if isinstance(p, int) else "")
    if u.get("state") == "reboot":
        return "Yeniden başlatma bekliyor · ilk uygun teneffüste"
    return None


def draw_os_chip(cr, x, y, s, u):
    label = os_chip_text(u)
    if not label:
        return
    bg, fg = OS_RUN if u.get("state") == "running" else OS_REBOOT
    tw, _ = text(cr, label, -10000, -10000, 18 * s, weight=Pango.Weight.SEMIBOLD)
    cr.new_path()
    hh = 36 * s
    rrect(cr, x, y, tw + 62 * s, hh, hh / 2)
    cr.set_source_rgb(*bg)
    cr.fill()
    cx, cy, r = x + 24 * s, y + hh / 2, 8 * s
    cr.set_source_rgb(*fg)
    cr.set_line_width(2.2 * s)
    cr.new_path()
    if u.get("state") == "running":
        # Dönen ok
        cr.arc(cx, cy, r, 0.3, 2 * math.pi - 0.6)
        cr.stroke()
        ax, ay = cx + r * math.cos(-0.6), cy + r * math.sin(-0.6)
        cr.move_to(ax - 4 * s, ay - 3 * s)
        cr.line_to(ax + 1 * s, ay + 1 * s)
        cr.line_to(ax + 4 * s, ay - 5 * s)
        cr.stroke()
    else:
        # Güç simgesi
        cr.arc(cx, cy + 1 * s, r, -math.pi / 2 + 0.7, 3 * math.pi / 2 - 0.7)
        cr.stroke()
        cr.move_to(cx, cy - r - 1 * s)
        cr.line_to(cx, cy + 1 * s)
        cr.stroke()
    text(cr, label, x + 44 * s, y + 7 * s, 18 * s, color=fg, weight=Pango.Weight.SEMIBOLD)


def draw_clip(cr, x, y, size, color):
    """Ataç simgesi (24'lük ızgarada çizilir, `size` kenar uzunluğu): çapraz duran, iç içe iki kıvrımlı tel"""
    k = size / 24.0
    cr.save()
    cr.translate(x, y)
    cr.scale(k, k)
    cr.new_path()
    cr.set_source_rgb(*color)
    cr.set_line_width(2.2)
    cr.set_line_cap(1)  # yuvarlak uç
    cr.set_line_join(1)

    def half(p1, p2):
        # İki nokta arasında yarım daire (saat yönünün tersine)
        cx, cy = (p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2
        r = math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 2
        a = math.atan2(p1[1] - cy, p1[0] - cx)
        cr.arc_negative(cx, cy, r, a, a - math.pi)

    cr.move_to(15, 7)
    cr.line_to(8.5, 13.5)
    half((8.5, 13.5), (11.5, 16.5))
    cr.line_to(18, 10)
    half((18, 10), (12, 4))
    cr.line_to(5.5, 10.5)
    half((5.5, 10.5), (14.5, 19.5))
    cr.line_to(21, 13)
    cr.stroke()
    cr.restore()


_pano_img_cache = {}
BLUE = (0.45, 0.7, 1.0)
ORANGE_SOFT = (0.98, 0.55, 0.24)


def draw_image_fit(cr, path, x, y, w, h, r):
    """Duyuru görseli kırpılmadan kutuya sığar (sağa ve dikeyde ortaya yaslı), köşeleri yuvarlak.
    Çizilen genişliği döner; açılamazsa 0."""
    try:
        key = ("fit", path, os.path.getmtime(path), int(w), int(h))
        pix = _pano_img_cache.get(key)
        if pix is None:
            _, pw, ph = GdkPixbuf.Pixbuf.get_file_info(path)
            k = min(w / float(pw), h / float(ph))
            pix = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, max(1, int(pw * k)), max(1, int(ph * k)), False)
            if len(_pano_img_cache) > 8:
                _pano_img_cache.clear()
            _pano_img_cache[key] = pix
    except Exception:
        return 0
    dw, dh = pix.get_width(), pix.get_height()
    ix, iy = x + w - dw, y + (h - dh) / 2.0
    cr.save()
    rrect(cr, ix, iy, dw, dh, r)
    cr.clip()
    Gdk.cairo_set_source_pixbuf(cr, pix, ix, iy)
    cr.paint()
    cr.restore()
    return dw


def pano_ann_card(cr, x, y, w, h, s, anns, i):
    """Duyuru kartı: başlık, metin, görsel (varsa sağda), sıra noktaları"""
    glass(cr, x, y, w, h, 28 * s)
    a = anns[i]
    label = "DUYURU" + (" · {} / {}".format(i + 1, len(anns)) if len(anns) > 1 else "")
    text(cr, label, x + 40 * s, y + 30 * s, 20 * s, color=GREEN)
    tw = w - 80 * s
    if a.get("image"):
        # Yatay görsel kartın yarısına kadar genişler; dikey görsel kartın yüksekliğine sığar
        dw = draw_image_fit(cr, a["image"], x + w * 0.45, y + 24 * s, w * 0.55 - 24 * s, h - 48 * s, 20 * s)
        if dw:
            tw = w - dw - 104 * s
    # Başlık kesilmez: kartın boş yüksekliğine tamamı sığana kadar küçülür (metin varsa ona da yer kalır)
    title = a.get("title", "")
    cap = (h - 116 * s) * (0.7 if a.get("body") else 1.0)
    size, n = 20 * s, 1
    for px in range(int((34 if tw > 600 * s else 29) * s), int(20 * s) - 1, -1):
        mh, mn, wide = measure_wrap(cr, title, px, tw)
        size, n = px, mn
        if not wide and mh <= cap:
            break
    else:
        n = max(1, int(cap // (size * 1.3)))
    _, th = text(cr, title, x + 40 * s, y + 66 * s, size, max_w=tw, lines=n)
    room = y + h - 50 * s - (y + 76 * s + th)
    if a.get("body") and room > 30 * s:
        text(cr, a["body"], x + 40 * s, y + 76 * s + th, 22 * s, alpha=0.78, weight=Pango.Weight.NORMAL, max_w=tw, lines=max(1, min(4, int(room // (30 * s)))))
    if len(anns) > 1:
        for k in range(len(anns)):
            rrect(cr, x + 40 * s + k * 30 * s + (26 * s if k > i else 0), y + h - 36 * s, (40 if k == i else 14) * s, 12 * s, 6 * s)
            cr.set_source_rgba(1, 1, 1, 1 if k == i else 0.3)
            cr.fill()


def pano_today_card(cr, x, y, w, h, s, v):
    """Duyuru yokken günün dersleri: sürüyor ya da sıradaki ders hep görünür"""
    glass(cr, x, y, w, h, 28 * s)
    text(cr, v.get("todayTitle") or "BUGÜNKÜ DERSLER", x + 40 * s, y + 30 * s, 20 * s, color=GREEN)
    rows = v.get("today") or []
    if not rows:
        text(cr, "Bugün ders yok", x + 40 * s, y + 76 * s, 26 * s, alpha=0.7, weight=Pango.Weight.NORMAL)
        return
    fit = max(1, int((h - 90 * s) // (52 * s)))
    cur = next((k for k, r in enumerate(rows) if r[2] != "past"), len(rows))
    start = max(0, min(cur, len(rows) - fit))
    ry = y + 76 * s
    for span, label, state in rows[start:start + fit]:
        col = GOLD if state == "now" else INK
        al = 0.45 if state == "past" else 1.0
        text(cr, span, x + 40 * s, ry + 3 * s, 20 * s, color=col, alpha=al, weight=Pango.Weight.SEMIBOLD)
        text(cr, label, x + 250 * s, ry, 25 * s, color=col, alpha=al, weight=Pango.Weight.BOLD if state == "now" else Pango.Weight.NORMAL, max_w=w - 290 * s)
        ry += 52 * s


def pano_duty_card(cr, x, y, w, h, s, duty):
    """Nöbetçiler: tahtanın katı başta ve mavi; sığmayanların sayısı"""
    glass(cr, x, y, w, h, 24 * s)
    text(cr, "NÖBETÇİLER", x + 28 * s, y + 22 * s, 18 * s, color=BLUE)
    rows = duty["rows"]
    fit = max(1, int((h - 66 * s) // (34 * s)))
    shown = rows if len(rows) <= fit else rows[:fit - 1]
    aw = max([text(cr, a, -10000, -10000, 18 * s, weight=Pango.Weight.SEMIBOLD)[0] for a, _ in shown] + [0])
    aw = min(aw, w * 0.45)
    ry = y + 56 * s
    for area, name in shown:
        mine = area == duty.get("own")
        text(cr, area, x + 28 * s, ry + 2 * s, 18 * s, color=BLUE if mine else INK, alpha=1 if mine else 0.6, weight=Pango.Weight.SEMIBOLD, max_w=aw)
        text(cr, name, x + 28 * s + aw + 18 * s, ry, 21 * s, max_w=w - aw - 74 * s)
        ry += 34 * s
    if len(shown) < len(rows):
        text(cr, "ve {} nöbet yeri daha".format(len(rows) - len(shown)), x + 28 * s, ry + 2 * s, 17 * s, alpha=0.55, weight=Pango.Weight.NORMAL)


def pano_exam_card(cr, x, y, w, h, s, exams):
    """Sınıfın yaklaşan sınavları (7 gün): gün, ders, ders saati; yarınki turuncu"""
    glass(cr, x, y, w, h, 24 * s)
    text(cr, "YAKLAŞAN SINAVLAR", x + 28 * s, y + 22 * s, 18 * s, color=ORANGE_SOFT)
    ry = y + 56 * s
    if not exams:
        text(cr, "Yaklaşan sınav yok", x + 28 * s, ry, 20 * s, alpha=0.65, weight=Pango.Weight.NORMAL)
        return
    fit = max(1, int((h - 66 * s) // (34 * s)))
    dw = max(text(cr, d, -10000, -10000, 18 * s, weight=Pango.Weight.SEMIBOLD)[0] for d, _, _ in exams[:fit])
    pw = max(text(cr, p, -10000, -10000, 18 * s, weight=Pango.Weight.NORMAL)[0] for _, _, p in exams[:fit])
    for day, subject, period in exams[:fit]:
        soon = day in ("Bugün", "Yarın")
        text(cr, day, x + 28 * s, ry + 2 * s, 18 * s, color=ORANGE_SOFT if soon else INK, alpha=1 if soon else 0.6, weight=Pango.Weight.SEMIBOLD)
        text(cr, subject, x + 28 * s + dw + 18 * s, ry, 21 * s, max_w=w - dw - pw - 92 * s)
        text(cr, period, x + w - 28 * s, ry + 2 * s, 18 * s, alpha=0.6, align="right", weight=Pango.Weight.NORMAL)
        ry += 34 * s


TICKER_SPEED = 70  # piksel / saniye (1080p'de)
FRAME_TIME = [None]  # son ekran karesinin zamanı (saniye, monotonic)
_ticker_cache = {}


def _ticker_strip(cr, msg, size):
    """Kayan yazının resmi (yazı + ara): (yüzey, genişlik, yükseklik, aranın genişliği)"""
    key = (msg, round(size, 2))
    hit = _ticker_cache.get(key)
    if hit is None:
        gw, _ = text(cr, TICKER_GAP, -10000, -10000, size, weight=Pango.Weight.SEMIBOLD)
        mw, mh = text(cr, msg, -10000, -10000, size, weight=Pango.Weight.SEMIBOLD)
        surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, max(1, int(mw) + 2), max(1, int(mh) + 2))
        text(cairo.Context(surf), msg, 0, 0, size, alpha=0.92, weight=Pango.Weight.SEMIBOLD)
        hit = (surf, mw, mh, gw)
        _ticker_cache.clear()
        _ticker_cache[key] = hit
    return hit
TICKER_GAP = "      •      "


def draw_ticker(cr, x, y, w, h, s, items, offline=False, live=None):
    """Kayan yazı (panodaki metin): sığarsa durur, sığmazsa akar. Akarken yeniden çizilecek bölge döner.
    İnternet yokken sağda "Son kayıtlı bilgi" yazar (gösterilen, tahtanın son aldığı bilgidir)."""
    rrect(cr, x, y, w, h, h / 2)
    cr.set_source_rgba(0, 0, 0, 0.32)
    cr.fill_preserve()
    cr.set_source_rgba(1, 1, 1, 0.12)
    cr.set_line_width(1.5 * s)
    cr.stroke()
    rrect(cr, x + 18 * s, y + 20 * s, 8 * s, h - 40 * s, 4 * s)
    cr.set_source_rgb(*GOLD)
    cr.fill()
    msg = TICKER_GAP.join(items)
    size = 26 * s
    strip = _ticker_strip(cr, msg + TICKER_GAP, size)
    tw = strip[1] - strip[3]
    tx, room = x + 44 * s, w - 44 * s - h / 2
    if offline:
        ow, _ = text(cr, "Son kayıtlı bilgi", -10000, -10000, 18 * s)
        room -= ow + 60 * s
    ty = y + (h - size * 1.4) / 2
    if offline:
        ox = x + w - ow - 58 * s
        rrect(cr, ox, y + 14 * s, ow + 44 * s, 44 * s, 22 * s)
        cr.set_source_rgba(1, 1, 1, 0.1)
        cr.fill()
        text(cr, "Son kayıtlı bilgi", ox + 22 * s, y + 24 * s, 18 * s, alpha=0.75)
    if tw <= room:
        text(cr, msg, tx, ty, size, alpha=0.92, weight=Pango.Weight.SEMIBOLD)
        return None
    # Yazı bir kez resme çizilir; her karede yalnızca kaydırılarak basılır (tam piksele oturur, titremez)
    surf, loop = strip[0], strip[1]
    rect = (int(tx), int(y), int(room) + 1, int(h) + 1)

    def moving(c, _v):
        # Ekranın kare zamanı (frame clock): kareler arası adım eşit olur
        off = ((FRAME_TIME[0] or time.monotonic()) * TICKER_SPEED * s) % loop
        c.save()
        c.rectangle(tx, y, room, h)
        c.clip()
        for k in (0, 1):
            c.set_source_surface(surf, round(tx - off + k * loop), round(ty))
            c.paint()
        c.restore()

    if live:
        live(rect, moving)
    else:
        moving(cr, None)
    return rect


def draw_notice_band(cr, w, s, n):
    """İdareden anons, üstte bant (kilit ekranında)"""
    bw, bh = 1300 * s, 120 * s
    x, y = (w - bw) / 2, 30 * s
    rrect(cr, x, y, bw, bh, 24 * s)
    cr.set_source_rgb(0.11, 0.1, 0.09)
    cr.fill()
    rrect(cr, x + 32 * s, y + 28 * s, 64 * s, 64 * s, 16 * s)
    cr.set_source_rgb(*GOLD)
    cr.fill()
    text(cr, "!", x + 64 * s, y + 32 * s, 32 * s, color=(0.11, 0.1, 0.09), align="center")
    text(cr, n.get("text", ""), x + 122 * s, y + 20 * s, 28 * s, max_w=bw - 150 * s)
    sub = n.get("sub") or "İdareden{} · {} saniye sonra kalkar".format(" (" + n["by"] + ")" if n.get("by") else "", n.get("left", 0))
    text(cr, sub, x + 122 * s, y + 70 * s, 18 * s, alpha=0.65, weight=Pango.Weight.NORMAL, max_w=bw - 150 * s)


def draw_full_notice(cr, w, h, s, n):
    """İdareden tam ekran anons"""
    import cairo

    g = cairo.LinearGradient(0, 0, w, h)
    g.add_color_stop_rgb(0, 0.12, 0.23, 0.18)
    g.add_color_stop_rgb(1, 0.04, 0.09, 0.07)
    cr.set_source(g)
    cr.paint()
    text(cr, "İDAREDEN ANONS", w / 2, 300 * s, 28 * s, color=GREEN, align="center")
    text(cr, n.get("text", ""), w / 2, 370 * s, 64 * s, max_w=w - 240 * s, lines=3, align="center")
    text(cr, "{} saniye sonra kendiliğinden kalkar".format(n.get("left", 0)), w / 2, h - 120 * s, 22 * s, alpha=0.55, weight=Pango.Weight.NORMAL, align="center")


class NoticeWindow(Gtk.Window):
    """Tahta açıkken anons: üstte bant (dokunmayı engellemez) ya da tam ekran (60 sn)"""

    def __init__(self, app, full):
        super().__init__(type=Gtk.WindowType.POPUP)
        self.app = app
        self.full = full
        self.set_keep_above(True)
        self.area = Gtk.DrawingArea()
        self.area.connect("draw", self.on_draw)
        self.add(self.area)
        mon = Gdk.Display.get_default().get_primary_monitor() or Gdk.Display.get_default().get_monitor(0)
        geo = mon.get_geometry()
        self.scale = min(geo.width / 1920.0, geo.height / 1080.0)
        if full:
            self.set_default_size(geo.width, geo.height)
            self.move(geo.x, geo.y)
        else:
            bw, bh = int(1300 * self.scale), int(120 * self.scale)
            self.set_default_size(bw, bh)
            self.move(geo.x + (geo.width - bw) // 2, geo.y + int(30 * self.scale))

    def on_draw(self, widget, cr):
        w, h = widget.get_allocated_width(), widget.get_allocated_height()
        n = (self.app.state or {}).get("notice") or {}
        if self.full:
            draw_full_notice(cr, w, h, self.scale, n)
        else:
            cr.set_source_rgb(0.11, 0.1, 0.09)
            cr.paint()
            s = self.scale
            rrect(cr, 32 * s, 28 * s, 64 * s, 64 * s, 16 * s)
            cr.set_source_rgb(*GOLD)
            cr.fill()
            text(cr, "!", 64 * s, 32 * s, 32 * s, color=(0.11, 0.1, 0.09), align="center")
            text(cr, n.get("text", ""), 122 * s, 20 * s, 28 * s, max_w=w - 150 * s)
            text(cr, "İdareden · {} saniye sonra kalkar".format(n.get("left", 0)), 122 * s, 70 * s, 18 * s, alpha=0.65, weight=Pango.Weight.NORMAL, max_w=w - 150 * s)


FILE_COLORS = {"pdf": (0.86, 0.15, 0.15), "ppt": (0.92, 0.35, 0.05), "pptx": (0.92, 0.35, 0.05), "odp": (0.92, 0.35, 0.05), "doc": (0.15, 0.39, 0.92), "docx": (0.15, 0.39, 0.92), "odt": (0.15, 0.39, 0.92), "xls": (0.09, 0.64, 0.29), "xlsx": (0.09, 0.64, 0.29), "ods": (0.09, 0.64, 0.29)}


def incoming_dir():
    """Masaüstündeki "Gelen dosyalar" klasörü (oturum kullanıcısının)"""
    desk = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP) or os.path.join(os.path.expanduser("~"), "Masaüstü")
    return os.path.join(desk, "Gelen dosyalar")


def clean_incoming():
    """Gelen dosyalar gün sonunda silinir; ders klasörlerinin (ders hazırlığı) içi de silinir, boş kalan klasör kalkar"""
    today = time.strftime("%Y-%m-%d")
    old = lambda p: time.strftime("%Y-%m-%d", time.localtime(os.path.getmtime(p))) != today
    d = incoming_dir()
    try:
        for name in os.listdir(d):
            p = os.path.join(d, name)
            if os.path.isfile(p) and old(p):
                os.remove(p)
            elif os.path.isdir(p) and not os.path.islink(p):
                for sub in os.listdir(p):
                    q = os.path.join(p, sub)
                    if os.path.isfile(q) and old(q):
                        os.remove(q)
                if not os.listdir(p):
                    os.rmdir(p)
    except OSError:
        pass


class FileToast(Gtk.Window):
    """Tahta açıkken gelen dosya: sağ altta kutu, "Aç" ve "Sonra" (tasarım A). Dosya masaüstündeki "Gelen dosyalar"
    klasörüne kopyalanır; "Aç" onu tahtanın kendi programıyla açar."""

    def __init__(self, app):
        super().__init__(type=Gtk.WindowType.TOPLEVEL)
        self.app = app
        self.file = None
        self.set_decorated(False)
        self.set_keep_above(True)
        self.set_skip_taskbar_hint(True)
        self.set_skip_pager_hint(True)
        self.set_accept_focus(False)
        self.set_type_hint(Gdk.WindowTypeHint.NOTIFICATION)
        mon = Gdk.Display.get_default().get_primary_monitor() or Gdk.Display.get_default().get_monitor(0)
        geo = mon.get_geometry()
        wa = mon.get_workarea()
        self.s = min(geo.width / 1920.0, geo.height / 1080.0)
        bw, bh = int(680 * self.s), int(270 * self.s)
        self.set_default_size(bw, bh)
        # Sağ alttaki "Tahta açık" kartının üstünde (üst üste binmez; kart taşındıysa keep_above_buttons yerine koyar)
        above = int((OpenCard.H + 12 + 18) * self.s)
        self.move(wa.x + wa.width - bw - int(16 * self.s), wa.y + wa.height - bh - above)
        self.area = Gtk.DrawingArea()
        self.area.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.TOUCH_MASK)
        self.area.connect("draw", self.on_draw)
        self.area.connect("button-press-event", lambda w, e: self.press(e.x, e.y))
        self.area.connect("touch-event", lambda w, e: self.press(e.x, e.y) if e.type == Gdk.EventType.TOUCH_BEGIN else None)
        self.add(self.area)
        self.hits = []

    def keep_above_buttons(self):
        """Pencere yöneticisi kutuyu başka yere koysa da sağ alttaki düğmelerin gerçek yerine göre üstte tutar"""
        tops, right = [], None
        for b in (self.app.open_card,):
            if b is not None and b.get_mapped():
                bx, by = b.get_position()
                tops.append(by)
                right = max(right or 0, bx + b.get_size()[0])
        if not tops or not self.get_mapped():
            return
        x, y = self.get_position()
        w, h = self.get_size()
        want = (max(0, right - w), max(0, min(tops) - h - int(18 * self.s)))
        if (x, y) != want:
            self.move(*want)

    def on_draw(self, widget, cr):
        w, h = widget.get_allocated_width(), widget.get_allocated_height()
        s = self.s
        f = self.file or {}
        self.hits = []
        cr.set_source_rgb(0.11, 0.1, 0.09)
        cr.paint()
        ext = f.get("name", "").rsplit(".", 1)[-1].lower()
        rrect(cr, 30 * s, 30 * s, 84 * s, 100 * s, 14 * s)
        cr.set_source_rgb(*FILE_COLORS.get(ext, (0.4, 0.45, 0.55)))
        cr.fill()
        text(cr, ext.upper()[:4], 72 * s, 64 * s, 20 * s, align="center")
        text(cr, f.get("name", ""), 140 * s, 36 * s, 26 * s, max_w=w - 230 * s)
        # Sağ üstte kapatma (×): "Sonra" ile aynı; dosya "Gelen dosyalar"da kalır
        cx, cy, cr_ = w - 46 * s, 40 * s, 22 * s
        cr.new_sub_path()
        cr.arc(cx, cy, cr_, 0, 2 * math.pi)
        cr.set_source_rgba(1, 1, 1, 0.12)
        cr.fill()
        cr.set_source_rgb(*INK)
        cr.set_line_width(3 * s)
        cr.set_line_cap(1)
        for dx, dy in ((1, 1), (1, -1)):
            cr.move_to(cx - 8 * s * dx, cy - 8 * s * dy)
            cr.line_to(cx + 8 * s * dx, cy + 8 * s * dy)
        cr.stroke()
        self.hits.append(((cx - 34 * s, 0, 80 * s, 80 * s), "later"))
        size = f.get("size") or 0
        info = " · ".join(x for x in [(f.get("by") or "") + (" gönderdi" if f.get("by") else ""), ("{} KB".format(max(1, round(size / 1e3))) if size < 1e6 else "{:.1f} MB".format(size / 1e6).replace(".", ",")) if size else ""] if x)
        more = len(self.app.files) - 1
        if more > 0:
            info += " · +{} dosya".format(more)
        text(cr, info, 140 * s, 84 * s, 18 * s, alpha=0.7, weight=Pango.Weight.NORMAL, max_w=w - 230 * s)
        if not f.get("path"):
            # İniyor: kutu hemen görünür, yüzde dolar; inince "Aç" gelir
            pct = f.get("percent")
            label = "Bağlantı kesildi, yeniden deneniyor…" if f.get("waiting") else "İndiriliyor" + (" %{}".format(pct) if pct is not None else "…")
            text(cr, label, 30 * s, h - 30 * s - 72 * s, 20 * s, alpha=0.8, color=GOLD if f.get("waiting") else INK)
            bx, by, bwid = 30 * s, h - 30 * s - 22 * s, w - 60 * s
            rrect(cr, bx, by, bwid, 10 * s, 5 * s)
            cr.set_source_rgba(1, 1, 1, 0.15)
            cr.fill()
            rrect(cr, bx, by, max(10 * s, bwid * (pct or 3) / 100.0), 10 * s, 5 * s)
            cr.set_source_rgb(*GREEN)
            cr.fill()
            return
        bw = (w - 30 * s * 2 - 16 * s) / 2
        for i, (label, kind) in enumerate((("Aç", "open"), ("Sonra", "later"))):
            x = 30 * s + i * (bw + 16 * s)
            y = h - 30 * s - 72 * s
            rrect(cr, x, y, bw, 72 * s, 16 * s)
            if kind == "open":
                cr.set_source_rgb(*GOLD)
            else:
                cr.set_source_rgba(1, 1, 1, 0.12)
            cr.fill()
            text(cr, label, x + bw / 2, y + 18 * s, 24 * s, align="center", color=(0.11, 0.1, 0.09) if kind == "open" else INK)
            self.hits.append(((x, y, bw, 72 * s), kind))

    def press(self, x, y):
        for (hx, hy, hw, hh), kind in self.hits:
            if hx <= x <= hx + hw and hy <= y <= hy + hh:
                self.app.file_action(self.file, kind)
                return True
        return False


def stack_above(win, below):
    """Pencereyi sağ alttaki görünür pencerelerin (kartlar, kutular) üstüne koyar"""
    under = [w for w in below if w is not None and w is not win and w.get_mapped()]
    if not under or not win.get_mapped():
        return
    top = min(w.get_position()[1] for w in under)
    right = max(w.get_position()[0] + w.get_size()[0] for w in under)
    w, h = win.get_size()
    want = (max(0, right - w), max(0, top - h - int(18 * win.s)))
    if win.get_position() != want:
        win.move(*want)


class CallToast(FileToast):
    """İdareden çağrı (tasarım A): sağ altta, düğmelerin üstünde kart; "Gördüm" ile kapanır. Öğrenci adı yazmaz."""

    def __init__(self, app):
        super().__init__(app)
        self.call = None
        bw, bh = int(680 * self.s), int(230 * self.s)
        self.set_default_size(bw, bh)

    def keep_above_buttons(self):
        """Gelen dosya ve ders hazırlığı kutuları da varsa onların üstünde, yoksa "Tahta açık" kartının üstünde durur"""
        stack_above(self, (self.app.toast, self.app.prep_toast, self.app.open_card))

    def on_draw(self, widget, cr):
        w, h = widget.get_allocated_width(), widget.get_allocated_height()
        s = self.s
        c = self.call or {}
        self.hits = []
        cr.set_source_rgb(0.11, 0.1, 0.09)
        cr.paint()
        # Turuncu şerit: idareden geldiği belli olsun
        cr.rectangle(0, 0, 10 * s, h)
        cr.set_source_rgb(0.92, 0.35, 0.05)
        cr.fill()
        text(cr, c.get("title", ""), 36 * s, 26 * s, 20 * s, color=(0.98, 0.6, 0.3))
        text(cr, c.get("text", ""), 36 * s, 62 * s, 28 * s, max_w=w - 72 * s, lines=2)
        bw = 220 * s
        x, y = w - 30 * s - bw, h - 30 * s - 72 * s
        rrect(cr, x, y, bw, 72 * s, 16 * s)
        cr.set_source_rgb(*GOLD)
        cr.fill()
        text(cr, "Gördüm", x + bw / 2, y + 18 * s, 24 * s, align="center", color=(0.11, 0.1, 0.09))
        self.hits.append(((x, y, bw, 72 * s), "seen"))

    def press(self, x, y):
        for (hx, hy, hw, hh), kind in self.hits:
            if hx <= x <= hx + hw and hy <= y <= hy + hh:
                self.app.call_seen(self.call)
                return True
        return False


HOLD_SEC = 2.0
OS_NOTICE_SEC = 30


class OsToast(FileToast):
    """Pardus güncellemesi kuruldu (tasarım B): tahta açılınca bir kez sağ altta. "Şimdi yeniden başlat" yanlışlıkla
    basılmasın diye 2 saniye basılı tutulur (dolan çubuk gösterilir); "Sonra" ya da 30 saniye kapatır."""

    def __init__(self, app):
        super().__init__(app)
        bw, bh = int(680 * self.s), int(270 * self.s)
        self.set_default_size(bw, bh)
        self.held_at = None
        self.done = False
        self.shown_at = time.monotonic()
        self.area.add_events(Gdk.EventMask.BUTTON_RELEASE_MASK)
        self.area.connect("button-release-event", lambda w, e: self.release())
        self.area.connect("touch-event", lambda w, e: self.release() if e.type in (Gdk.EventType.TOUCH_END, Gdk.EventType.TOUCH_CANCEL) else None)
        self.area.connect("leave-notify-event", lambda w, e: self.release())
        GLib.timeout_add(40, self.anim)

    def keep_above_buttons(self):
        stack_above(self, (self.app.toast, self.app.prep_toast, self.app.call_toast, self.app.open_card))

    def hold_frac(self):
        return min(1.0, (time.monotonic() - self.held_at) / HOLD_SEC) if self.held_at else 0.0

    def anim(self):
        if self.done or not self.get_mapped() and self.app.os_toast is not self:
            return False
        if self.held_at:
            if self.hold_frac() >= 1.0:
                self.done = True
                self.app.os_reboot_now()
                return False
            self.area.queue_draw()
        elif time.monotonic() - self.shown_at > OS_NOTICE_SEC:
            self.done = True
            self.app.os_notice_close()
            return False
        return True

    def on_draw(self, widget, cr):
        w, h = widget.get_allocated_width(), widget.get_allocated_height()
        s = self.s
        self.hits = []
        cr.set_source_rgb(0.12, 0.16, 0.22)
        cr.paint()
        text(cr, "Pardus güncellemesi kuruldu", 32 * s, 26 * s, 26 * s)
        text(cr, "Tahta ilk uygun teneffüste kendiliğinden yeniden başlayacak.", 32 * s, 66 * s, 20 * s, alpha=0.85, weight=Pango.Weight.NORMAL, max_w=w - 64 * s, lines=2)
        bh_ = 84 * s
        y = h - 28 * s - bh_
        later_w = 170 * s
        bw = w - 64 * s - later_w - 16 * s
        x = 32 * s
        # Basılı tutulan düğme: beyaz zemin, basılı tutuldukça soldan dolan kırmızı
        rrect(cr, x, y, bw, bh_, 16 * s)
        cr.set_source_rgb(1, 1, 1)
        cr.fill()
        f = self.hold_frac()
        if f > 0:
            cr.save()
            rrect(cr, x, y, bw, bh_, 16 * s)
            cr.clip()
            cr.rectangle(x, y, bw * f, bh_)
            cr.set_source_rgba(RED[0], RED[1], RED[2], 0.35)
            cr.fill()
            cr.restore()
        label = "Basılı tutun…" if self.held_at else "Şimdi yeniden başlat"
        text(cr, label, x + bw / 2, y + 12 * s, 24 * s, align="center", color=(0.07, 0.09, 0.12))
        text(cr, "Açık dosyalar kapanır · 2 sn basılı tutun", x + bw / 2, y + 50 * s, 15 * s, align="center", color=(0.3, 0.33, 0.38), weight=Pango.Weight.NORMAL)
        self.hits.append(((x, y, bw, bh_), "reboot"))
        lx = x + bw + 16 * s
        rrect(cr, lx, y, later_w, bh_, 16 * s)
        cr.set_source_rgba(1, 1, 1, 0.35)
        cr.set_line_width(2 * s)
        cr.stroke()
        text(cr, "Sonra", lx + later_w / 2, y + 26 * s, 24 * s, align="center")
        self.hits.append(((lx, y, later_w, bh_), "later"))

    def press(self, x, y):
        for (hx, hy, hw, hh), kind in self.hits:
            if hx <= x <= hx + hw and hy <= y <= hy + hh:
                if kind == "reboot":
                    self.held_at = time.monotonic()
                    self.area.queue_draw()
                else:
                    self.done = True
                    self.app.os_notice_close()
                return True
        return False

    def release(self):
        # Süre dolmadan bırakılırsa hiçbir şey olmaz
        if self.held_at and not self.done:
            self.held_at = None
            self.shown_at = time.monotonic()
            self.area.queue_draw()


class PrepToast(FileToast):
    """Bu ders için hazırladıklarınız (tasarım 4A): öğretmenin önceden eklediği dosya ve bağlantılar tek kartta;
    "Sonra" dosyaları "Gelen dosyalar"a koyar, "Hepsini aç" hepsini açar."""

    def __init__(self, app):
        super().__init__(app)
        self.prep = None
        self.resize_for(1)

    def keep_above_buttons(self):
        """Gelen dosya kutusu da varsa onun üstünde, yoksa "Tahta açık" kartının üstünde durur"""
        stack_above(self, (self.app.toast, self.app.open_card))

    def resize_for(self, n):
        bw, bh = int(680 * self.s), int((170 + 48 * min(n, 5)) * self.s)
        self.set_default_size(bw, bh)
        self.set_size_request(bw, bh)
        self.resize(bw, bh)

    def on_draw(self, widget, cr):
        w, h = widget.get_allocated_width(), widget.get_allocated_height()
        s = self.s
        items = (self.prep or {}).get("items") or []
        self.hits = []
        cr.set_source_rgb(0.11, 0.1, 0.09)
        cr.paint()
        text(cr, "Bu ders için hazırladıklarınız", 30 * s, 26 * s, 24 * s)
        y = 74 * s
        for it in items[:5]:
            if it.get("kind") == "link":
                label, info = it.get("name", ""), "bağlantı"
            else:
                pct = it.get("percent")
                label, info = it.get("name", ""), ("" if it.get("path") else "iniyor" + (" %{}".format(pct) if pct is not None else "…"))
            text(cr, label, 30 * s, y, 20 * s, weight=Pango.Weight.NORMAL, max_w=w - 220 * s)
            if info:
                text(cr, info, w - 30 * s, y + 2 * s, 17 * s, alpha=0.6, align="right", weight=Pango.Weight.NORMAL)
            y += 48 * s
        if len(items) > 5:
            text(cr, "+{} içerik".format(len(items) - 5), 30 * s, y - 10 * s, 17 * s, alpha=0.6, weight=Pango.Weight.NORMAL)
        ready = all(it.get("kind") == "link" or it.get("path") for it in items)
        bw = (w - 30 * s * 2 - 16 * s) / 2
        for i, (label, kind) in enumerate((("Sonra", "later"), ("Hepsini aç", "open"))):
            x = 30 * s + i * (bw + 16 * s)
            by = h - 30 * s - 72 * s
            rrect(cr, x, by, bw, 72 * s, 16 * s)
            if kind == "open":
                cr.set_source_rgba(*(GOLD + ((1.0,) if ready else (0.45,))))
            else:
                cr.set_source_rgba(1, 1, 1, 0.12)
            cr.fill()
            text(cr, label, x + bw / 2, by + 18 * s, 24 * s, align="center", color=(0.11, 0.1, 0.09) if kind == "open" else INK)
            if kind != "open" or ready:
                self.hits.append(((x, by, bw, 72 * s), kind))

    def press(self, x, y):
        for (hx, hy, hw, hh), kind in self.hits:
            if hx <= x <= hx + hw and hy <= y <= hy + hh:
                self.app.prep_action(self.prep, kind)
                return True
        return False


def draw_qr(cr, payload, x, y, size):
    qr = _qr_cache.get(payload)
    if qr is None:
        _qr_cache.clear()
        qr = qrcodegen.QrCode.encode_text(payload, qrcodegen.QrCode.Ecc.MEDIUM)
        _qr_cache[payload] = qr
    n = qr.get_size()
    cell = size / n
    cr.set_source_rgb(0.04, 0.07, 0.13)
    for yy in range(n):
        for xx in range(n):
            if qr.get_module(xx, yy):
                cr.rectangle(x + xx * cell, y + yy * cell, cell + 0.5, cell + 0.5)
    cr.fill()


def draw_lock_icon(cr, x, y, size, color):
    """Küçük asma kilit (yazı tipinde simge olmayabilir)"""
    cr.new_path()
    cr.set_source_rgb(*color)
    cr.set_line_width(max(1.5, size * 0.13))
    r = size * 0.26
    cr.new_sub_path()
    cr.arc(x + size / 2, y + size * 0.42, r, math.pi, 0)
    cr.stroke()
    rrect(cr, x + size * 0.14, y + size * 0.42, size * 0.72, size * 0.52, size * 0.1)
    cr.fill()


class _TapWindow(Gtk.Window):
    """Dokunulabilen küçük üst pencere (odak almaz, çalışılan pencerenin üstünde durur)"""

    def __init__(self, app):
        super().__init__(type=Gtk.WindowType.TOPLEVEL)
        self.app = app
        self.set_decorated(False)
        self.set_keep_above(True)
        self.set_skip_taskbar_hint(True)
        self.set_skip_pager_hint(True)
        self.set_accept_focus(False)
        self.set_type_hint(Gdk.WindowTypeHint.NOTIFICATION)
        mon = Gdk.Display.get_default().get_primary_monitor() or Gdk.Display.get_default().get_monitor(0)
        self.geo = mon.get_geometry()
        self.work = mon.get_workarea()
        self.s = min(self.geo.width / 1920.0, self.geo.height / 1080.0)
        self.area = Gtk.DrawingArea()
        self.area.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.TOUCH_MASK)
        self.area.connect("draw", self.on_draw)
        self.area.connect("button-press-event", lambda w, e: self.press(e.x, e.y))
        self.area.connect("touch-event", lambda w, e: self.press(e.x, e.y) if e.type == Gdk.EventType.TOUCH_BEGIN else None)
        self.add(self.area)
        self.hits = []

    def press(self, x, y):
        for (hx, hy, hw, hh), kind in self.hits:
            if hx <= x <= hx + hw and hy <= y <= hy + hh:
                self.app.board_action(kind)
                return True
        return False


class WarnWindow(_TapWindow):
    """Açık tahtada kilitlenmeye 1 dakika kala üstte ince hap: geri sayım, "+2 dk" ve "Şimdi kilitle" (tasarım A)"""

    def __init__(self, app, below_notice=False):
        super().__init__(app)
        s = self.s
        bw, bh = int(1120 * s), int(84 * s)
        self.set_default_size(bw, bh)
        top = (170 if below_notice else 14) * s
        self.move(self.geo.x + (self.geo.width - bw) // 2, self.geo.y + int(top))
        self.message = None
        self.message_until = 0.0

    def on_draw(self, widget, cr):
        w, h = widget.get_allocated_width(), widget.get_allocated_height()
        s = self.s
        st = self.app.state or {}
        self.hits = []
        cr.set_source_rgb(0.11, 0.1, 0.09)
        cr.paint()
        draw_lock_icon(cr, 26 * s, (h - 30 * s) / 2, 30 * s, GOLD)
        left = st.get("warn") or 0
        if self.message and time.monotonic() < self.message_until:
            label = self.message
        elif st.get("afterHours"):
            label = "Tahta {} sonra kilitlenecek".format(_mmss(left))
        else:
            label = "Teneffüste kilitlenecek · {}".format(_mmss(left))
        # Düğmeler sağdan sola
        x = w - 18 * s
        buttons = [("Şimdi kilitle", "lock-now", False)]
        if st.get("canExtend"):
            buttons.insert(0, ("+2 dk", "extend", True))
        for label_b, kind, gold in reversed(buttons):
            tw, _ = text(cr, label_b, -10000, -10000, 22 * s)
            bw = tw + 44 * s
            x -= bw
            rrect(cr, x, (h - 56 * s) / 2, bw, 56 * s, 16 * s)
            if gold:
                cr.set_source_rgb(*GOLD)
            else:
                cr.set_source_rgba(RED[0], RED[1], RED[2], 0.28)
            cr.fill()
            text(cr, label_b, x + bw / 2, (h - 56 * s) / 2 + 13 * s, 22 * s, align="center", color=(0.11, 0.1, 0.09) if gold else (1, 0.82, 0.82))
            self.hits.append(((x, 0, bw, h), kind))
            x -= 12 * s
        text(cr, label, 72 * s, (h - 30 * s) / 2, 24 * s, max_w=x - 84 * s)


def measure(label, size, weight=Pango.Weight.HEAVY):
    """Yazının genişliği (pencere boyutu çizimden önce bilinsin diye)"""
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, 1, 1)
    cr = cairo.Context(surf)
    layout = PangoCairo.create_layout(cr)
    desc = font_desc(size, weight)
    layout.set_font_description(desc)
    layout.set_text(label, -1)
    return layout.get_pixel_size()[0]


def draw_phone_icon(cr, x, y, size, color):
    """Telefona gönder: telefon ve içine giren ok"""
    cr.new_path()
    cr.set_source_rgb(*color)
    lw = max(1.5, size * 0.1)
    cr.set_line_width(lw)
    cr.set_line_cap(1)
    cr.set_line_join(1)
    # Telefon (sağda)
    rrect(cr, x + size * 0.42, y + size * 0.06, size * 0.5, size * 0.88, size * 0.12)
    cr.stroke()
    cr.move_to(x + size * 0.6, y + size * 0.8)
    cr.line_to(x + size * 0.74, y + size * 0.8)
    cr.stroke()
    # Ok (soldan telefona)
    cr.move_to(x + size * 0.04, y + size * 0.5)
    cr.line_to(x + size * 0.6, y + size * 0.5)
    cr.stroke()
    cr.move_to(x + size * 0.44, y + size * 0.34)
    cr.line_to(x + size * 0.6, y + size * 0.5)
    cr.line_to(x + size * 0.44, y + size * 0.66)
    cr.stroke()


def round_shape(win, w, h, r):
    """Pencerenin köşelerini `r` yarıçapla yuvarlatır (X şekil uzantısı; birleştirici olmayan tahtada da çalışır)"""
    try:
        region = cairo.Region()
        for y in range(h):
            dy = max(0.0, r - (y + 0.5)) if y < r else max(0.0, (y + 0.5) - (h - r))
            dx = r - math.sqrt(max(0.0, r * r - dy * dy)) if dy else 0.0
            region.union(cairo.RectangleInt(int(math.floor(dx)), y, max(0, w - 2 * int(math.floor(dx))), 1))
        win.shape_combine_region(region)
    except Exception:
        pass


def draw_clock_plus_icon(cr, x, y, size, color):
    """Süre uzatma: saat ve sağ üstte ileri ok"""
    cr.new_path()
    cr.set_source_rgb(*color)
    cr.set_line_width(max(1.5, size * 0.1))
    cr.set_line_cap(1)
    cr.set_line_join(1)
    cx, cy, r = x + size * 0.5, y + size * 0.54, size * 0.38
    cr.new_sub_path()
    cr.arc(cx, cy, r, -math.pi * 0.25, math.pi * 1.5)
    cr.stroke()
    cr.move_to(cx, cy - r * 0.55)
    cr.line_to(cx, cy)
    cr.line_to(cx + r * 0.45, cy + r * 0.35)
    cr.stroke()
    # Ok ucu (halkanın açık ucunda)
    tx, ty = cx + r * math.cos(-math.pi * 0.25), cy + r * math.sin(-math.pi * 0.25)
    cr.move_to(tx - size * 0.2, ty - size * 0.02)
    cr.line_to(tx, ty)
    cr.line_to(tx + size * 0.02, ty - size * 0.2)
    cr.stroke()


CARD_POS = os.path.expanduser("~/.config/okulyayin-tahta/kart.json")
CARD_BG = (0.067, 0.094, 0.153)
CARD_BLUE = (0.15, 0.39, 0.92)
CARD_RED = (0.86, 0.15, 0.15)


class OpenCard(_TapWindow):
    """Tahta açıkken sağ altta "Tahta açık" kartı (tasarım A): başlıkta açan ve kalan süre; altında "+2 dk",
    "Telefona" (bu derste kaydedilen dosya varken) ve "Kilitle" kutucukları. Başlıktan tutup sürüklenir; yeri
    hatırlanır, ekranın dışına çıkmaz."""

    W, H, HEAD = 460, 178, 50

    def __init__(self, app):
        super().__init__(app)
        s = self.s
        self.bw, self.bh = int(self.W * s), int(self.H * s)
        self.set_default_size(self.bw, self.bh)
        self.set_size_request(self.bw, self.bh)
        self.connect("realize", lambda *_: round_shape(self, self.bw, self.bh, int(20 * s)))
        self.drag = None
        self.area.add_events(Gdk.EventMask.POINTER_MOTION_MASK | Gdk.EventMask.BUTTON_RELEASE_MASK)
        self.area.connect("button-press-event", lambda w, e: self.drag_start(e))
        self.area.connect("motion-notify-event", lambda w, e: self.drag_move(e) if self.drag else None)
        self.area.connect("button-release-event", lambda w, e: self.drag_end())
        self.area.connect("touch-event", self.on_touch)
        x, y = self.saved_pos()
        self.move(x, y)

    def default_pos(self):
        wa = self.work
        return wa.x + wa.width - self.bw - int(16 * self.s), wa.y + wa.height - self.bh - int(12 * self.s)

    def clamp(self, x, y):
        wa = self.work
        return max(wa.x, min(int(x), wa.x + wa.width - self.bw)), max(wa.y, min(int(y), wa.y + wa.height - self.bh))

    def saved_pos(self):
        pos = getattr(self.app, "card_pos", None)
        if pos is None:
            try:
                with open(CARD_POS) as f:
                    d = json.load(f)
                # Ekran çözünürlüğü değiştiyse eski yer kullanılmaz
                if d.get("screen") == [self.geo.width, self.geo.height]:
                    pos = (d["x"], d["y"])
            except (OSError, ValueError, KeyError, TypeError):
                pos = None
        return self.clamp(*pos) if pos else self.default_pos()

    def save_pos(self, x, y):
        self.app.card_pos = (x, y)
        try:
            os.makedirs(os.path.dirname(CARD_POS), exist_ok=True)
            with open(CARD_POS, "w") as f:
                json.dump({"x": x, "y": y, "screen": [self.geo.width, self.geo.height]}, f)
        except OSError:
            pass

    def press(self, x, y):
        # Başlık sürükleme yeridir; kutucuklar dokununca çalışır
        if y < self.HEAD * self.s:
            return False
        return super().press(x, y)

    def drag_start(self, e):
        if e.y < self.HEAD * self.s:
            x, y = self.get_position()
            self.drag = (e.x_root, e.y_root, x, y)

    def drag_move(self, e):
        rx, ry, x, y = self.drag
        self.move(*self.clamp(x + e.x_root - rx, y + e.y_root - ry))

    def drag_end(self):
        if self.drag:
            self.drag = None
            self.save_pos(*self.clamp(*self.get_position()))
            if self.app.toast is not None:
                self.app.toast.keep_above_buttons()

    def on_touch(self, w, e):
        if e.type == Gdk.EventType.TOUCH_BEGIN:
            self.drag_start(e)
        elif e.type == Gdk.EventType.TOUCH_UPDATE and self.drag:
            self.drag_move(e)
        elif e.type in (Gdk.EventType.TOUCH_END, Gdk.EventType.TOUCH_CANCEL):
            self.drag_end()

    def on_draw(self, widget, cr):
        w, h = widget.get_allocated_width(), widget.get_allocated_height()
        s = self.s
        st = self.app.state or {}
        self.hits = []
        cr.set_source_rgb(*CARD_BG)
        cr.paint()
        rrect(cr, 0.75, 0.75, w - 1.5, h - 1.5, 20 * s)
        cr.set_source_rgba(1, 1, 1, 0.14)
        cr.set_line_width(1.5)
        cr.stroke()
        pad = 14 * s
        # Tutamak (altı nokta) ve başlık
        cr.set_source_rgba(1, 1, 1, 0.45)
        for i in range(3):
            for j in range(2):
                cr.new_sub_path()
                cr.arc(pad + 4 * s + j * 7 * s, 18 * s + i * 7 * s, 1.8 * s, 0, 2 * math.pi)
                cr.fill()
        tw, _ = text(cr, "Tahta açık", pad + 20 * s, 12 * s, 21 * s, weight=Pango.Weight.HEAVY)
        left = int(st.get("openLeft") or 0)
        mins = max(1, (left + 59) // 60)
        by = st.get("openedBy")
        # Kalan süre her zaman görünür; yer yetmezse yalnızca ad kısalır
        tail = " · {} dk".format(mins) if by else "{} dk kaldı".format(mins)
        tail_w = measure(tail, 15 * s, Pango.Weight.NORMAL)
        text(cr, tail, w - pad - tail_w, 16 * s, 15 * s, alpha=0.72, weight=Pango.Weight.NORMAL)
        if by:
            info_x = pad + 20 * s + tw + 14 * s
            room = w - pad - tail_w - info_x
            name = "{} açtı".format(by)
            nw = min(room, measure(name, 15 * s, Pango.Weight.NORMAL) + 2)
            text(cr, name, w - pad - tail_w - nw, 16 * s, 15 * s, alpha=0.72, weight=Pango.Weight.NORMAL, max_w=nw)
        # Kutucuklar
        tiles = [("+2 dk", "extend", CARD_BLUE, draw_clock_plus_icon, bool(st.get("canExtend")))]
        if ((st.get("outbox") or {}).get("can")):
            tiles.append(("Telefona", "out-open", TEAL, draw_phone_icon, True))
        tiles.append(("Kilitle", "lock-now", CARD_RED, draw_lock_icon, True))
        gap = 10 * s
        ty, th = self.HEAD * s, h - self.HEAD * s - pad
        tw_ = (w - 2 * pad - gap * (len(tiles) - 1)) / len(tiles)
        for i, (label, kind, color, icon, on) in enumerate(tiles):
            tx = pad + i * (tw_ + gap)
            rrect(cr, tx, ty, tw_, th, 14 * s)
            cr.set_source_rgba(1, 1, 1, 0.07)
            cr.fill()
            a = 1.0 if on else 0.38
            isz = 48 * s
            rrect(cr, tx + (tw_ - isz) / 2, ty + 12 * s, isz, isz, 12 * s)
            cr.set_source_rgba(color[0], color[1], color[2], a)
            cr.fill()
            cr.push_group()
            icon(cr, tx + (tw_ - 26 * s) / 2, ty + 12 * s + 11 * s, 26 * s, (1, 1, 1))
            cr.pop_group_to_source()
            cr.paint_with_alpha(a)
            text(cr, label, tx + tw_ / 2, ty + 68 * s, 17 * s, align="center", weight=Pango.Weight.HEAVY, alpha=a)
            if on:
                self.hits.append(((tx, ty, tw_, th), kind))


class OutPanel(_TapWindow):
    """Bu derste kaydedilen dosyalar: seçilir, "Telefonuma gönder" (A); kilitlenmeye 2 dk kala kendiliğinden açılır (C)"""

    ROW = 78

    def __init__(self, app, files, auto):
        super().__init__(app)
        s = self.s
        self.files = files
        self.auto = auto
        self.selected = set(range(len(files)))
        self.message = None
        self.sent_at = None
        rows = max(1, len(files))
        bw, bh = int(780 * s), int((120 + rows * self.ROW + 110) * s)
        self.set_default_size(bw, bh)
        if auto:
            # Üstteki uyarı hapının altında, ortada
            self.move(self.geo.x + (self.geo.width - bw) // 2, self.geo.y + int(120 * s))
        else:
            # "Tahta açık" kartının üstünde (kart taşındıysa onun yerine göre)
            wa = self.work
            card = app.open_card
            if card is not None and card.get_mapped():
                cx, cy = card.get_position()
                x = max(wa.x, min(cx + card.bw - bw, wa.x + wa.width - bw))
                y = cy - bh - int(12 * s) if cy - bh - int(12 * s) >= wa.y else cy + card.bh + int(12 * s)
                self.move(int(x), int(max(wa.y, min(y, wa.y + wa.height - bh))))
            else:
                self.move(wa.x + wa.width - bw - int(16 * s), wa.y + wa.height - bh - int(84 * s))

    def on_draw(self, widget, cr):
        w, h = widget.get_allocated_width(), widget.get_allocated_height()
        s = self.s
        st = ((self.app.state or {}).get("outbox") or {}).get("state") or {}
        self.hits = []
        cr.set_source_rgb(0.12, 0.14, 0.17)
        cr.paint()
        cr.set_source_rgba(1, 1, 1, 0.18)
        cr.set_line_width(2 * s)
        cr.rectangle(s, s, w - 2 * s, h - 2 * s)
        cr.stroke()
        text(cr, "Dosyalarınızı almak ister misiniz?" if self.auto else "Telefona gönder", 28 * s, 22 * s, 28 * s, max_w=w - 56 * s)
        text(cr, "Bu derste kaydedilen dosyalar" if self.files else "Bu derste kaydedilen dosya yok", 28 * s, 68 * s, 20 * s, alpha=0.7, weight=Pango.Weight.NORMAL)
        y = 110 * s
        if not self.files:
            text(cr, "Dosyayı Masaüstüne ya da Belgeler'e kaydedip yeniden deneyin.", 28 * s, y + 18 * s, 21 * s, alpha=0.85, weight=Pango.Weight.NORMAL, max_w=w - 56 * s, lines=2)
        for i, f in enumerate(self.files):
            ry = y + i * self.ROW * s
            on = i in self.selected
            rrect(cr, 28 * s, ry + 18 * s, 36 * s, 36 * s, 8 * s)
            if on:
                cr.set_source_rgb(0.02, 0.59, 0.41)
                cr.fill()
                text(cr, "✓", 46 * s, ry + 20 * s, 24 * s, align="center")
            else:
                cr.set_source_rgba(1, 1, 1, 0.45)
                cr.set_line_width(3 * s)
                cr.stroke()
            text(cr, f["name"], 84 * s, ry + 12 * s, 23 * s, max_w=w - 112 * s)
            text(cr, outbox.fmt_size(f["size"]), 84 * s, ry + 46 * s, 17 * s, alpha=0.6, weight=Pango.Weight.NORMAL)
            self.hits.append(((0, ry, w, self.ROW * s), "out-toggle:{}".format(i)))
        by = h - 92 * s
        # Durum satırı: gönderiliyor / gönderildi / hata
        status, color = None, INK
        if self.message:
            status, color = self.message, RED
        elif self.sent_at and st:
            if st.get("busy"):
                status = "Gönderiliyor {}/{}…".format(st.get("done", 0), st.get("total", 0))
            elif st.get("error"):
                status, color = st["error"], RED
            else:
                status, color = "Gönderildi. Telefonunuzdaki bildirimden kaydedin.", GREEN
        if status:
            text(cr, status, 28 * s, by - 36 * s, 19 * s, color=color, max_w=w - 56 * s)
        cw = 170 * s
        rrect(cr, w - 28 * s - cw, by, cw, 62 * s, 16 * s)
        cr.set_source_rgba(1, 1, 1, 0.12)
        cr.fill()
        text(cr, "Kapat", w - 28 * s - cw / 2, by + 16 * s, 23 * s, align="center")
        self.hits.append(((w - 28 * s - cw, by, cw, 62 * s), "out-close"))
        if self.files:
            sw = w - 56 * s - cw - 16 * s
            n = len(self.selected)
            busy = bool(self.sent_at and st.get("busy"))
            rrect(cr, 28 * s, by, sw, 62 * s, 16 * s)
            cr.set_source_rgba(1, 1, 1, 1.0 if n and not busy else 0.35)
            cr.fill()
            text(cr, "Telefonuma gönder ({})".format(n), 28 * s + sw / 2, by + 16 * s, 23 * s, align="center", color=(0.1, 0.1, 0.12))
            if n and not busy:
                self.hits.append(((28 * s, by, sw, 62 * s), "out-send"))


def _gst_can_decode(path):
    """GStreamer bu kaydı çözebilir mi (telefon kaydı çoğunlukla AAC / m4a: gstreamer1.0-libav gerekir)"""
    if not shutil.which("gst-inspect-1.0"):
        return False
    ext = path.rsplit(".", 1)[-1].lower()
    need = ["avdec_aac", "faad"] if ext in ("m4a", "mp4", "aac", "3gp") else ["opusdec", "vorbisdec", "avdec_opus"] if ext in ("webm", "ogg") else ["mpg123audiodec", "avdec_mp3"] if ext == "mp3" else ["wavparse"]
    for el in need:
        try:
            if subprocess.run(["gst-inspect-1.0", el], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5).returncode == 0:
                return True
        except (OSError, subprocess.SubprocessError):
            pass
    return False


def play_notice(n):
    """Anons sesi: telefondan gönderilen kayıt bir kez çalınır. Kaydı çözebilen ilk oynatıcı kullanılır
    (GStreamer, ffplay, mpv, VLC, mplayer); hiçbiri yoksa nedeni günlüğe yazılır."""
    path = n.get("voice")
    if not path or not os.path.exists(path):
        return

    def run():
        players = []
        if shutil.which("gst-play-1.0") and _gst_can_decode(path):
            players.append(["gst-play-1.0", "--no-interactive", path])
        if shutil.which("ffplay"):
            players.append(["ffplay", "-nodisp", "-autoexit", "-loglevel", "error", path])
        if shutil.which("mpv"):
            players.append(["mpv", "--no-video", "--really-quiet", path])
        if shutil.which("cvlc"):
            players.append(["cvlc", "--play-and-exit", "--quiet", path])
        if shutil.which("mplayer"):
            players.append(["mplayer", "-really-quiet", "-novideo", path])
        # WAV (ses denemesi) GStreamer ya da medya oynatıcısı olmadan da çalar
        if path.lower().endswith(".wav"):
            players.extend([p, path] for p in ("paplay", "pw-play") if shutil.which(p))
            if shutil.which("aplay"):
                players.append(["aplay", "-q", path])
        for args in players:
            try:
                r = subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=90)
                if r.returncode == 0:
                    return
                print("anons sesi çalınamadı:", args[0], "çıkış", r.returncode, file=sys.stderr)
            except (OSError, subprocess.SubprocessError) as e:
                print("anons sesi çalınamadı:", args[0], e, file=sys.stderr)
        if not players:
            print("anons sesi çalınamadı: kaydı çözebilen oynatıcı yok (gstreamer1.0-libav gerekir)", file=sys.stderr)

    threading.Thread(target=run, daemon=True).start()


def enforce_volume(limit):
    """Ses üst sınırı: varsayılan çıkışın sesi sınırı aşıyorsa sınıra indirilir (pactl: PulseAudio / PipeWire).
    Tahtanın kendi Android'i ve donanım ses tuşları bunun dışındadır."""
    if not limit or limit >= 100 or not shutil.which("pactl"):
        return
    try:
        out = subprocess.run(["pactl", "get-sink-volume", "@DEFAULT_SINK@"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True, timeout=3).stdout
        levels = [int(x) for x in re.findall(r"(\d+)%", out)]
        if levels and max(levels) > limit:
            subprocess.run(["pactl", "set-sink-volume", "@DEFAULT_SINK@", "{}%".format(limit)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3)
    except (OSError, subprocess.SubprocessError, ValueError):
        pass


def sink_playing():
    """Ses ya da video çalıyor mu (duraklatılmamış ses akışı var mı); bilinmiyorsa False"""
    if not shutil.which("pactl"):
        return False
    try:
        out = subprocess.run(["pactl", "list", "sink-inputs"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True, timeout=3, env=dict(os.environ, LC_ALL="C")).stdout
    except (OSError, subprocess.SubprocessError):
        return False
    return "Corked: no" in out


def sink_muted():
    """Varsayılan ses çıkışı kapalı mı (pactl); bilinmiyorsa None"""
    if not shutil.which("pactl"):
        return None
    try:
        out = subprocess.run(["pactl", "get-sink-mute", "@DEFAULT_SINK@"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True, timeout=3).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    low = out.lower()
    if "yes" in low or "evet" in low:
        return True
    if "no" in low or "hayır" in low:
        return False
    return None


def _mmss(sec):
    sec = max(0, int(sec))
    return "{}:{:02d}".format(sec // 60, sec % 60)


# ---------- Gürültü uyarısı ----------


class NoiseMonitor:
    """Mikrofondan anlık ses düzeyi. Ses kaydedilmez ve hiçbir yere gönderilmez: her çeyrek saniyelik parçanın yalnızca
    düzeyi hesaplanır, parça atılır. Mikrofon yalnızca ölçüm gerekirken (kilitli tahtada teneffüs, öğle arası, boş
    ders) açık tutulur. Mikrofon yoksa dakikada bir yeniden denenir."""

    CHUNK = 16000 * 2 // 4

    def __init__(self):
        self.proc = None
        self.db = -90.0
        self.level = "mid"
        self.alert = False
        self.mute_until = 0.0
        self.failed_at = -1e9
        self.detector = planner.NoiseDetector()

    def running(self):
        return self.proc is not None and self.proc.poll() is None

    def start(self, level):
        self.level = level
        if self.running() or time.monotonic() - self.failed_at < 60:
            return
        if shutil.which("parec"):
            cmd = ["parec", "--raw", "--format=s16le", "--rate=16000", "--channels=1", "--latency-msec=250"]
        elif shutil.which("arecord"):
            cmd = ["arecord", "-q", "-t", "raw", "-f", "S16_LE", "-r", "16000", "-c", "1"]
        else:
            self.failed_at = time.monotonic()
            return
        try:
            self.proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        except OSError:
            self.failed_at = time.monotonic()
            return
        self.detector.reset()
        threading.Thread(target=self.read, args=(self.proc,), daemon=True).start()

    def read(self, proc):
        got = False
        while True:
            try:
                data = proc.stdout.read(self.CHUNK)
            except (OSError, ValueError):
                break
            if not data:
                break
            got = True
            t = time.monotonic()
            self.db = planner.level_db(data)
            if t < self.mute_until:
                continue
            if self.detector.feed(self.db, t, self.level):
                self.alert = True
        if proc is self.proc:
            # Mikrofon açılamadı ya da kapandı: bir dakika sonra yeniden denenir
            self.proc = None
            self.db = -90.0
            if not got:
                self.failed_at = time.monotonic()

    def stop(self):
        proc, self.proc = self.proc, None
        self.db = -90.0
        self.alert = False
        if proc is not None and proc.poll() is None:
            try:
                proc.terminate()
            except OSError:
                pass


BEEP_PATH = os.path.join(os.environ.get("XDG_RUNTIME_DIR") or tempfile.gettempdir(), "okulyayin-uyari.wav")


def beep_file():
    """Kısa ve yumuşak iki notalı uyarı sesi (bir kez üretilir)"""
    if os.path.exists(BEEP_PATH):
        return BEEP_PATH
    rate = 22050
    frames = bytearray()

    def tone(freq, ms):
        n = int(rate * ms / 1000)
        fade = int(rate * 0.02)
        for i in range(n):
            env = min(1.0, i / fade, (n - i) / fade)
            v = int(0.32 * 32767 * env * math.sin(2 * math.pi * freq * i / rate))
            frames.extend(int(v).to_bytes(2, "little", signed=True))

    def gap(ms):
        frames.extend(b"\x00\x00" * int(rate * ms / 1000))

    tone(880, 200)
    gap(110)
    tone(660, 320)
    try:
        with wave.open(BEEP_PATH + ".part", "wb") as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(rate)
            f.writeframes(bytes(frames))
        os.replace(BEEP_PATH + ".part", BEEP_PATH)
    except OSError:
        return None
    return BEEP_PATH


def beep_players(path):
    """Uyarı sesini çalabilecek programlar, denenme sırasıyla (biri çalamazsa sıradaki denenir)"""
    out = []
    for name in ("paplay", "pw-play"):
        if shutil.which(name):
            out.append([name, path])
    if shutil.which("aplay"):
        out.append(["aplay", "-q", path])
    if shutil.which("gst-play-1.0"):
        out.append(["gst-play-1.0", "--no-interactive", path])
    return out


def play_beep():
    path = beep_file()
    if not path:
        return

    def run():
        for args in beep_players(path):
            try:
                if subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10).returncode == 0:
                    return
                print("uyarı sesi çalınamadı:", args[0], file=sys.stderr)
            except (OSError, subprocess.SubprocessError) as e:
                print("uyarı sesi çalınamadı:", args[0], e, file=sys.stderr)
        print("uyarı sesi çalınamadı: çalıcı program yok", file=sys.stderr)

    threading.Thread(target=run, daemon=True).start()


def ensure_audible(limit, floor=50):
    """Ses denemesi: varsayılan çıkış kapalıysa açılır, sesi çok kısıksa okulun ses sınırını aşmadan yükseltilir"""
    if not shutil.which("pactl"):
        return
    try:
        if sink_muted():
            subprocess.run(["pactl", "set-sink-mute", "@DEFAULT_SINK@", "0"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3)
        out = subprocess.run(["pactl", "get-sink-volume", "@DEFAULT_SINK@"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True, timeout=3).stdout
        levels = [int(x) for x in re.findall(r"(\d+)%", out)]
        target = min(floor, int(limit)) if limit else floor
        if levels and max(levels) < target:
            subprocess.run(["pactl", "set-sink-volume", "@DEFAULT_SINK@", "{}%".format(target)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3)
    except (OSError, subprocess.SubprocessError, ValueError):
        pass


def draw_speaker(cr, x, y, size, color):
    """Hoparlör simgesi ve ses dalgaları"""
    cr.set_source_rgb(*color)
    cr.rectangle(x, y + size * 0.3, size * 0.3, size * 0.4)
    cr.fill()
    cr.move_to(x + size * 0.3, y + size * 0.3)
    cr.line_to(x + size * 0.6, y)
    cr.line_to(x + size * 0.6, y + size)
    cr.line_to(x + size * 0.3, y + size * 0.7)
    cr.close_path()
    cr.fill()
    cr.set_line_width(size * 0.08)
    for r in (0.22, 0.4):
        cr.new_sub_path()
        cr.arc(x + size * 0.68, y + size * 0.5, size * r, -0.9, 0.9)
        cr.stroke()


def draw_meter(cr, x, y, w, h, value, bars=16):
    """Yeşilden kırmızıya ses göstergesi (value 0-1)"""
    gap = w * 0.012
    bw = (w - gap * (bars - 1)) / bars
    for i in range(bars):
        on = i < value * bars
        if not on:
            cr.set_source_rgba(1, 1, 1, 0.14)
        elif i < bars * 0.5:
            cr.set_source_rgb(0.13, 0.77, 0.37)
        elif i < bars * 0.75:
            cr.set_source_rgb(0.98, 0.8, 0.08)
        else:
            cr.set_source_rgb(0.94, 0.27, 0.27)
        bh = h * (0.35 + 0.65 * i / (bars - 1))
        rrect(cr, x + i * (bw + gap), y + h - bh, bw, bh, min(6, bw / 3))
        cr.fill()


def draw_noise_card(cr, w, h, s, db):
    """Gürültü uyarısı (tasarım B): arka plan kararır, ortada ses göstergeli kart birkaç saniye kalır"""
    cr.set_source_rgba(0, 0, 0, 0.62)
    cr.paint()
    cw, ch = 1000 * s, 580 * s
    x, y = (w - cw) / 2, (h - ch) / 2
    rrect(cr, x, y, cw, ch, 40 * s)
    cr.set_source_rgb(0.12, 0.09, 0.09)
    cr.fill_preserve()
    cr.set_source_rgb(*RED)
    cr.set_line_width(6 * s)
    cr.stroke()
    draw_speaker(cr, w / 2 - 60 * s, y + 40 * s, 120 * s, RED)
    text(cr, "Ses çok yüksek", w / 2, y + 175 * s, 72 * s, align="center")
    text(cr, "Lütfen sessiz olalım.", w / 2, y + 300 * s, 40 * s, alpha=0.85, weight=Pango.Weight.NORMAL, align="center")
    value = max(0.0, min(1.0, (db + 60.0) / 54.0))
    draw_meter(cr, x + 150 * s, y + 400 * s, cw - 300 * s, 110 * s, value)


class App:
    def __init__(self):
        self.client = Client()
        self.state = None
        self.keypad = None
        # "Karekod okunmuyor mu?" ile açılan sayı (kilit ekranı kapanana kadar; karekodla birlikte değişir)
        self.number_shown = False
        # Masaüstüne dön (bağlanmamış tahta): yazılan şifre (None: pencere kapalı) ve klavye durumu
        self.pw = None
        self.pw_msg = ""
        self.pw_show = False
        self.pw_shift = False
        self.pw_sym = False
        self.pw_wait_until = 0.0
        self.message = ""
        self.windows = []
        self.warn = None
        self.open_card = None
        self.card_pos = None
        self.notice = None
        self.toast = None
        self.call_toast = None
        self.os_toast = None
        self.prep_toast = None
        self.files = []
        # Karekodun 30 sn'lik adımı: adım değişince yeni karekod beklemeden hemen istenir
        self.qr_step = crypto.scan_step()
        self.was_locked = True
        self.last_view = None
        self.last_logo = None
        self.opening_until = 0.0
        self.opening_view = None
        self.opening_logo = None
        self.out_panel = None
        self.out_offered = None
        self.noise = NoiseMonitor()
        self.noise_until = 0.0
        GLib.timeout_add(50, self.smooth)
        # Gürültü kartı açıkken ses göstergesi akıcı güncellenir
        GLib.timeout_add(150, self.noise_anim)
        self.grabbed = False
        clean_incoming()
        GLib.timeout_add_seconds(3600, lambda: (clean_incoming(), True)[1])
        display = Gdk.Display.get_default()
        primary = display.get_primary_monitor() or display.get_monitor(0)
        for i in range(display.get_n_monitors()):
            m = display.get_monitor(i)
            self.windows.append(LockWindow(self, m, m == primary))
        # Kapanışta kilit ekranı gizlenir: yoksa kapanma görüntüsünün arkasında görünür
        self.shutting_down = False
        try:
            bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, None)
            bus.signal_subscribe("org.freedesktop.login1", "org.freedesktop.login1.Manager", "PrepareForShutdown", "/org/freedesktop/login1", None, Gio.DBusSignalFlags.NONE, self.on_prepare_shutdown)
        except Exception as e:
            print("kapanış bildirimi dinlenemedi:", e, file=sys.stderr)
        self.tick()
        GLib.timeout_add(1000, self.tick)

    def on_prepare_shutdown(self, _conn, _sender, _path, _iface, _signal, params):
        if params.unpack()[0]:
            self.go_dark()

    def go_dark(self):
        """Bilgisayar kapanıyor: bütün pencereler gizlenir, dokunma serbest kalır, bir daha açılmaz"""
        self.shutting_down = True
        self.ungrab()
        for t in Gtk.Window.list_toplevels():
            t.hide()

    def desk_key(self, k):
        """Şifre penceresinde bir tuş (ekran klavyesi ya da takılı klavye)"""
        if k == "⌫":
            self.pw = self.pw[:-1]
        elif k == "⇧":
            self.pw_shift = not self.pw_shift
        elif k in ("?123", "abc"):
            self.pw_sym = k == "?123"
        elif k == "Aç":
            if not self.pw:
                return
            r = self.client.call({"op": "desktop", "password": self.pw}) or {}
            self.pw = ""
            self.pw_show = False
            if r.get("ok"):
                self.pw = None
                self.pw_msg = ""
            elif r.get("wait"):
                self.pw_wait_until = time.monotonic() + int(r["wait"])
                self.pw_msg = ""
            else:
                self.pw_msg = r.get("message") or "Hizmete ulaşılamadı."
        elif len(self.pw) < 128:
            self.pw += " " if k == "boşluk" else k
            if self.pw_shift and len(k) == 1:
                self.pw_shift = False

    def action(self, kind, arg):
        if kind == "desk":
            self.pw = ""
            self.pw_msg = ""
            self.pw_show = self.pw_shift = self.pw_sym = False
        elif kind == "pclose":
            self.pw = None
        elif kind == "pshow" and self.pw is not None:
            self.pw_show = not self.pw_show
        elif kind == "pk" and self.pw is not None:
            if time.monotonic() >= self.pw_wait_until:
                self.desk_key(arg)
        elif kind == "number":
            self.number_shown = True
        elif kind == "keypad":
            self.keypad = ""
            self.message = ""
        elif kind == "close":
            self.keypad = None
        elif kind == "key" and self.keypad is not None:
            if arg == "Sil":
                self.keypad = self.keypad[:-1]
            elif arg == "Tamam":
                r = self.client.call({"op": "code", "code": self.keypad}) or {}
                if r.get("ok"):
                    self.keypad = None
                    self.message = ""
                else:
                    self.message = r.get("message") or "Hizmete ulaşılamadı."
                    self.keypad = ""
            elif len(self.keypad) < 6:
                self.keypad += arg
        self.redraw()

    def tick(self):
        if self.shutting_down:
            return False
        st = self.client.call({"op": "state"})
        # Hizmet yanıt vermiyorsa bilgisayar kapanıyor olabilir (hizmet önce durur): kilit ekranı yeniden çizilmez
        if not st and system_stopping():
            self.go_dark()
            return False
        # Ses üst sınırı üç saniyede bir denetlenir
        self.vol_tick = getattr(self, "vol_tick", 0) + 1
        if st and self.vol_tick % 3 == 0:
            enforce_volume(st.get("volumeMax"))
        # Ses çalıyor mu 5 saniyede bir (açık tahtada güncelleme bekler), ses kapalı mı yarım dakikada bir (arıza testi)
        if st and self.vol_tick % 5 == 1:
            audio = {"op": "audio", "playing": sink_playing()}
            if self.vol_tick % 30 == 1:
                audio["muted"] = sink_muted()
            self.client.call(audio)
        # Hizmet güncellendi: kilit ekranı yeni sürümle yeniden açılır (başlatıcı betik 1 sn içinde açar). Hizmet
        # yeniden başlarken kilit ekranı kapanmaz (KillMode=process); yalnızca bu kısa geçiş olur.
        if st and st.get("version") and st["version"] != VERSION:
            print("hizmet yeni sürümde (%s), kilit ekranı yeniden açılıyor" % st["version"], file=sys.stderr)
            Gtk.main_quit()
            return False
        # Hizmet yanıt vermezse (yoğunluk ya da güncellemede yeniden başlama) son durum korunur: açık tahtada 1 dakika,
        # diğerlerinde birkaç saniye; uzun sürerse güvenli taraf: kilitli kal
        if st:
            self.miss = 0
        else:
            self.miss = getattr(self, "miss", 0) + 1
            if planner.ui_keep_state(getattr(self, "state", None), self.miss):
                st = self.state
        self.state = st if st else {"mode": "locked", "view": None, "online": False}
        # "desktop": bağlanmamış tahtada yönetici şifresiyle masaüstüne dönüldü (bir sonraki açılışa kadar)
        locked = self.state.get("mode") not in ("unlocked", "desktop")
        if self.state.get("mode") != "pairing":
            self.pw = None
        if locked and self.state.get("mode") == "locked" and self.state.get("view"):
            self.last_view = self.state["view"]
            self.last_logo = self.state.get("logo")
        # Kilitliyken açıldı: 2 sn "Etkileşimli tahta açılıyor" geçişi, sonra kilit ekranı kaybolur
        # Bilgisayar kapanırken geçiş gösterilmez (kapanışta "açılıyor" ekranı yanıp sönmesin)
        if not locked and self.was_locked and self.last_view is not None and st and not system_stopping():
            self.opening_until = time.monotonic() + OPENING_SEC
            self.opening_view = self.last_view
            self.opening_logo = self.last_logo
        self.was_locked = locked
        if self.opening_until and time.monotonic() >= self.opening_until:
            self.opening_until = 0.0
        if self.opening_until:
            # Geçiş sürerken pencereler açık ve dokunma kapalı kalır
            locked = True
        for w in self.windows:
            if locked and not w.get_visible():
                w.show_all()
                w.fullscreen()
            elif not locked and w.get_visible():
                w.hide()
        if locked:
            self.grab()
        else:
            self.ungrab()
            self.keypad = None
            self.number_shown = False
        self.noise_tick()
        self.clean_tick()
        # Anonsun sesi (telefondan kayıt) bir kez çalar; kilitliyken de
        n = self.state.get("notice") or {}
        if n.get("id") and n.get("id") != getattr(self, "played_notice", None):
            self.played_notice = n["id"]
            # İlk kurulumdaki ses denemesi (telefonda "Duydum" işaretlenir): ses kapalıysa ya da çok kısıksa açılır.
            # Ses kayıt olarak gelir; kayıt inmediyse uyarı sesi üç kez çalar.
            if n.get("beep"):
                ensure_audible(self.state.get("volumeMax"))
                if not n.get("voice"):
                    for i in range(3):
                        GLib.timeout_add(i * 900, lambda: (play_beep(), False)[1])
            play_notice(n)
        # Tahta açıkken anons ayrı pencerede (kilitliyken kilit ekranının içinde çizilir)
        notice = self.state.get("notice") if not locked else None
        kind = (notice or {}).get("full")
        if notice and (self.notice is None or self.notice.full != kind):
            if self.notice is not None:
                self.notice.destroy()
            self.notice = NoticeWindow(self, kind)
            self.notice.show_all()
        elif not notice and self.notice is not None:
            self.notice.destroy()
            self.notice = None
        # Gelen dosya: yalnızca tahta açıkken, sağ altta
        self.files = self.state.get("files") or [] if not locked else []
        # İnen dosya hemen masaüstündeki "Gelen dosyalar"a kopyalanır ("Aç" ya da "Sonra"ya basılmasa da orada olur)
        for f in self.files:
            if f.get("path"):
                self.to_incoming(f)
        # Kapatılan (×) dosyanın kutusu yeniden açılmaz: inince yalnızca "Gelen dosyalar"da kalır
        hidden = getattr(self, "toast_hidden", None)
        if hidden and self.files and self.files[0].get("id") == hidden:
            if self.files[0].get("path"):
                self.client.call({"op": "file-ack", "id": hidden})
                self.toast_hidden = None
            self.files = []
        if self.files and self.toast is None:
            self.toast = FileToast(self)
            self.toast.file = self.files[0]
            self.toast.show_all()
        elif self.toast is not None and not self.files:
            self.toast.destroy()
            self.toast = None
        elif self.toast is not None:
            self.toast.file = self.files[0]
        # Telefondan gelen site: tahta açıkken bir kez tarayıcıda açılır (yalnızca http ve https)
        link = self.state.get("link") if not locked else None
        if link and link.get("id") and link.get("id") != getattr(self, "link_opened", None):
            self.link_opened = link["id"]
            url = planner.safe_link(link.get("url"))
            if url and shutil.which("xdg-open"):
                subprocess.Popen(["xdg-open", url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            self.client.call({"op": "link-ack", "id": link["id"]})
        warn = self.state.get("warn") if not locked else None
        if warn and self.warn is None:
            self.warn = WarnWindow(self, below_notice=self.notice is not None and not self.notice.full)
            self.warn.show_all()
        elif not warn and self.warn is not None:
            self.warn.destroy()
            self.warn = None
        self.out_tick(locked)
        if self.toast is not None:
            self.toast.keep_above_buttons()
        # Bu ders için hazırladıklarınız: yalnızca tahta açıkken, sağ altta (dosya kutusunun yerinde)
        prep = self.state.get("prep") if not locked else None
        if prep and self.prep_toast is None:
            self.prep_toast = PrepToast(self)
            self.prep_toast.prep = prep
            self.prep_toast.resize_for(len(prep.get("items") or []))
            self.prep_toast.show_all()
        elif not prep and self.prep_toast is not None:
            self.prep_toast.destroy()
            self.prep_toast = None
        elif self.prep_toast is not None:
            self.prep_toast.prep = prep
            self.prep_toast.keep_above_buttons()
            self.prep_toast.area.queue_draw()
        # İdareden çağrı: yalnızca tahta açıkken, sağ altta
        call = self.state.get("call") if not locked else None
        if call and self.call_toast is None:
            self.call_toast = CallToast(self)
            self.call_toast.call = call
            self.call_toast.show_all()
        elif not call and self.call_toast is not None:
            self.call_toast.destroy()
            self.call_toast = None
        elif self.call_toast is not None:
            self.call_toast.call = call
            self.call_toast.keep_above_buttons()
            self.call_toast.area.queue_draw()
        # Pardus güncellemesi kuruldu: tahta açılınca bir kez, sağ altta
        os_notice = bool(self.state.get("osNotice")) and not locked
        if os_notice and self.os_toast is None:
            self.os_toast = OsToast(self)
            self.os_toast.show_all()
        elif not os_notice and self.os_toast is not None:
            self.os_toast.destroy()
            self.os_toast = None
        elif self.os_toast is not None:
            self.os_toast.keep_above_buttons()
        # Tahta açıkken sağ altta "Tahta açık" kartı
        if not locked and self.open_card is None:
            self.open_card = OpenCard(self)
            self.open_card.show_all()
        elif locked and self.open_card is not None:
            self.open_card.destroy()
            self.open_card = None
        elif self.open_card is not None:
            self.open_card.area.queue_draw()
        self.redraw()
        return True

    def noise_tick(self):
        """Gürültü uyarısı: ölçüm gerekiyorsa mikrofon açılır, değilse kapanır; eşik aşılınca kart ve uyarı sesi"""
        level = self.state.get("noise") if self.state.get("mode") == "locked" and not self.opening_until else None
        if not level:
            self.noise.stop()
            self.noise_until = 0.0
            return
        self.noise.start(level)
        if self.noise.alert:
            self.noise.alert = False
            # Anons gösterilirken ya da kod yazılırken uyarı çıkmaz
            if not self.state.get("notice") and self.keypad is None:
                now = time.monotonic()
                self.noise_until = now + planner.NOISE_CARD_SEC
                # Kendi uyarı sesini gürültü sanmasın
                self.noise.mute_until = now + 3
                play_beep()

    CLEAN_DONE = os.path.join(os.path.expanduser("~"), ".cache", "okulyayin", "temizlik")

    def clean_tick(self):
        """Hizmet temizlik istediyse (başka biri açtı ya da gün sonu) tarayıcı hesapları bir kez temizlenir"""
        cid = self.state.get("clean")
        if not cid or cid == getattr(self, "clean_running", None):
            return
        try:
            with open(self.CLEAN_DONE, "r") as f:
                if f.read().strip() == cid:
                    return
        except OSError:
            pass
        self.clean_running = cid
        threading.Thread(target=self.run_clean, args=(cid,), daemon=True).start()

    def run_clean(self, cid):
        try:
            sessions.close_browsers()
            removed = sessions.clean(os.path.expanduser("~"))
            print("[okulyayin-tahta] tarayıcı oturumları temizlendi:", len(removed), flush=True)
        except Exception as e:  # temizlik kilidi asla durdurmaz
            print("[okulyayin-tahta] temizlik yapılamadı:", e, flush=True)
        try:
            os.makedirs(os.path.dirname(self.CLEAN_DONE), exist_ok=True)
            with open(self.CLEAN_DONE, "w") as f:
                f.write(cid)
        except OSError:
            pass

    def noise_anim(self):
        if self.noise_until > time.monotonic():
            for w in self.windows:
                if w.primary and w.get_visible():
                    w.area.queue_draw()
        return True

    def grab(self):
        win = self.windows[0].get_window() if self.windows else None
        if win is None:
            return
        seat = Gdk.Display.get_default().get_default_seat()
        if not self.grabbed:
            r = seat.grab(win, Gdk.SeatCapabilities.ALL, True, None, None, None)
            self.grabbed = r == Gdk.GrabStatus.SUCCESS
        for w in self.windows:
            w.present()

    def ungrab(self):
        if self.grabbed:
            Gdk.Display.get_default().get_default_seat().ungrab()
            self.grabbed = False

    def redraw(self):
        for w in self.windows:
            if w.get_visible():
                w.refresh()
        if self.warn is not None:
            self.warn.area.queue_draw()
        if self.notice is not None:
            self.notice.area.queue_draw()
        if self.toast is not None:
            self.toast.area.queue_draw()

    def smooth(self):
        """Yalnızca karekod çubuğunun ve kayan yazının bölgesi yeniden çizilir (tam ekranı yormaz); açılış geçişinde tam ekran"""
        if self.opening_until:
            if time.monotonic() >= self.opening_until:
                self.tick()
            else:
                for w in self.windows:
                    if w.get_visible() and w.primary:
                        w.area.queue_draw()
                return True
        # Adım değişti: yeni karekod ve sayı saniyelik yoklamayı beklemeden hemen alınır (çubuk sona gelince ikisi de değişir)
        step = crypto.scan_step()
        if step != self.qr_step:
            self.qr_step = step
            self.tick()
        # Karekod çubuğu saniyede dört kez yeterli: sık tam çizim kayan yazıyı takılatır
        self.smooth_n = getattr(self, "smooth_n", 0) + 1
        if self.smooth_n % 5:
            return True
        for w in self.windows:
            for name in ("bar_rect", "pulse_rect"):
                r = getattr(w, name, None) if (name == "pulse_rect" or w.frame_key is None) else None
                if r and w.get_visible() and w.primary:
                    w.area.queue_draw_area(*r)
        return True

    def board_action(self, kind):
        """Üstteki hap ve sağ alttaki düğme: Şimdi kilitle ya da +2 dk"""
        if kind.startswith("out-"):
            self.out_action(kind)
            return
        out = self.client.call({"op": kind}) or {}
        if kind == "extend" and not out.get("ok") and self.warn is not None:
            self.warn.message = out.get("message") or "Uzatılamadı."
            self.warn.message_until = time.monotonic() + 4
        self.tick()

    # ---------- Tahtadan telefona dosya ----------

    def open_out_panel(self, auto):
        ob = (self.state or {}).get("outbox") or {}
        files = outbox.recent_files(os.path.expanduser("~"), float(ob.get("since") or time.time()))
        if auto and not files:
            return
        self.close_out_panel()
        self.out_panel = OutPanel(self, files, auto)
        self.out_panel.show_all()

    def close_out_panel(self):
        if self.out_panel is not None:
            self.out_panel.destroy()
            self.out_panel = None

    def out_action(self, kind):
        p = self.out_panel
        if kind == "out-open":
            if p is not None and not p.auto:
                self.close_out_panel()
            else:
                self.open_out_panel(False)
            return
        if p is None:
            return
        if kind == "out-close":
            self.close_out_panel()
        elif kind.startswith("out-toggle:"):
            i = int(kind.split(":", 1)[1])
            p.selected.symmetric_difference_update({i})
            p.message = None
        elif kind == "out-send":
            paths = [p.files[i]["path"] for i in sorted(p.selected) if i < len(p.files)]
            out = self.client.call({"op": "outbox-send", "paths": paths}) or {}
            if out.get("ok"):
                p.sent_at = time.time()
                p.message = None
            else:
                p.message = out.get("message") or "Gönderilemedi."
        if self.out_panel is not None:
            self.out_panel.area.queue_draw()

    def out_tick(self, locked):
        ob = (self.state or {}).get("outbox") if not locked else None
        can = bool(ob and ob.get("can"))
        if not can:
            self.close_out_panel()
            return
        # Kilitlenmeye 2 dk kala bu derste kaydedilen dosya varsa tahta kendisi sorar (bir kez; "+2 dk" uyarısından önce)
        if self.state.get("offerOut") and self.out_offered != ob.get("since") and self.out_panel is None:
            self.out_offered = ob.get("since")
            self.open_out_panel(True)
        p = self.out_panel
        if p is not None:
            st = ob.get("state") or {}
            # Gönderim bitti ve hata yoksa 3 sn sonra kapanır
            if p.sent_at and st and not st.get("busy") and not st.get("error") and time.time() - float(st.get("at") or 0) > 3:
                self.close_out_panel()
            else:
                p.area.queue_draw()

    def prep_action(self, prep, kind):
        """"Sonra": dosyalar "Gelen dosyalar"a; "Hepsini aç": dosyalar ve bağlantılar açılır"""
        for it in (prep or {}).get("items") or []:
            if it.get("kind") == "link":
                url = planner.safe_link(it.get("url"))
                if kind == "open" and url and shutil.which("xdg-open"):
                    subprocess.Popen(["xdg-open", url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            elif it.get("path"):
                self.file_action(it, kind, refresh=False)
        self.client.call({"op": "prep-done"})
        if self.prep_toast is not None:
            self.prep_toast.destroy()
            self.prep_toast = None
        self.tick()

    def os_notice_close(self):
        self.client.call({"op": "os-notice-ack"})
        if self.os_toast is not None:
            self.os_toast.destroy()
            self.os_toast = None

    def os_reboot_now(self):
        r = self.client.call({"op": "os-reboot-now"}) or {}
        if r.get("error"):
            self.os_notice_close()

    def call_seen(self, call):
        if call and call.get("id"):
            self.client.call({"op": "call-ack", "id": call["id"]})
        if self.call_toast is not None:
            self.call_toast.destroy()
            self.call_toast = None

    def to_incoming(self, f):
        """Dosyayı bir kez "Gelen dosyalar"a kopyalar; kopyanın yolu (kopyalanamazsa None, neden günlüğe yazılır)"""
        copied = self.__dict__.setdefault("incoming_copies", {})
        dest = copied.get(f["id"])
        if dest and os.path.exists(dest):
            return dest
        try:
            d = incoming_dir()
            # Ders hazırlığından gelen dosya dersin adıyla açılan klasöre (ör. "Gelen dosyalar/Matematik")
            folder = planner.safe_folder(f.get("folder"))
            if folder:
                d = os.path.join(d, folder)
            os.makedirs(d, exist_ok=True)
            base, dot, ext = f["name"].rpartition(".")
            dest = os.path.join(d, f["name"])
            n = 2
            # Aynı dosya zaten kopyalanmışsa (ör. kilit ekranı yeniden başladı) ikinci kopya açılmaz
            while os.path.exists(dest) and not filecmp.cmp(dest, f["path"], shallow=False):
                dest = os.path.join(d, "{} ({}).{}".format(base, n, ext) if dot else "{} ({})".format(f["name"], n))
                n += 1
            if not os.path.exists(dest):
                shutil.copyfile(f["path"], dest)
        except OSError as e:
            print("dosya Gelen dosyalar'a kopyalanamadı:", f.get("name"), e, file=sys.stderr)
            return None
        copied[f["id"]] = dest
        return dest

    def file_action(self, f, kind, refresh=True):
        """Dosyayı "Gelen dosyalar"a kopyalar; "Aç"ta tahtanın programıyla açar"""
        if f and not f.get("path") and kind == "later":
            # İnmekte olan dosyanın kutusu kapatılır; inince "Gelen dosyalar"a düşer
            self.toast_hidden = f.get("id")
            if self.toast is not None:
                self.toast.destroy()
                self.toast = None
            return
        if not f or not f.get("path"):
            return
        dest = self.to_incoming(f) or f.get("path")
        if kind == "open" and dest and shutil.which("xdg-open"):
            subprocess.Popen(["xdg-open", dest], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        self.client.call({"op": "file-ack", "id": f["id"]})
        if refresh:
            self.tick()


def single_instance():
    """Kilit ekranı tek kopya çalışır: oturum açılışı (autostart) ve hizmet aynı anda başlatırsa ikincisi kapanır
    (yoksa "Tahta açık" kutusu ve pencereler iki kez görünür)"""
    import fcntl

    uid = os.getuid()
    run = os.environ.get("XDG_RUNTIME_DIR") or "/run/user/{}".format(uid)
    folder = run if os.path.isdir(run) and os.access(run, os.W_OK) else tempfile.gettempdir()
    path = os.path.join(folder, "okulyayin-tahta-kilit-{}.lock".format(uid))
    try:
        f = open(path, "a")
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return None
    return f


def main():
    lock = single_instance()
    if lock is None:
        print("kilit ekranı zaten çalışıyor", file=sys.stderr)
        return 0
    App()
    Gtk.main()


if __name__ == "__main__":
    sys.exit(main())
