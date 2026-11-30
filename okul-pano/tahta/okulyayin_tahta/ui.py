"""Kilit ekranı (kullanıcı oturumu, XDG autostart): tasarım A "Okul vitrini".

Tam ekran, her şeyin üstünde; kilitliyken klavye, fare ve dokunma bu pencereye yakalanır (kısayollar, Alt+F4, menü
çalışmaz). Açıkken pencere gizlenir; kilitlenmeye 2 dakika kala altta uyarı bandı çıkar. Bütün bilgi hizmetten (yerel
soket) gelir; bu süreç hiçbir gizli bilgi tutmaz.
"""

import json
import math
import os
import socket
import sys

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
gi.require_version("Pango", "1.0")
gi.require_version("PangoCairo", "1.0")
from gi.repository import Gdk, GLib, Gtk, Pango, PangoCairo  # noqa: E402

from . import qrcodegen  # noqa: E402

SOCKET_PATH = os.environ.get("OYT_SOCKET", "/run/okulyayin-tahta/ui.sock")
FONT = "Plus Jakarta Sans, Noto Sans, DejaVu Sans"

INK = (1, 1, 1)
GOLD = (0.96, 0.72, 0.24)
GREEN = (0.37, 0.83, 0.60)
ORANGE = (0.98, 0.55, 0.22)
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


def text(cr, s, x, y, size, color=INK, weight=Pango.Weight.BOLD, alpha=1.0, align="left", max_w=None):
    layout = PangoCairo.create_layout(cr)
    desc = Pango.FontDescription.from_string("{} {}".format(FONT, max(1, int(size))))
    desc.set_weight(weight)
    layout.set_font_description(desc)
    layout.set_text(s, -1)
    if max_w:
        layout.set_width(int(max_w * Pango.SCALE))
        layout.set_ellipsize(Pango.EllipsizeMode.END)
    w, h = layout.get_pixel_size()
    if align == "right":
        x -= w
    elif align == "center":
        x -= w / 2
    cr.set_source_rgba(color[0], color[1], color[2], alpha)
    cr.move_to(x, y)
    PangoCairo.show_layout(cr, layout)
    return w, h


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


