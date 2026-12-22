"""Reader for Apple Biome SEGB stream files (~/Library/Biome/streams/...).

v2 (macOS 14+): "SEGB" at offset 0, int32 entry count at 4, 32-byte header; records are
    crc32 + 4 bytes + protobuf, 4-byte aligned; a trailer of 16-byte entries
    (int32 end offset relative to 32, int32 state, float64 time) is stored backwards
    from the end of the file.
v1 (macOS 12-13): "SEGB" at offset 52, 56-byte header; each record has a 32-byte header
    (int32 length, int32 state, float64 time, float64 time, crc32, 4 bytes), 8-byte aligned.
State 1 = live record; other states are deleted/tombstoned.
"""

import struct
from pathlib import Path

from apple_notes import _fields
from common import left_out


def records(path):
    """Yield (time, protobuf_bytes) for live records in one SEGB file. One being written (cut short) yields what it has;
    one that can't be read, nothing. What isn't handed on is recorded for the source being read (common.left_out): the
    file when it can't be read, and its deleted records, counted for each stream folder."""
    try:
        b = Path(path).read_bytes()
        if not b:
            left_out("empty_file", path)
        yield from _records(b, path)
    except (OSError, struct.error) as e:
        left_out("could_not_be_read", path, detail=type(e).__name__)
        return


def _records(b, path=None):
    folder = Path(path).parent if path else "a Biome stream"
    if b[:4] == b"SEGB" and len(b) >= 32:
        n = struct.unpack_from("<i", b, 4)[0]
        start = 32
        for i in range(n):
            off = len(b) - 16 * (i + 1)
            if off < 32:  # the file says it has more records than fit in it
                left_out("could_not_be_read", path or folder, cut=True, detail="cut short: records missing at its end", rows=n - i)
                return
            end_rel, state, ts = struct.unpack_from("<iid", b, off)
            end = 32 + end_rel
            if state == 1 and start + 8 < end <= len(b):
                yield ts, b[start + 8:end]
            elif state == 1:
                left_out("could_not_be_read", folder, detail="a record that is empty, or ends past the end of its file", tally=True)
            else:
                left_out("not_a_live_record", folder, detail=f"state {state} (deleted)", tally=True)
            start = (end + 3) & ~3
    elif b[52:56] == b"SEGB" and len(b) >= 56:
        end_of_data = struct.unpack_from("<i", b, 0)[0]
        pos = 56
        while pos + 32 <= min(end_of_data, len(b)):
            length, state, ts, _ts2 = struct.unpack_from("<iidd", b, pos)
            if length <= 0:
                break
            if state == 1:
                yield ts, b[pos + 32:pos + 32 + length]
            else:
                left_out("not_a_live_record", folder, detail=f"state {state} (deleted)", tally=True)
            pos = (pos + 32 + length + 7) & ~7
    elif b:
        left_out("could_not_be_read", path or folder, detail="not a Biome stream file", bytes=len(b))


def stream_files(stream_dir):
    """Yield (device_id or 'local', file) for a Biome stream directory."""
    stream_dir = Path(stream_dir)
    for f in sorted((stream_dir / "local").glob("[0-9]*")):
        yield "local", f
    for d in sorted((stream_dir / "remote").glob("*")):
        for f in sorted(d.glob("[0-9]*")):
            yield d.name, f


def decode(buf):
    """Protobuf -> {field: value} (last value wins; strings decoded when valid UTF-8)."""
    out = {}
    try:
        for f, wt, v in _fields(buf):
            if wt == 2:
                try:
                    v = v.decode("utf-8")
                except UnicodeDecodeError:
                    pass
            elif wt == 1:
                if len(v) < 8:  # cut off
                    break
                v = struct.unpack("<d", v)[0]
            out[f] = v
    except (IndexError, ValueError, struct.error):
        pass
    return out
