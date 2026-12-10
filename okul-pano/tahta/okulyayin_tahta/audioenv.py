"""Kilit ekranının ses sunucusuna (PulseAudio / PipeWire) ulaşması"""

import os


def session_audio_env(env=None, uid=None):
    """Ses sunucusunun (PulseAudio / PipeWire) adresi: kilit ekranını kilit hizmeti açtıysa (kurulumdan hemen sonra ya da
    kapatıldıktan sonra) oturumun XDG_RUNTIME_DIR ve DBUS değişkenleri gelmez; ses programları sunucuyu bulamaz ve
    hiçbir şey çalmaz. Eksikse kullanıcının /run/user/<uid> klasöründen tamamlanır."""
    env = os.environ if env is None else env
    uid = os.getuid() if uid is None else uid
    run = "/run/user/{}".format(uid)
    if not env.get("XDG_RUNTIME_DIR") and os.path.isdir(run):
        env["XDG_RUNTIME_DIR"] = run
    bus = os.path.join(env.get("XDG_RUNTIME_DIR") or run, "bus")
    if not env.get("DBUS_SESSION_BUS_ADDRESS") and os.path.exists(bus):
        env["DBUS_SESSION_BUS_ADDRESS"] = "unix:path=" + bus
    return env