class LockWindow(Gtk.Window):
    def __init__(self, app, monitor, primary):
        super().__init__(type=Gtk.WindowType.TOPLEVEL)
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

    # ---------- çizim ----------

    def on_draw(self, widget, cr):
        w, h = widget.get_allocated_width(), widget.get_allocated_height()
        s = min(w / 1920.0, h / 1080.0)
        self.hits = []
        st = self.app.state or {}
        g = cairo_gradient(cr, w, h)
        cr.set_source(g)
        cr.paint()
        mode = st.get("mode")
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

    def draw_pairing(self, cr, w, h, s, st):
        cx = w / 2
        text(cr, "Okul Yayın · Akıllı Tahta", cx, h * 0.22, 40 * s, alpha=0.75, align="center")
        code = st.get("code") or "······"
        text(cr, "Panelde Akıllı tahtalar › Tahta ekle sayfasına bu kodu girin", cx, h * 0.32, 30 * s, align="center", weight=Pango.Weight.NORMAL)
        bw, bh = 150 * s, 190 * s
        x0 = cx - (len(code) * (bw + 22 * s) - 22 * s) / 2
        for i, ch in enumerate(code):
            glass(cr, x0 + i * (bw + 22 * s), h * 0.42, bw, bh, 22 * s)
            text(cr, ch, x0 + i * (bw + 22 * s) + bw / 2, h * 0.42 + 30 * s, 110 * s, align="center")
        msg = "Sunucuya bağlanılıyor…" if not st.get("code") else "Kod 15 dakika geçerlidir; süresi dolunca yenisi çıkar."
        text(cr, msg, cx, h * 0.68, 26 * s, alpha=0.7, align="center", weight=Pango.Weight.NORMAL)
        text(cr, "sürüm {}".format(st.get("version", "")), w - 30 * s, h - 50 * s, 18 * s, alpha=0.4, align="right", weight=Pango.Weight.NORMAL)

    def draw_exam(self, cr, w, h, s, e):
        """Sınav sayacı (tasarım B): solda halka ve kalan süre, sağda sınav bilgisi. Dokunma kapalı."""
        pad = 64 * s
        state = e.get("state")
        tone = RED if state == "expired" else ORANGE if state == "soon" else GOLD
        # Üst: okul ve saat
        rrect(cr, pad, pad, 64 * s, 64 * s, 16 * s)
        cr.set_source_rgb(*TEAL)
        cr.fill()
        text(cr, "OY", pad + 32 * s, pad + 14 * s, 24 * s, align="center")
        text(cr, tr_upper(e.get("school", "")), pad + 88 * s, pad + 2 * s, 34 * s, max_w=1100 * s)
        text(cr, e.get("place", ""), pad + 88 * s, pad + 44 * s, 22 * s, alpha=0.6, weight=Pango.Weight.NORMAL)
        text(cr, e.get("clock", ""), w - pad, pad - 12 * s, 96 * s, align="right")
        # Halka
        rx, ry, rr = pad + 330 * s, 600 * s, 300 * s
        cr.new_path()
        cr.set_line_width(40 * s)
        cr.set_source_rgba(1, 1, 1, 0.12)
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
        # Alt bant: süre dolunca yalnızca teslim uyarısı; sürerken öğretmenin notu (yoksa olağan bilgi)
        if state == "expired":
            text(cr, "Sınav bitti. Kâğıdınızı teslim ediniz.", pad, h - 72 * s, 30 * s, max_w=w - 2 * pad)
        elif e.get("note"):
            text(cr, e["note"], pad, h - 72 * s, 30 * s, max_w=w - 2 * pad)
        else:
            text(cr, "Sınav sürüyor: tahtaya dokunulamaz.", pad, h - 70 * s, 26 * s, alpha=0.85, weight=Pango.Weight.NORMAL, max_w=w - 2 * pad)

    def draw_locked(self, cr, w, h, s, st):
        v = st.get("view") or {}
        pad = 64 * s
        # Üst: okul, derslik, saat
        rrect(cr, pad, pad, 64 * s, 64 * s, 16 * s)
        cr.set_source_rgb(*TEAL)
        cr.fill()
        text(cr, "OY", pad + 32 * s, pad + 14 * s, 24 * s, align="center")
        text(cr, tr_upper(v.get("school", "")), pad + 88 * s, pad + 2 * s, 34 * s, max_w=1100 * s)
        text(cr, v.get("place", ""), pad + 88 * s, pad + 44 * s, 22 * s, alpha=0.6, weight=Pango.Weight.NORMAL)
        text(cr, v.get("clock", ""), w - pad, pad - 12 * s, 96 * s, align="right")
        # Sol: halka, durum, sıradaki ders
        top = 300 * s
        ring = v.get("ring")
        rx, ry, rr = pad + 150 * s, top + 150 * s, 140 * s
        cr.new_path()
        cr.set_line_width(22 * s)
        cr.set_source_rgba(1, 1, 1, 0.12)
        cr.arc(rx, ry, rr, 0, 2 * math.pi)
        cr.stroke()
        if ring:
            cr.new_path()
            cr.set_source_rgb(*GOLD)
            cr.arc(rx, ry, rr, -math.pi / 2, -math.pi / 2 + 2 * math.pi * max(0.02, min(1.0, ring[1])))
            cr.stroke()
            text(cr, v.get("ring_label", ""), rx, ry - 62 * s, 22 * s, alpha=0.7, align="center")
            text(cr, ring[0], rx, ry - 28 * s, 64 * s, align="center")
        else:
            text(cr, "KİLİTLİ", rx, ry - 22 * s, 34 * s, alpha=0.8, align="center")
        lx = rx + rr + 60 * s
        rrect(cr, lx, top + 40 * s, 300 * s, 56 * s, 28 * s)
        cr.set_source_rgba(GOLD[0], GOLD[1], GOLD[2], 0.18)
        cr.fill()
        text(cr, "Tahta kilitli", lx + 26 * s, top + 50 * s, 26 * s, color=GOLD)
        col_w = w - pad - 520 * s - 60 * s - lx
        text(cr, v.get("headline", ""), lx, top + 124 * s, 42 * s, max_w=col_w)
        text(cr, v.get("subline", ""), lx, top + 190 * s, 32 * s, alpha=0.75, weight=Pango.Weight.NORMAL, max_w=col_w)
        # Nöbetçi kartı
        duty = v.get("duty")
        if duty:
            glass(cr, pad, top + 360 * s, 900 * s, 140 * s, 24 * s)
            text(cr, tr_upper("Nöbetçi · {}".format(duty[0])), pad + 32 * s, top + 385 * s, 22 * s, alpha=0.6)
            text(cr, duty[1], pad + 32 * s, top + 420 * s, 38 * s)
        # Sağ: karekod kartı (karekod, yenilenme çubuğu, "İnternet yoksa kod girin")
        cw = 520 * s
        cxk, cyk = w - pad - cw, 220 * s
        ch = h - 96 * s - 40 * s - cyk
        glass(cr, cxk, cyk, cw, ch, 32 * s)
        qsize = min(420 * s, ch - 260 * s)
        qx, qy = cxk + (cw - qsize) / 2, cyk + 40 * s
        rrect(cr, qx - 20 * s, qy - 20 * s, qsize + 40 * s, qsize + 40 * s, 24 * s)
        cr.set_source_rgb(1, 1, 1)
        cr.fill()
        if st.get("qr"):
            draw_qr(cr, st["qr"], qx, qy, qsize)
        text(cr, "Okul Yayın ile okutun", cxk + cw / 2, qy + qsize + 36 * s, 26 * s, align="center", max_w=cw - 40 * s)
        left = float(st.get("qrLeft") or 0)
        bx, by, bw = cxk + 50 * s, qy + qsize + 82 * s, cw - 100 * s
        rrect(cr, bx, by, bw, 8 * s, 4 * s)
        cr.set_source_rgba(1, 1, 1, 0.15)
        cr.fill()
        rrect(cr, bx, by, max(8 * s, bw * min(1.0, left / 30.0)), 8 * s, 4 * s)
        cr.set_source_rgb(*GREEN)
        cr.fill()
        kx, kw, kh = cxk + 50 * s, cw - 100 * s, 72 * s
        ky = cyk + ch - kh - 32 * s
        rrect(cr, kx, ky, kw, kh, 36 * s)
        cr.set_source_rgba(1, 1, 1, 0.12)
        cr.fill()
        text(cr, "İnternet yoksa: kod gir", kx + kw / 2, ky + 22 * s, 20 * s, align="center", max_w=kw - 20 * s)
        self.hits.append(((kx, ky, kw, kh), ("keypad", None)))
        if not st.get("online"):
            text(cr, "● Çevrimdışı · kodla açılabilir", pad, top + 540 * s, 24 * s, color=GOLD)
        # Alt bant
        cr.rectangle(0, h - 96 * s, w, 96 * s)
        cr.set_source_rgba(0, 0, 0, 0.35)
        cr.fill()
        text(cr, v.get("band") or "Teneffüste tahta kilitli kalır.", pad, h - 70 * s, 26 * s, alpha=0.85, weight=Pango.Weight.NORMAL, max_w=w - 2 * pad)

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
        text(cr, "Uygulamadaki 6 haneli kod", px + pw / 2, py + 36 * s, 32 * s, align="center")
        code = self.app.keypad
        for i in range(6):
            bx = px + 50 * s + i * 88 * s
            rrect(cr, bx, py + 100 * s, 72 * s, 92 * s, 14 * s)
            cr.set_source_rgba(1, 1, 1, 0.12)
            cr.fill()
            if i < len(code):
                text(cr, code[i], bx + 36 * s, py + 112 * s, 52 * s, align="center")
        if self.app.message:
            text(cr, self.app.message, px + pw / 2, py + 210 * s, 22 * s, color=GOLD, align="center", max_w=pw - 40 * s)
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

    def on_touch(self, widget, ev):
        if ev.type == Gdk.EventType.TOUCH_BEGIN:
            self.hit(ev.x, ev.y)
        return True

    def hit(self, x, y):
        for (hx, hy, hw, hh), action in reversed(self.hits):
            if hx <= x <= hx + hw and hy <= y <= hy + hh:
                self.app.action(*action)
                return


