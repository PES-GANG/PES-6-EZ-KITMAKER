"""PES 6 (PC) option file: read, write, players, squads, formations, clubs.

A Python port of the parts of PES Editor 6.1.1 (Compulsion, GPL v3) / PES Editor AIo that
PES 6 Stealer needs. Byte for byte the same writes as the Java editor.
"""

import os
import struct

from .pes6data import KEY, KEY_PC, DEFAULT_NATION, EXTRA_SQUAD

LENGTH = 1191936
BLOCK = [12, 5144, 9544, 14288, 37116, 657956, 751472, 763804, 911144, 1170520]
BLOCK_SIZE = [4844, 1268, 4730, 22816, 620000, 93501, 12320, 147328, 259364, 21032]

# players
P_START = 37116          # ids 1..4999
P_START_EDIT = 14288     # ids 32768..32951 (edited players)
P_SIZE = 124
FIRST_EDIT = 32768
TOTAL = 5000
TOTAL_EDIT = 184
FIRST_ML = 4414
FIRST_UNUSED = 4784

# squads
NUM23 = 657956
NUM32 = 659635
SLOT23 = 664372
SLOT32 = 667730

# formations
F_START = 677202
F_SIZE = 364
F_ABC = 82

# clubs
CLUBS = 140
C_START = 751472
C_SIZE = 88


class Stat:
    """A field of the player record: 16 bits at offset-1/offset (after the 48-byte name block)."""
    __slots__ = ("type", "off", "shift", "mask", "name")

    def __init__(self, t, off, shift, mask, name=""):
        self.type, self.off, self.shift, self.mask, self.name = t, off, shift, mask, name


name_edited = Stat(0, 3, 0, 0x1)
call_edited = Stat(0, 3, 2, 0x1)
shirt_edited = Stat(0, 3, 1, 0x1)
ability_edited = Stat(0, 40, 4, 0x1)
call_name = Stat(0, 1, 0, 0xFFFF)
height = Stat(1, 41, 0, 0x3F, "Height")          # value + 148
foot = Stat(4, 5, 0, 0x01, "Foot")               # 0 right, 1 left
fav_side = Stat(0, 33, 14, 0x03, "Fav side")     # 0 foot's side, 1 other, 2 both
wfa = Stat(5, 33, 11, 0x07, "W Foot Acc")        # shown +1
wff = Stat(5, 33, 3, 0x07, "W Foot Freq")        # shown +1
injury = Stat(6, 33, 6, 0x03, "Injury T")        # C B A
age = Stat(2, 65, 9, 0x1F, "Age")                # value + 15
weight = Stat(0, 41, 8, 0x7F, "Weight")
nationality = Stat(3, 65, 0, 0x7F, "Nationality")
consistency = Stat(5, 33, 0, 0x07, "Consistency")
condition = Stat(5, 33, 8, 0x07, "Condition")
reg_pos = Stat(0, 6, 4, 0xF)

gk = Stat(0, 7, 7, 1, "GK")
cwp = Stat(0, 7, 15, 1, "CWP")
cbt = Stat(0, 9, 7, 1, "CBT")
sb = Stat(0, 9, 15, 1, "SB")
dm = Stat(0, 11, 7, 1, "DM")
wb = Stat(0, 11, 15, 1, "WB")
cm = Stat(0, 13, 7, 1, "CM")
sm = Stat(0, 13, 15, 1, "SM")
am = Stat(0, 15, 7, 1, "AM")
wg = Stat(0, 15, 15, 1, "WG")
ss = Stat(0, 17, 7, 1, "SS")
cf = Stat(0, 17, 15, 1, "CF")
# registered position values index this list (1 is unused)
ROLES = [gk, Stat(0, 7, 15, 1, "?"), cwp, cbt, sb, dm, wb, cm, sm, am, wg, ss, cf]

