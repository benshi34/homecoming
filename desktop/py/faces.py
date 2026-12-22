"""A picture of each person, the most there is of them: the photo on their contact card (this Mac's Contacts, the
iPhone's, else the one they shared with you in Messages), found by a number or email you talk to them at; else their
face, cut from the photo Photos shows them best in (Photos' People names them); else none, and the window draws their
initials. Explore's people and Query a Past You's list both get theirs here, so a person looks the same everywhere.

Also the square cut every picture of a face is made with (yourself.py's pictures of you, too). Read-only: pictures are
made on this Mac with sips and kept in a cache folder, by what each one is."""

import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(os.environ.get("UMP_REPO") or Path(__file__).resolve().parents[2])
SIPS = "/usr/bin/sips"

# A face this wide, as a share of the photo's longer side, is a photo of them rather than one they're in; wider still,
# a portrait. And turned no further than this from upright (degrees): a selfie taken lying down is the right way up.
# A portrait also shows the face clearly, by Photos' own score of it (0 to 1; blurred or blown out scores low).
CLOSE, PORTRAIT = 0.1, 0.15
UPRIGHT = 45
CLEAR = 0.4
FRAME = 2.4  # the square cut round a face, in face widths: the face, hair and shoulders
# Near an edge the square is narrower, so the face stays in its middle, but never narrower than this (in face widths):
# a face too close to an edge for that isn't a portrait (ranked after ones that are).
TIGHTEST = 1.3
CROP = 2  # how pictures are cut: a new number makes the pictures kept from before be made again
FACE = 96  # a person's picture's side in pixels, unless asked for another


def fits(face):
    """Whether a square TIGHTEST face widths across could fit round a face with it in the middle. Its place is a share
    of each side and its width a share of the longer one, and which side is longer isn't known here: so only a face
    that couldn't, whichever side is the longer, counts as too near an edge (the cut itself measures the picture)."""
    return 2 * min(face["x"], 1 - face["x"], face["y"], 1 - face["y"]) >= TIGHTEST * face["size"]


def shown(face):
    """How well a photo shows a face: 0 a portrait (large, clear, upright, away from the edges), 1 close, 2 small,
    turned over, or not known."""
    if not face or abs(face.get("roll") or 0) > UPRIGHT or face["size"] < CLOSE:
        return 2
    clear = not isinstance(face.get("quality"), (int, float)) or face["quality"] >= CLEAR
    return 0 if face["size"] >= PORTRAIT and clear and fits(face) else 1


def square(path, face, out, size):
    """The photo at `path` as a square JPEG at `out`, `size` pixels at most: cut round the face (its centre and width, as shares of the
    picture) when there is one, with the face in its middle (narrower near an edge, down to TIGHTEST face widths), else
    the middle of the photo, a little above centre where a head usually is. False when the picture can't be read."""
    said = subprocess.run([SIPS, "-g", "pixelWidth", "-g", "pixelHeight", "-g", "orientation", str(path)], capture_output=True, text=True, timeout=30).stdout
    dims = dict(re.findall(r"(pixelWidth|pixelHeight|orientation): (\S+)", said))
    try:
        w, h = int(dims["pixelWidth"]), int(dims["pixelHeight"])
    except (KeyError, ValueError):
        return False
    small = min(w, h)
    # Photos' own previews are stored as they're displayed. A file that's turned when shown (an original) isn't cut
    # round a face: its place is measured on the picture as displayed, not as stored.
    if face and dims.get("orientation") in (None, "<nil>", "1"):
        fx, fy, width = face["x"] * w, face["y"] * h, face["size"] * max(w, h)
        room = 2 * min(fx, fy, w - fx, h - fy)  # the widest square with the face in its middle
        side = int(min(small, max(min(FRAME * width, max(room, TIGHTEST * width)), small * 0.15)))
        x, y = fx - side / 2, fy - side / 2
    else:
        side, x, y = small, (w - small) / 2, (h - small) * 0.3
    x, y = int(min(max(x, 0), w - side)), int(min(max(y, 0), h - side))
    # Told to start at 0 0, sips cuts from the middle instead: a face in the top left corner was cut out. One pixel in,
    # along a side with room, is the corner as near as makes no difference.
    if (x, y) == (0, 0) and side < max(w, h):
        x, y = (0, 1) if side < h else (1, 0)
    # Cut, then sized, as two steps: asked for both at once, sips sizes the cut piece by the whole picture's scale.
    cut = subprocess.run([SIPS, "-s", "format", "jpeg", "-s", "formatOptions", "90", "-c", str(side), str(side), "--cropOffset", str(y), str(x),
                          str(path), "--out", str(out)], capture_output=True, timeout=60)
    if cut.returncode or not Path(out).exists():
        return False
    if side <= size:  # a smaller cut is kept as it is: never blown up past what the photo has
        return True
    return subprocess.run([SIPS, "-s", "formatOptions", "80", "-Z", str(size), str(out)], capture_output=True, timeout=60).returncode == 0


