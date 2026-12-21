#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Tarun Choudhary
# Part of webcompiler.online. Licensed under the GNU Affero General Public
# License, version 3 or later; full text in LICENSE at the app root.
# Rebuild the two class library archives from the upstream ones plus the sources
# in ./src. Needs a JDK 21 and Python 3.
#
#   JDK=/path/to/jdk-21/bin ./build.sh upstream/ out/
#
# upstream/ must hold the unpatched compile-classlib-teavm.bin and
# runtime-classlib-teavm.bin from https://teavm.org/playground/4/
set -e
JDK=${JDK:-$(dirname "$(command -v javac)")}
UPSTREAM=${1:-upstream}
OUT=${2:-out}
HERE=$(cd "$(dirname "$0")" && pwd)

if [ ! -x "$JDK/javac" ]; then
  echo "javac not found at $JDK/javac: set JDK to a JDK 21 bin directory" >&2
  exit 1
fi
for f in compile-classlib-teavm.bin runtime-classlib-teavm.bin; do
  if [ ! -f "$UPSTREAM/$f" ]; then
    echo "missing $UPSTREAM/$f" >&2
    exit 1
  fi
done

rm -rf "$OUT"
mkdir -p "$OUT/build" "$OUT/stage/sdk/java/util" "$OUT/stage/rt/org/teavm/classlib/java/util" "$OUT/stage/rt/org/teavm/classlib/java/lang"
cp -r "$HERE/src" "$OUT/build/src"

# The class library javac compiles against: plain java.util sources, in java.base.
"$JDK/javac" --release 8 -nowarn -d "$OUT/build/sdk" \
  "$OUT/build/src/java/util/Scanner.java" \
  "$OUT/build/src/java/util/InputMismatchException.java"

# The TeaVM side: same sources under the class library's own package and names.
mkdir -p "$OUT/build/tsrc/org/teavm/classlib/java/util"
sed -e 's/^package java.util;/package org.teavm.classlib.java.util;/' \
    -e 's/\bScanner\b/TScanner/g' \
    -e 's/\bInputMismatchException\b/TInputMismatchException/g' \
    -e 's/\bNoSuchElementException\b/TNoSuchElementException/g' \
    "$OUT/build/src/java/util/Scanner.java" \
    > "$OUT/build/tsrc/org/teavm/classlib/java/util/TScanner.java"
sed -e 's/^package java.util;/package org.teavm.classlib.java.util;/' \
    -e 's/\bInputMismatchException\b/TInputMismatchException/g' \
    -e 's/\bNoSuchElementException\b/TNoSuchElementException/g' \
    "$OUT/build/src/java/util/InputMismatchException.java" \
    > "$OUT/build/tsrc/org/teavm/classlib/java/util/TInputMismatchException.java"

# Extract the class library so javac can compile the replacement against it.
python3 "$HERE/archive.py" extract "$UPSTREAM/runtime-classlib-teavm.bin" "$OUT/build/rtc"
"$JDK/javac" -nowarn -cp "$OUT/build/rtc" -d "$OUT/build/rt" \
  "$OUT/build/tsrc/org/teavm/classlib/java/util/TScanner.java" \
  "$OUT/build/tsrc/org/teavm/classlib/java/util/TInputMismatchException.java" \
  "$HERE/src/org/teavm/classlib/java/lang/TConsoleInputStream.java"

cp "$OUT/build/sdk/java/util/Scanner.class" "$OUT/build/sdk/java/util/InputMismatchException.class" "$OUT/stage/sdk/java/util/"
cp "$OUT/build/rt/org/teavm/classlib/java/util/TScanner.class" \
   "$OUT/build/rt/org/teavm/classlib/java/util/TInputMismatchException.class" \
   "$OUT/stage/rt/org/teavm/classlib/java/util/"
cp "$OUT/build/rt/org/teavm/classlib/java/lang/TConsoleInputStream.class" "$OUT/stage/rt/org/teavm/classlib/java/lang/"

python3 "$HERE/archive.py" patch "$UPSTREAM/compile-classlib-teavm.bin" "$OUT/compile-classlib-teavm.bin" "$OUT/stage/sdk"
python3 "$HERE/archive.py" patch "$UPSTREAM/runtime-classlib-teavm.bin" "$OUT/runtime-classlib-teavm.bin" "$OUT/stage/rt"

echo
echo "sources of truth (compare with ../runtime/PROVENANCE.json):"
python3 "$HERE/archive.py" sha "$OUT/compile-classlib-teavm.bin"
python3 "$HERE/archive.py" sha "$OUT/runtime-classlib-teavm.bin"
