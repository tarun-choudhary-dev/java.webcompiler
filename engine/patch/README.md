# Class library patch

Two of the four files in `engine/runtime/` are not byte for byte the files the
teavm-javac project publishes. This folder holds the reason, the sources and the
build, so anyone can check the difference and rebuild it.

## Why

TeaVM's class library has no standard input. `System.in` is a stream whose every
read throws `java.io.EOFException`, and `java.util.Scanner` does not exist at
all — neither in the class library the compiler uses nor in the one javac
compiles against. Compiled as it ships, `new Scanner(System.in).nextInt()` does
not compile, and `System.in.read()` throws.

The app needs both, because its whole input model is "the program pauses during
the run and asks for a line".

## What changed

| Archive | Entry | Change |
|---|---|---|
| `runtime-classlib-teavm.bin` | `org/teavm/classlib/java/lang/TConsoleInputStream.class` | replaced: reads one byte at a time through the `teavmConsole.readByte` host import, returns -1 at end of input |
| `runtime-classlib-teavm.bin` | `org/teavm/classlib/java/util/TScanner.class` | added |
| `runtime-classlib-teavm.bin` | `org/teavm/classlib/java/util/TInputMismatchException.class` | added |
| `compile-classlib-teavm.bin` | `java/util/Scanner.class` | added, so javac can compile against it as part of java.base |
| `compile-classlib-teavm.bin` | `java/util/InputMismatchException.class` | added |

Nothing else is touched. Every other entry keeps its upstream bytes.

`teavmConsole.readByte` is the same import module TeaVM's own class library
already uses for `putcharStdout` and `putcharStderr`, so the run Worker installs
one more function next to the two it was installing anyway
(`engine/run-worker.js`). Nothing in the compiler changes.

TeaVM substitutes `java.util.Scanner` for `org.teavm.classlib.java.util.TScanner`
by convention: the policy in the archive maps `java.*` to
`org.teavm.classlib.*` with a `T` prefix and refuses to fall back, so a class
added to both archives is picked up on both sides with no registry to edit.

## Sources

- `src/java/util/Scanner.java` — the public API javac compiles against.
- `src/java/util/InputMismatchException.java` — ditto.
- `src/org/teavm/classlib/java/lang/TConsoleInputStream.java` — the replacement.

The two `java.util` sources are compiled twice: once as `java.util.*` for the
compile archive, once with the package and class renamed to
`org.teavm.classlib.java.util.T*` for the runtime archive. Inside the runtime
copy, references to `NoSuchElementException` and `InputMismatchException` become
their `T` counterparts, which is how the rest of TeaVM's class library refers to
its own classes.

Scanner covers what a playground uses: the `InputStream` and `String`
constructors, `next`, `nextLine`, `nextInt`, `nextLong`, `nextShort`,
`nextByte`, `nextDouble`, `nextFloat`, `nextBoolean`, the matching `hasNext*`,
`close` and `ioException`. Tokens are separated by whitespace. `useDelimiter`,
`findInLine`, locale aware numbers, radix arguments and `nextBigInteger` are not
implemented, and there is no `Pattern`.

## Build

Needs a JDK 21 (`javac` 21) and Python 3. Point `JDK` at the JDK's `bin`
directory if it is not on `PATH`:

```
JDK=/path/to/jdk-21/bin ./build.sh upstream/ out/
```

`upstream/` must hold the two unpatched archives, downloaded from
https://teavm.org/playground/4/ :

```
compile-classlib-teavm.bin
runtime-classlib-teavm.bin
```

The script compiles the sources, splices the entries with `archive.py` (which
also documents the archive format), and prints the SHA-256 of both outputs. They
should match the values in `../runtime/PROVENANCE.json`.

## The archive format

```
uint16  name length in bytes
bytes   name, UTF-8
uint32  content length in bytes
bytes   content
... repeated, the whole file gzipped
```

That is the whole format: no index, no checksums, no trailer. `archive.py` reads
and writes it in about twenty lines, which is why a two-class change is safe to
make and easy to verify.