ABILITY99 = [Stat(0, o, 0, 0x7F, n) for n, o in (
    ("Attack", 7), ("Defense", 8), ("Balance", 9), ("Stamina", 10), ("Speed", 11), ("Accel", 12),
    ("Response", 13), ("Agility", 14), ("Drib Acc", 15), ("Drib Spe", 16), ("S Pass Acc", 17),
    ("S Pass Spe", 18), ("L Pass Acc", 19), ("L Pass Spe", 20), ("Shot Acc", 21), ("Shot Power", 22),
    ("Shot Tech", 23), ("FK Acc", 24), ("Swerve", 25), ("Heading", 26), ("Jump", 27), ("Tech", 29),
    ("Aggression", 30), ("Mentality", 31), ("GK", 32), ("Team Work", 28))]
attack, defence, speed, shot_acc, gk_abil = ABILITY99[0], ABILITY99[1], ABILITY99[4], ABILITY99[14], ABILITY99[24]

ABILITY_SPECIAL = [Stat(0, o, s, 1, n) for n, o, s in (
    ("Dribbling", 21, 7), ("Tactical Drib", 21, 15), ("Positioning", 23, 7), ("Reaction", 23, 15),
    ("Playmaking", 25, 7), ("Passing", 25, 15), ("Scoring", 27, 7), ("1-1 Scoring", 27, 15),
    ("Post", 29, 7), ("Line Position", 29, 15), ("Mid shooting", 31, 7), ("Side", 31, 15),
    ("Centre", 19, 15), ("Penalties", 19, 7), ("1-T Pass", 35, 0), ("Outside", 35, 1),
    ("Marking", 35, 2), ("Sliding", 35, 3), ("Cover", 35, 4), ("D-L Control", 35, 5),
    ("Penalty GK", 35, 6), ("1-on-1 GK", 35, 7), ("Long Throw", 37, 7))]


def load_nations(folder=None):
    """PES 6 nationality list: nationality.txt (like PES Editor) or the default one."""
    names = list(DEFAULT_NATION)
    for d in [folder, os.getcwd()]:
        if not d:
            continue
        f = os.path.join(d, "nationality.txt")
        if os.path.isfile(f):
            try:
                with open(f, encoding="latin-1") as fh:
                    lst = [l.strip() for l in fh if l.strip()]
                # like Stats.java: the file's names over the default list
                for i, n in enumerate(lst):
                    if i < len(names):
                        names[i] = n
                    else:
                        names.append(n)
                break
            except OSError:
                pass
    free = 0
    for i, n in enumerate(names):
        if n.lower().startswith("free "):
            free = i
    return names, free


NATION, NATION_FREE = load_nations()


def _u32(d, a):
    return d[a] | (d[a + 1] << 8) | (d[a + 2] << 16) | (d[a + 3] << 24)


def _put32(d, a, v):
    v &= 0xFFFFFFFF
    d[a] = v & 0xFF
    d[a + 1] = (v >> 8) & 0xFF
    d[a + 2] = (v >> 16) & 0xFF
    d[a + 3] = (v >> 24) & 0xFF


