"""Tarayıcı oturumlarının temizliği (kilit ekranı programı, oturum kullanıcısıyla çalışır).

Tahtayı önceki kişiden başka biri açınca ve gün sonunda tarayıcılar kapatılır; hesaplar (çerezler, kayıtlı şifreler,
oturum anahtarları), açık sekmeler, site verileri ve geçmiş silinir. Yer imleri ve tarayıcı ayarları kalır.
"""

import glob
import os
import shutil
import sqlite3
import subprocess
import time

BROWSER_PROCS = ["firefox", "firefox-esr", "firefox-bin", "chromium", "chromium-browse", "chrome", "brave", "yandex_browser", "opera", "vivaldi-bin"]

FIREFOX_ROOTS = [".mozilla/firefox", "snap/firefox/common/.mozilla/firefox"]
FIREFOX_FILES = [
    "cookies.sqlite", "cookies.sqlite-wal", "cookies.sqlite-shm",
    "logins.json", "logins-backup.json", "key4.db", "signedInUser.json",
    "sessionstore.jsonlz4", "formhistory.sqlite", "webappsstore.sqlite",
]
FIREFOX_DIRS = ["sessionstore-backups", "storage/default", "storage/temporary"]

CHROMIUM_ROOTS = [".config/chromium", ".config/google-chrome", ".config/BraveSoftware/Brave-Browser", ".config/yandex-browser", ".config/opera", ".config/vivaldi"]
CHROMIUM_FILES = [
    "Cookies", "Cookies-journal", "Network/Cookies", "Network/Cookies-journal",
    "Login Data", "Login Data-journal", "Login Data For Account", "Login Data For Account-journal",
    "Web Data", "Web Data-journal", "Account Web Data", "Account Web Data-journal",
    "History", "History-journal", "Visited Links", "Top Sites", "Top Sites-journal",
    "Current Session", "Current Tabs", "Last Session", "Last Tabs",
]
CHROMIUM_DIRS = ["Sessions", "Local Storage", "Session Storage", "IndexedDB", "Service Worker", "Sync Data", "databases"]


def close_browsers(wait=4.0):
    """Açık tarayıcıları kapatır (önce kibarca, sonra zorla). Yalnızca bu kullanıcının süreçleri."""
    if not shutil.which("pkill"):
        return
    for name in BROWSER_PROCS:
        subprocess.run(["pkill", "-TERM", "-x", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    end = time.monotonic() + wait
    while time.monotonic() < end:
        alive = [n for n in BROWSER_PROCS if subprocess.run(["pgrep", "-x", n], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0]
        if not alive:
            return
        time.sleep(0.2)
    for name in BROWSER_PROCS:
        subprocess.run(["pkill", "-KILL", "-x", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _remove(path, removed):
    try:
        if os.path.isdir(path) and not os.path.islink(path):
            shutil.rmtree(path)
        elif os.path.lexists(path):
            os.remove(path)
        else:
            return
        removed.append(path)
    except OSError:
        pass


def _firefox_history(places):
    """Geçmiş silinir, yer imleri kalır"""
    try:
        con = sqlite3.connect(places, timeout=5)
        try:
            con.execute("DELETE FROM moz_historyvisits")
            con.execute("DELETE FROM moz_inputhistory")
            con.execute("DELETE FROM moz_places WHERE id NOT IN (SELECT fk FROM moz_bookmarks WHERE fk IS NOT NULL)")
            con.commit()
        finally:
            con.close()
        return True
    except sqlite3.Error:
        return False


def clean(home):
    """Tarayıcı hesaplarını ve geçmişini siler; silinenlerin listesini döndürür"""
    removed = []
    for root in FIREFOX_ROOTS:
        for prof in glob.glob(os.path.join(home, root, "*")):
            if not os.path.isdir(prof):
                continue
            for name in FIREFOX_FILES:
                _remove(os.path.join(prof, name), removed)
            for name in FIREFOX_DIRS:
                _remove(os.path.join(prof, name), removed)
            places = os.path.join(prof, "places.sqlite")
            if os.path.exists(places) and _firefox_history(places):
                removed.append(places + " (geçmiş)")
    for root in CHROMIUM_ROOTS:
        base = os.path.join(home, root)
        profiles = [os.path.join(base, p) for p in ("Default", "Guest Profile")] + glob.glob(os.path.join(base, "Profile *"))
        for prof in profiles:
            if not os.path.isdir(prof):
                continue
            for name in CHROMIUM_FILES:
                _remove(os.path.join(prof, name), removed)
            for name in CHROMIUM_DIRS:
                _remove(os.path.join(prof, name), removed)
    return removed
