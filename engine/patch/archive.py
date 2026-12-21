# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Tarun Choudhary
# Part of webcompiler.online. Licensed under the GNU Affero General Public
# License, version 3 or later; full text in LICENSE at the app root.
import struct, os, sys, gzip, hashlib

def read_archive(path):
    raw = open(path, 'rb').read()
    if raw[:2] == b'\x1f\x8b':
        raw = gzip.decompress(raw)
    i = 0
    out = []
    while i < len(raw):
        n = struct.unpack('>H', raw[i:i+2])[0]
        i += 2
        name = raw[i:i+n].decode('utf8')
        i += n
        sz = struct.unpack('>I', raw[i:i+4])[0]
        i += 4
        out.append((name, raw[i:i+sz]))
        i += sz
    return out

def write_archive(path, entries):
    buf = bytearray()
    for name, data in entries:
        nb = name.encode('utf8')
        buf += struct.pack('>H', len(nb)) + nb + struct.pack('>I', len(data)) + data
    with gzip.GzipFile(filename='', mode='wb', fileobj=open(path, 'wb'), mtime=0) as f:
        f.write(bytes(buf))
    return hashlib.sha256(bytes(buf)).hexdigest()

if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'extract':
        es = read_archive(sys.argv[2])
        root = sys.argv[3]
        for name, data in es:
            p = os.path.join(root, name)
            os.makedirs(os.path.dirname(p), exist_ok=True)
            open(p, 'wb').write(data)
        print('extracted', len(es), 'entries to', root)
    elif cmd == 'patch':
        # patch <src.bin> <out.bin> <dir-with-replacements> [--add dir2]
        es = read_archive(sys.argv[2])
        out = sys.argv[3]
        rep = sys.argv[4]
        names = [n for n, _ in es]
        count = 0
        new = []
        for name, data in es:
            p = os.path.join(rep, name)
            if os.path.exists(p):
                data = open(p, 'rb').read()
                count += 1
            new.append((name, data))
        # additions: any file under rep that is not already an entry
        for dirpath, _, files in os.walk(rep):
            for fn in files:
                full = os.path.join(dirpath, fn)
                rel = os.path.relpath(full, rep).replace(os.sep, '/')
                if rel not in names:
                    new.append((rel, open(full, 'rb').read()))
                    count += 1
        digest = write_archive(out, new)
        print(f'patched {count} entries -> {out} ({os.path.getsize(out)} bytes), sha256 {digest}')
    elif cmd == 'list':
        for name, data in read_archive(sys.argv[2]):
            print(len(data), name)
    elif cmd == 'sha':
        raw = open(sys.argv[2], 'rb').read()
        print(sys.argv[2], len(raw), hashlib.sha256(raw).hexdigest())