class OptionFile:
    """KONAMI-WIN32PES6OPT of the PC version."""

    def __init__(self, path=None):
        self.data = bytearray(LENGTH)
        self.path = None
        self.revision = 0       # bumped on every change; lets readers cache derived data
        if path:
            self.read(path)

    # ---------------------------------------------------------------- file

    def read(self, path):
        with open(path, "rb") as f:
            raw = f.read()
        if len(raw) < LENGTH:
            raise ValueError("%s is not a PES 6 PC option file (%d bytes)" % (path, len(raw)))
        d = bytearray(raw[:LENGTH])
        self._xor_pc(d)
        self._decrypt(d)
        self.data = d
        self.path = path
        self.revision += 1

    def save(self, path=None):
        path = path or self.path
        d = self.data
        d[45] = 1
        d[46] = 1
        d[5938] = 1
        d[5939] = 1
        out = bytearray(d)
        self._encrypt(out)
        self._checksums(out)
        self._xor_pc(out)
        tmp = path + ".tmp-stealer"
        with open(tmp, "wb") as f:
            f.write(out)
        os.replace(tmp, path)
        # PES Editor leaves the checksums in its in-memory copy too
        plain = bytearray(out)
        self._xor_pc(plain)
        self._decrypt(plain)
        self.data[:] = plain
        self.path = path
        self.revision += 1

    @staticmethod
    def _xor_pc(d):
        k = KEY_PC
        for a in range(0, LENGTH, 256):
            n = min(256, LENGTH - a)
            chunk = int.from_bytes(d[a:a + n], "little") ^ int.from_bytes(k[:n], "little")
            d[a:a + n] = chunk.to_bytes(n, "little")

    @staticmethod
    def _decrypt(d):
        for i in range(1, 10):
            k = 0
            a = BLOCK[i]
            end = BLOCK[i] + BLOCK_SIZE[i]
            while a + 4 <= end:
                c = _u32(d, a)
                p = (((c - KEY[k]) + 0x7AB3684C) & 0xFFFFFFFF) ^ 0x7AB3684C
                _put32(d, a, p)
                k += 1
                if k == 446:
                    k = 0
                a += 4

    @staticmethod
    def _encrypt(d):
        for i in range(1, 10):
            k = 0
            a = BLOCK[i]
            end = BLOCK[i] + BLOCK_SIZE[i]
            while a + 4 <= end:
                p = _u32(d, a)
                c = KEY[k] + ((p ^ 0x7AB3684C) - 0x7AB3684C)
                _put32(d, a, c)
                k += 1
                if k == 446:
                    k = 0
                a += 4

    @staticmethod
    def _checksums(d):
        for i in range(10):
            chk = 0
            a = BLOCK[i]
            end = BLOCK[i] + BLOCK_SIZE[i]
            while a + 4 <= end:
                chk += _u32(d, a)
                a += 4
            _put32(d, BLOCK[i] - 8, chk)

    # ---------------------------------------------------------------- players

    @staticmethod
    def player_adr(pid):
        if pid >= FIRST_EDIT:
            return P_START_EDIT + (pid - FIRST_EDIT) * P_SIZE
        return P_START + pid * P_SIZE

    def get(self, pid, st):
        a = self.player_adr(pid) + 48 + st.off
        v = (self.data[a] << 8) | self.data[a - 1]
        return (v >> st.shift) & st.mask

    def set(self, pid, st, v):
        a = self.player_adr(pid) + 48 + st.off
        old = (self.data[a] << 8) | self.data[a - 1]
        old &= 0xFFFF & ~(st.mask << st.shift)
        v = ((v & st.mask) << st.shift) | old
        self.data[a - 1] = v & 0xFF
        self.data[a] = (v >> 8) & 0xFF
        self.revision += 1

    def player_name(self, pid):
        """Like PES Editor's Player.name (with <L id> / <Unused id> for empty names)."""
        if pid == 0:
            return "<empty>"
        if pid < 0 or (TOTAL <= pid < FIRST_EDIT) or pid > 32951:
            return "<ERROR>"
        a = self.player_adr(pid)
        nb = self.data[a:a + 32]
        ln = 0
        for j in range(0, 31, 2):
            if nb[j] == 0 and nb[j + 1] == 0:
                ln = j
                break
        name = nb[:ln].decode("utf-16-le", errors="replace")
        if name == "":
            if pid >= FIRST_EDIT:
                return "<Edited %d>" % (pid - FIRST_EDIT)
            return ("<Unused %d>" if pid >= FIRST_UNUSED else "<L %d>") % pid
        return name

    def set_player_name(self, pid, name):
        if pid == 0 or len(name) > 15:
            return
        # 30 bytes of UTF-16: add char by char so a surrogate pair is never split
        buf = bytearray(32)
        n = 0
        for ch in name:
            b = ch.encode("utf-16-le", errors="replace")
            if n + len(b) > 30:
                break
            buf[n:n + len(b)] = b
            n += len(b)
        a = self.player_adr(pid)
        self.data[a:a + 32] = buf
        self.revision += 1
        self.set(pid, call_name, 0xCDCD)
        self.set(pid, name_edited, 1)
        self.set(pid, call_edited, 1)

    def shirt_name(self, pid):
        a = self.player_adr(pid) + 32
        if self.data[a] == 0:
            return ""
        b = bytes(x if x != 0 else 33 for x in self.data[a:a + 16])
        return b.decode("latin-1").replace("!", "")

    def set_shirt_name(self, pid, n):
        if len(n) >= 16 or pid == 0:
            return
        nb = bytearray(n.upper().encode("latin-1", errors="replace"))
        for i in range(len(nb)):
            if (nb[i] < 65 or nb[i] > 90) and nb[i] not in (46, 32, 95):
                nb[i] = 32
        t = bytearray(16)
        t[:len(nb)] = nb
        a = self.player_adr(pid) + 32
        self.data[a:a + 16] = t
        self.revision += 1
        self.set(pid, shirt_edited, 1)

    # ---------------------------------------------------------------- squads

    @staticmethod
    def slot_adr(s):
        return SLOT23 + s * 46 if s < 73 else SLOT32 + (s - 73) * 64

    @staticmethod
    def num_adr(s):
        return NUM23 + s * 23 if s < 73 else NUM32 + (s - 73) * 32

    def u16(self, a):
        return self.data[a] | (self.data[a + 1] << 8)

    def squad_ids(self, s):
        n = 23 if s < 73 else 32
        a = self.slot_adr(s)
        return [self.u16(a + 2 * k) for k in range(n)]

    def referenced(self, except_squad):
        r = set()
        for t in range(221):
            if t == except_squad:
                continue
            for pid in self.squad_ids(t):
                if pid != 0:
                    r.add(pid)
        return r

    def squads_of(self, pid):
        return [s for s in range(221) if pid in self.squad_ids(s)]

    # formations (squad index t of the formation table)
    def form_pos(self, t, abc, i):
        return self.data[F_START + 138 + F_SIZE * t + F_ABC * abc + i]

    def form_slot(self, t, i):
        return self.data[F_START + 6 + F_SIZE * t + i]

    def set_form_slot(self, t, i, v):
        self.data[F_START + 6 + F_SIZE * t + i] = v & 0xFF

    def form_job(self, t, j):
        return self.data[F_START + 111 + F_SIZE * t + j]

    def set_form_job(self, t, j, v):
        self.data[F_START + 111 + F_SIZE * t + j] = v & 0xFF

    def fix_form(self, s, fix_jobs):
        """Squads.fixForm: puts the squad in formation order and resets the slot table."""
        if not ((0 <= s < 64) or (73 <= s < 213)):
            return
        t = s - 9 if s > 72 else s
        if s < 64:
            size, first, firstn = 23, SLOT23 + s * 46, NUM23 + s * 23
        else:
            size, first, firstn = 32, SLOT32 + (s - 73) * 64, NUM32 + (s - 73) * 32
        temp = bytes(self.data[first:first + size * 2]) + bytes(64 - size * 2)
        tnum = bytes(self.data[firstn:firstn + size]) + bytes(32 - size)
        for p in range(size):
            sl = self.form_slot(t, p)
            self.data[first + p * 2:first + p * 2 + 2] = temp[sl * 2:sl * 2 + 2]
            self.data[firstn + p] = tnum[sl]
        if fix_jobs:
            for j in range(6):
                for i in range(32):
                    if self.form_slot(t, i) == self.form_job(t, j):
                        self.set_form_job(t, j, i)
                        break
        for i in range(32):
            self.set_form_slot(t, i, i)
        self.revision += 1

    def tidy(self, team):
        """Squads.tidy: closes the gaps among the substitutes."""
        if not ((0 <= team < 64) or (73 <= team < 213)):
            return
        if team < 64:
            size, first, firstn = 23, SLOT23 + team * 46, NUM23 + team * 23
        else:
            size, first, firstn = 32, SLOT32 + (team - 73) * 64, NUM32 + (team - 73) * 32
        slots, nums = [], []
        for i in range(11, size):
            sa = first + i * 2
            if not (self.data[sa] == 0 and self.data[sa + 1] == 0):
                slots.append(bytes(self.data[sa:sa + 2]))
                nums.append(self.data[firstn + i])
        while len(slots) < size - 11:
            slots.append(b"\x00\x00")
            nums.append(0xFF)
        self.data[first + 22:first + 22 + (size - 11) * 2] = b"".join(slots)
        self.data[firstn + 11:firstn + size] = bytes(nums)
        self.revision += 1

    # ---------------------------------------------------------------- clubs

    def club_name(self, c):
        a = C_START + c * C_SIZE
        if self.data[a] == 0:
            return "<%d>" % c
        ln = 0
        for i in range(49):
            if ln == 0 and self.data[a + i] == 0:
                ln = i
        return bytes(self.data[a:a + ln]).decode("utf-8", errors="replace")

    def set_club_name(self, c, text):
        a = C_START + c * C_SIZE
        sb = text.encode("utf-8")[:48]
        tb = bytearray(49)
        tb[:len(sb)] = sb
        self.data[a:a + 49] = tb
        self.data[a + 56] = 1
        self.revision += 1

    def set_club_abv(self, c, text):
        a = C_START + 49 + c * C_SIZE
        self.data[a:a + 3] = text.encode("latin-1", errors="replace")[:3].ljust(3, b"\0")
        self.data[C_START + c * C_SIZE + 56] = 1
        self.revision += 1


