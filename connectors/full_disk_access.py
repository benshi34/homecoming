"""Full Disk Access: whether it's on, and what isn't touched without it.

Without it macOS asks the person about each other app's folder ("Homecoming" would like to access data from other apps),
again for every one, and whatever opened it waits until that's answered. Homecoming needs Full Disk Access anyway, so
until it's on those folders count as refused: opening or looking at one raises PermissionError here, as macOS does after
Don't Allow, and no question comes up. guard() is called before anything is read (common.py, the app's bridge.py).

Before the Setup Assistant has said why it's needed (UMP_DEFER_FOLDERS=1, from the app), nothing of this Mac's is looked
at but the files that tell whether it's on.
"""
import errno
import os
import sqlite3
import stat
import sys
from pathlib import Path
from urllib.parse import unquote

HOME = Path.home()
LIB = HOME / "Library"
# Files only Full Disk Access opens, and macOS refuses without a question. The first one that's there decides; the last
# is on every Mac.
PROBES = [LIB / "Messages/chat.db", LIB / "Safari/History.db", LIB / "Mail", LIB / "Application Support/CallHistoryDB/CallHistory.storedata",
          LIB / "Application Support/MobileSync/Backup", LIB / "Application Support/com.apple.TCC/TCC.db"]
# Other apps' own data, and your contacts: asked about one by one. (A Photos library too, wherever it is: held().)
OTHER_APPS = [LIB / "Containers", LIB / "Group Containers", LIB / "Daemon Containers", LIB / "Application Support/AddressBook"]
# Before anything has said why: all of these.
EARLY = [LIB, *(HOME / d for d in ("Documents", "Desktop", "Downloads", "Pictures", "Movies", "Music", "Dropbox"))]


def access(path):
    """'ok' if readable, 'blocked' if macOS refuses (no Full Disk Access), 'absent' if it isn't there."""
    try:
        st = os.stat(path)
        if stat.S_ISDIR(st.st_mode):
            os.listdir(path)
        else:
            with open(path, "rb") as f:
                f.read(1)
        return "ok"
    except FileNotFoundError:
        return "absent"
    except (PermissionError, OSError) as e:
        return "blocked" if isinstance(e, PermissionError) or getattr(e, "errno", None) in (1, 13) else "absent"


def full_disk_access():
    """(True, False, or None when nothing here tells; the file that decided it)"""
    for p in PROBES:
        a = access(p)
        if a != "absent":
            return a == "ok", str(p)
    return None, None


def early(fda):
    return os.environ.get("UMP_DEFER_FOLDERS") == "1" and fda is not True


# Homecoming's own: the library (wherever it was put), the app's settings, and the code itself.
def _ours():
    repo = Path(__file__).resolve().parents[1]
    ours = [os.environ.get("CORPUS_DIR") or repo / "corpus", repo, os.environ.get("UMP_REPO"), os.environ.get("UMP_USER_DATA"),
            os.environ.get("UMP_EXPLORE_CACHE"), sys.prefix, sys.base_prefix,
            LIB / "Application Support/q1_user_model", LIB / "Application Support/Homecoming"]
    return [str(p) for p in ours if p]


def _in(path, folders):
    return any(path == f or path.startswith(f + "/") for f in folders)


def held(path, folders, ours):
    """Whether macOS would ask about this path (so it isn't touched)."""
    if isinstance(path, int) or path is None:  # already open
        return False
    try:
        path = os.path.abspath(os.fsdecode(path))
    except (TypeError, ValueError):
        return False
    if _in(path, ours) or _in(path, [str(p) for p in PROBES]):
        return False
    return _in(path, folders) or ".photoslibrary/" in path + "/"


_guarded = False


def guard():
    """Without Full Disk Access, what macOS would ask about is refused from here on, in this process."""
    global _guarded
    if _guarded or sys.platform != "darwin":
        return
    fda = full_disk_access()[0]
    if not (fda is False or early(fda)):
        return
    _guarded = True
    folders, ours = [str(p) for p in (EARLY if early(fda) else OTHER_APPS)], _ours()

    def refuse(path):
        if held(path, folders, ours):
            raise PermissionError(errno.EPERM, os.strerror(errno.EPERM), os.fsdecode(path))

    def hook(event, args):
        if event in ("open", "os.listdir", "os.scandir"):
            refuse(args[0] if args[0] is not None else ".")
        elif event == "sqlite3.connect":
            db = os.fsdecode(args[0])
            if held(unquote(db[5:].split("?")[0]) if db.startswith("file:") else db, folders, ours):
                raise sqlite3.OperationalError("authorization denied")
    sys.addaudithook(hook)

    # Looking at one (is it there?) can ask as well, and has no hook of its own.
    for name in ("stat", "lstat", "access"):
        real = getattr(os, name)

        def look(path, *a, _real=real, _ask=name == "access", **k):
            if k.get("dir_fd") is None and held(path, folders, ours):
                if _ask:
                    return False
                refuse(path)
            return _real(path, *a, **k)
        for can in (os.supports_dir_fd, os.supports_fd, os.supports_follow_symlinks, os.supports_effective_ids):
            if real in can:
                can.add(look)
        setattr(os, name, look)
