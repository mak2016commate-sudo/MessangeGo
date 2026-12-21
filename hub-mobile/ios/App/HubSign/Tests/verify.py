"""verify.py <App.app> <openssl> [bundle id]: независимая сверка подписи .app — хеши, файлы, права, криптография."""
import hashlib, os, plistlib, struct, subprocess, sys, tempfile

app, ssl = sys.argv[1], sys.argv[2]
want_id = sys.argv[3] if len(sys.argv) > 3 else None
info_raw = open(os.path.join(app, "Info.plist"), "rb").read()
exe = plistlib.loads(info_raw)["CFBundleExecutable"]
b = open(os.path.join(app, exe), "rb").read()
bad, facts = [], []

if b[:4] != b"\xcf\xfa\xed\xfe":
    sys.exit("не одиночный Mach-O: " + b[:4].hex())
ncmds, p, sig, linkedit = struct.unpack("<I", b[16:20])[0], 32, None, None
for _ in range(ncmds):
    cmd, size = struct.unpack("<II", b[p:p + 8])
    if cmd == 0x1D: sig = struct.unpack("<II", b[p + 8:p + 16])
    if cmd == 0x19 and b[p + 8:p + 24].rstrip(b"\0") == b"__LINKEDIT": linkedit = struct.unpack("<QQQQ", b[p + 24:p + 56])
    p += size
if not sig: sys.exit("в программе нет подписи")
off, dsize = sig
facts.append(f"file={len(b)} sig={off}+{dsize} linkedit={linkedit[2]}+{linkedit[3]}")
if off + dsize != len(b): bad.append("подпись не в конце файла")
if linkedit[2] + linkedit[3] != len(b): bad.append("__LINKEDIT не совпадает с размером файла")
s = b[off:off + dsize]
magic, total, count = struct.unpack(">III", s[:12])
blobs = {}
for i in range(count):
    t, o = struct.unpack(">II", s[12 + 8 * i:20 + 8 * i])
    m, l = struct.unpack(">II", s[o:o + 8])
    blobs[t] = s[o:o + l]
facts.append("blobs=" + ",".join(f"{t:x}:{v[:4].hex()}:{len(v)}" for t, v in blobs.items()))
res = open(os.path.join(app, "_CodeSignature/CodeResources"), "rb").read()
content = {1: info_raw, 2: blobs.get(2), 3: res, 5: blobs.get(5), 7: blobs.get(7)}
for t, cd in blobs.items():
    if t != 0 and t & 0x1000 == 0 or cd[:4] != b"\xfa\xde\x0c\x02": continue
    _, ln, ver, flags, ho, io, ns, nc, lim = struct.unpack(">9I", cd[:36])
    hs, ht, _, ps = cd[36:40]
    fn = {1: hashlib.sha1, 2: hashlib.sha256}[ht]
    facts.append(f"cd{t:x}: v{ver:x} flags={flags:x} hash={ht} special={ns} code={nc} limit={lim} id={cd[io:cd.index(0, io)].decode()} exec={cd[64:88].hex()}")
    if lim != off: bad.append(f"cd{t:x}: длина кода {lim} != {off}")
    for k in range(1, ns + 1):
        h, c = cd[ho - k * hs:ho - (k - 1) * hs], content.get(k)
        if not any(h):
            if c and k in content: bad.append(f"cd{t:x}: часть {k} не подписана")
        elif c is None or fn(c).digest()[:hs] != h: bad.append(f"cd{t:x}: хеш части {k} не сходится")
    page = 1 << ps
    wrong = [i for i in range(nc) if fn(b[i * page:min((i + 1) * page, lim)]).digest()[:hs] != cd[ho + i * hs:ho + (i + 1) * hs]]
    if wrong: bad.append(f"cd{t:x}: не сходятся страницы кода {wrong[:5]} (всего {len(wrong)} из {nc})")

r = plistlib.loads(res)["files2"]
real = set()
for d, _, fs in os.walk(app):
    for f in fs: real.add(os.path.relpath(os.path.join(d, f), app))
real -= {exe, "_CodeSignature/CodeResources", "Info.plist", "PkgInfo"}
extra, lost = sorted(x for x in real if x not in r and not x.endswith(".DS_Store")), sorted(x for x in r if x not in real and not (isinstance(r[x], dict) and r[x].get("optional")))
if extra: bad.append(f"не учтены файлы: {extra[:5]}")
if lost: bad.append(f"нет файлов: {lost[:5]}")
for x in real & set(r):
    e = r[x]
    if isinstance(e, dict) and "hash2" in e and hashlib.sha256(open(os.path.join(app, x), "rb").read()).digest() != e["hash2"]: bad.append(f"изменён файл {x}")

if 5 in blobs:
    ent = plistlib.loads(blobs[5][8:])
    facts.append(f"ent={ent}")
    if want_id and ent.get("application-identifier") != want_id: bad.append(f"права: {ent.get('application-identifier')} != {want_id}")
else: bad.append("нет прав")
if 7 in blobs: facts.append("der=" + blobs[7][8:].hex())
else: bad.append("нет прав в DER")

if 0x10000 in blobs and len(blobs[0x10000]) > 8:
    with tempfile.TemporaryDirectory() as t:
        open(t + "/cms", "wb").write(blobs[0x10000][8:]); open(t + "/cd", "wb").write(blobs[0])
        q = subprocess.run([ssl, "cms", "-verify", "-inform", "DER", "-in", t + "/cms", "-content", t + "/cd", "-binary", "-noverify", "-out", "/dev/null"], capture_output=True, text=True)
        facts.append("cms=" + q.stderr.strip().replace("\n", " ")[:300])
        if q.returncode: bad.append("криптографическая подпись не сходится")
else: bad.append("нет криптографической подписи")
print(" ;; ".join(facts))
if bad: print("ОШИБКИ: " + "; ".join(bad))
sys.exit(1 if bad else 0)