def handle_of(source, thread):
    """The number or email a one-to-one conversation is with, when its id says it: a Messages chat's id ends with it
    (iMessage;-;+14155550123), a WhatsApp chat's is the number at WhatsApp's server, and a call's is the number or
    address itself. None for the rest."""
    thread = str(thread or "")
    if source == "imessage" and ";-;" in thread:
        return thread.split(";-;", 1)[1]
    if source == "phone_whatsapp":
        user, _, server = thread.partition("@")
        return f"+{user}" if server in ("s.whatsapp.net", "c.us") and user.isdigit() else None
    if source == "calls" and (re.fullmatch(r"\+?[\d ().-]{7,}", thread) or re.fullmatch(r"[^@\s]+@[^@\s]+\.\w+", thread)):
        return thread
    return None


def _contacts():
    if str(REPO / "connectors") not in sys.path:
        sys.path.append(str(REPO / "connectors"))
    import contacts  # connectors/contacts.py
    return contacts


class Cards:
    """The photos on your contact cards (contacts.pictures), by number or email; a number saved without its country
    code matches by its last digits, when only one does."""

    def __init__(self):
        self.contacts = _contacts()
        self.found = self.contacts.pictures()
        self.tails = {}
        for k in self.found:
            if t := self.contacts.tail(k):
                self.tails.setdefault(t, []).append(k)

    def picture(self, handles):
        for h in handles or ():
            n = self.contacts.norm_handle(str(h or ""))
            if not n:
                continue
            if n in self.found:
                return self.found[n]
            if (t := self.contacts.tail(n)) and len(self.tails.get(t, ())) == 1:
                return self.found[self.tails[t][0]]
        return None


def named_faces(con, norm=str.casefold):
    """{norm(name): [rowid, face]}: for each person named in your photos (Photos' People), the photo that shows them
    best: a portrait before a close one, alone before with others, then the newest. A face too small or turned over to
    make a clear picture of (shown 2) isn't one: their initials say more. A still photo taken with a camera: not a
    video's frame, not a screenshot. face: where theirs is (x, y, size, as photos.py keeps it); a library read before
    faces were kept has none, and gives none here."""
    best = {}
    rows = con.execute("select rowid, meta from records where source = 'photos' and kind = 'photo' and meta like '%\"faces\"%' "
                       "and ts glob '[12][0-9][0-9][0-9]-*' order by ts desc")
    for rowid, meta in rows:
        try:
            m = json.loads(meta) if meta else {}
        except ValueError:
            continue
        if not isinstance(m, dict) or m.get("screenshot") or m.get("type") == "video":
            continue
        alone = m.get("face_count") == 1
        for f in m.get("faces") or []:
            if not isinstance(f, dict) or not str(f.get("name") or "").strip() or not all(isinstance(f.get(k), (int, float)) for k in ("x", "y", "size")):
                continue
            k = norm(f["name"])
            rank = (shown(f), not alone)
            if rank[0] == 2:
                continue
            if k and (k not in best or rank < best[k][0]):  # newest first, as read: only a better one replaces it
                best[k] = (rank, rowid, {k2: f[k2] for k2 in ("x", "y", "size")})
    return {k: [rowid, face] for k, (_, rowid, face) in best.items()}


def _url(f):
    return "data:image/jpeg;base64," + base64.b64encode(Path(f).read_bytes()).decode()


def _made(cache, name, make):
    """The picture kept in `cache` as `name`, made by make(out) the first time: whole, or not there (two asking at once
    is fine). None when it couldn't be made."""
    f = cache / f"{name}.jpg"
    if not f.exists():
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            out = Path(tmp) / "picture.jpg"
            if not make(out):
                return None
            out.replace(f)
    return f


def person_pictures(people, cache, con=None, preview=None, norm=str.casefold, size=FACE, named=None):
    """{id: data URL} for people = [{"id", "handles": [numbers or emails], "names": [what Photos may call them]}]: the
    photo on their card, else their face from the photo that shows them best (named_faces, or `named` when the caller
    keeps one; con is the library, preview(source, id, files) the picture of a record on this Mac), else nothing.
    Square, `size` pixels a side at most; kept in `cache`."""
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    cards = Cards()
    if named is None:
        named = named_faces(con, norm) if con is not None and preview else {}
    out = {}
    for p in people:
        pic = cards.picture(p.get("handles"))
        if pic is not None:
            def from_card(o, pic=pic):
                photo = o.with_name("card")
                photo.write_bytes(pic)
                return square(photo, None, o, size)
            f = _made(cache, hashlib.sha256(pic + json.dumps([size, CROP]).encode()).hexdigest(), from_card)
            if f:
                out[p["id"]] = _url(f)
                continue
        hit = next((named[norm(n)] for n in p.get("names") or () if norm(n) and norm(n) in named), None)
        if not hit or con is None or not preview:
            continue
        rowid, face = hit
        r = con.execute("select source, id, meta from records where rowid = ?", (int(rowid),)).fetchone()
        try:
            files = (json.loads(r[2]) if r and r[2] else {}).get("files")
        except (ValueError, AttributeError):
            files = None
        path = preview(r[0], r[1], files) if r else None
        try:
            st = path.stat() if path else None
        except OSError:
            st = None
        if not st:
            continue
        name = hashlib.sha256(json.dumps([r[0], r[1], str(path.resolve()), st.st_size, st.st_mtime_ns, face, size, FRAME, TIGHTEST, CROP],
                                         sort_keys=True).encode()).hexdigest()
        f = _made(cache, name, lambda o, path=path, face=face: square(path, face, o, size))
        if f:
            out[p["id"]] = _url(f)
    return out