def cairo_gradient(cr, w, h):
    import cairo

    g = cairo.RadialGradient(w * 0.1, 0, 0, w * 0.1, 0, max(w, h) * 1.2)
    g.add_color_stop_rgb(0, 0.075, 0.25, 0.42)
    g.add_color_stop_rgb(0.45, 0.043, 0.10, 0.18)
    g.add_color_stop_rgb(1, 0.03, 0.067, 0.114)
    return g


_qr_cache = {}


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


class WarnWindow(Gtk.Window):
    """Açık tahtada kilitlenmeye 2 dakika kala altta bant (yakalama yok, dersi bölmez)"""

    def __init__(self, app):
        super().__init__(type=Gtk.WindowType.POPUP)
        self.app = app
        self.set_keep_above(True)
        self.area = Gtk.DrawingArea()
        self.area.connect("draw", self.on_draw)
        self.add(self.area)
        mon = Gdk.Display.get_default().get_primary_monitor() or Gdk.Display.get_default().get_monitor(0)
        geo = mon.get_geometry()
        bw, bh = int(geo.width * 0.6), int(geo.height * 0.09)
        self.set_default_size(bw, bh)
        self.move(geo.x + (geo.width - bw) // 2, geo.y + geo.height - bh - int(geo.height * 0.04))

    def on_draw(self, widget, cr):
        w, h = widget.get_allocated_width(), widget.get_allocated_height()
        s = h / 100.0
        cr.rectangle(0, 0, w, h)
        cr.set_source_rgb(0.09, 0.09, 0.1)
        cr.fill()
        cr.rectangle(0, 0, 10 * s, h)
        cr.set_source_rgb(*GOLD)
        cr.fill()
        left = (self.app.state or {}).get("warn") or 0
        text(cr, "{} sonra zil çalacak ve tahta kilitlenecek.".format(_mmss(left)), 40 * s, 18 * s, 30 * s, max_w=w - 80 * s)
        text(cr, "Açık dosyalar kapanmaz. Öğretmen telefondan 5 dakika uzatabilir.", 40 * s, 58 * s, 20 * s, alpha=0.7, weight=Pango.Weight.NORMAL, max_w=w - 80 * s)


def _mmss(sec):
    sec = max(0, int(sec))
    return "{}:{:02d}".format(sec // 60, sec % 60)


class App:
    def __init__(self):
        self.client = Client()
        self.state = None
        self.keypad = None
        self.message = ""
        self.windows = []
        self.warn = None
        self.grabbed = False
        display = Gdk.Display.get_default()
        primary = display.get_primary_monitor() or display.get_monitor(0)
        for i in range(display.get_n_monitors()):
            m = display.get_monitor(i)
            self.windows.append(LockWindow(self, m, m == primary))
        self.tick()
        GLib.timeout_add(1000, self.tick)

    def action(self, kind, arg):
        if kind == "keypad":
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
        st = self.client.call({"op": "state"})
        # Hizmete ulaşılamıyorsa güvenli taraf: kilitli kal
        self.state = st if st else {"mode": "locked", "view": None, "online": False}
        locked = self.state.get("mode") != "unlocked"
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
        warn = self.state.get("warn") if not locked else None
        if warn and self.warn is None:
            self.warn = WarnWindow(self)
            self.warn.show_all()
        elif not warn and self.warn is not None:
            self.warn.destroy()
            self.warn = None
        self.redraw()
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
                w.area.queue_draw()
        if self.warn is not None:
            self.warn.area.queue_draw()


def main():
    App()
    Gtk.main()


if __name__ == "__main__":
    sys.exit(main())
