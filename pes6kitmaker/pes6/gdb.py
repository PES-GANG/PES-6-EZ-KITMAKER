"""Kitserver GDB folder of a PES 6 patch: map.txt files of faces, hair, boots, skins, uni."""

import os
import re

LINE = re.compile(r'^\s*(\d+)\s*,\s*"([^"]*)"(?:\s*,\s*"([^"]*)")?')
ID_LINE = re.compile(r"^\s*(\d+)\s*,")


def child(d, name):
    """Sub folder ignoring case (Kitserver / kitserver ...), or None."""
    if not d:
        return None
    f = os.path.join(d, name)
    if os.path.isdir(f):
        return f
    try:
        for n in os.listdir(d):
            if n.lower() == name.lower() and os.path.isdir(os.path.join(d, n)):
                return os.path.join(d, n)
    except OSError:
        pass
    return None


def auto_gdb(game):
    return child(child(game, "kitserver"), "GDB")


def decode(raw):
    off = 3 if raw[:3] == b"\xef\xbb\xbf" else 0
    try:
        return raw[off:].decode("utf-8")
    except UnicodeDecodeError:
        return raw[off:].decode("cp1252", errors="replace")


def _is_utf8(raw):
    try:
        raw.decode("utf-8")
        return True
    except UnicodeDecodeError:
        return False


class Gdb:
    def __init__(self, folder):
        self.dir = folder
        self._maps = {}

    def ok(self):
        return bool(self.dir) and os.path.isdir(self.dir)

    def category_dir(self, cat):
        return child(self.dir, cat) if self.ok() else None

    def map_file(self, cat):
        d = self.category_dir(cat)
        return os.path.join(d, "map.txt") if d else None

    def _map(self, cat):
        m = self._maps.get(cat)
        if m is not None:
            return m
        m = {}
        f = self.map_file(cat)
        if f and os.path.isfile(f):
            with open(f, "rb") as fh:
                text = decode(fh.read())
            for line in re.split(r"\r?\n", text):
                mt = LINE.search(line)
                if mt:
                    m[int(mt.group(1))] = (mt.group(2).strip(), mt.group(3).strip() if mt.group(3) else None)
        self._maps[cat] = m
        return m

    def mapped(self, cat, pid):
        v = self._map(cat).get(pid)
        return v[0] if v else None

    def mapped2(self, cat, pid):
        """Second path of a map line (gloves in skins/map.txt), or None."""
        v = self._map(cat).get(pid)
        return v[1] if v else None

    def resolve(self, cat, rel):
        """File or folder of a map path (relative to the category folder), or None."""
        cd = self.category_dir(cat)
        if rel is None or cd is None:
            return None
        r = rel.replace("\\", os.sep).replace("/", os.sep)
        f = os.path.join(cd, r)
        if not os.path.exists(f):
            t = child(cd, "textures")
            if t is not None and os.path.exists(os.path.join(t, r)):
                return os.path.join(t, r)
        return f

    def invalidate(self):
        self._maps.clear()

    def edit_map(self, cat, ids, in_place_id, add, stamp):
        """Comments out the lines of ids (keeps them), adds lines; backup map.txt.bak-<stamp>.
        Same rules as PES Editor AIo (TeamTransfer.editMap)."""
        cd = self.category_dir(cat)
        if cd is None:
            cd = os.path.join(self.dir, cat)
            os.makedirs(cd, exist_ok=True)
        mf = os.path.join(cd, "map.txt")
        raw = b""
        if os.path.isfile(mf):
            with open(mf, "rb") as fh:
                raw = fh.read()
        bom = raw[:3] == b"\xef\xbb\xbf"
        charset = "utf-8" if _is_utf8(raw) and any(b >= 0x80 for b in raw) else "cp1252"
        text = decode(raw) if raw else ""
        lines = re.split(r"\r?\n", text)
        if lines and lines[-1] == "":
            lines.pop()
        eol = "\r\n" if (not raw or b"\r\n" in raw) else "\n"
        changed = False
        insert_at = -1
        for i, line in enumerate(lines):
            m = ID_LINE.search(line)
            if not m:
                continue
            pid = int(m.group(1))
            if pid in ids:
                lines[i] = "#" + line + "   # replaced on import " + stamp
                changed = True
                if pid == in_place_id and insert_at < 0:
                    insert_at = i + 1
        if add:
            if insert_at >= 0:
                lines[insert_at:insert_at] = add
            else:
                lines.append("")
                lines.extend(add)
            changed = True
        if not changed:
            return False
        if os.path.isfile(mf):
            bak = os.path.join(cd, "map.txt.bak-" + stamp)
            if not os.path.exists(bak):
                with open(bak, "wb") as fh:
                    fh.write(raw)
        out = "".join(l + eol for l in lines).encode(charset, errors="replace")
        with open(mf, "wb") as fh:
            if bom:
                fh.write(b"\xef\xbb\xbf")
            fh.write(out)
        self.invalidate()
        return True