# ---------------------------------------------------------------- teams (PES Editor list index)

def is_club(li):
    return li < CLUBS


def squad_index(li):
    return li + 73 if is_club(li) else li - CLUBS


def form_index(li):
    return li + 64 if is_club(li) else li - CLUBS


def squad_size(li):
    return 32 if is_club(li) else 23


def valid_id(pid):
    return 0 < pid < TOTAL or FIRST_EDIT <= pid < FIRST_EDIT + TOTAL_EDIT


def team_name(of, li, gdb=None):
    if is_club(li):
        return of.club_name(li)
    return national_name(of, li - CLUBS, gdb)


def national_name(of, n, gdb=None):
    """TeamNames.national: the patch's kit folder name, the majority nationality, or the default."""
    if n < 57:
        default = NATION[n] if n < len(NATION) else "?"
    else:
        default = EXTRA_SQUAD[n - 57] if n - 57 < len(EXTRA_SQUAD) else "?"
    try:
        if gdb is not None:
            f = folder_name(gdb.mapped("uni", n))
            if f:
                return f
        m = majority(of, n)
        if m:
            if n >= 57 and default.endswith(m):
                return default
            return m
    except (OSError, ValueError, IndexError, TypeError):
        pass
    return default


def folder_name(path):
    import re
    if path is None:
        return None
    p = path.replace("/", "\\")
    k = p.rfind("\\")
    n = p[k + 1:] if k >= 0 else p
    n = re.sub(r"(?i)\s*\((importado|imported)\)\s*$", "", n, count=1)
    n = re.sub(r"^[0-9]+[\s._-]*", "", n, count=1)
    n = re.sub(r"\s+[0-9]{2,4}([-/][0-9]{2,4})?\s*$", "", n, count=1)
    n = n.strip()
    return None if len(n) < 2 else n


def majority(of, n):
    count = {}
    total = 0
    a = SLOT23 + n * 46
    for k in range(23):
        pid = of.u16(a + 2 * k)
        if not valid_id(pid):
            continue
        nat = of.get(pid, nationality)
        count[nat] = count.get(nat, 0) + 1
        total += 1
    best, bc = -1, 0
    for k, v in count.items():
        if v > bc:
            best, bc = k, v
    if total >= 5 and bc * 10 >= total * 6 and 0 <= best < len(NATION):
        return NATION[best]
    return None
