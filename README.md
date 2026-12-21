# webcompiler · Java

> **This folder is one language of the site, not a standalone app.** It needs the
> shared `assets/` folder that sits one level above it: the editor bundle, the
> stylesheet and the fonts live there and are used by every language. Deploy the
> whole tree, or copy `assets/` alongside this folder, and it works.

A Java compiler that runs in the browser. OpenJDK's `javac` and the TeaVM
ahead-of-time compiler are both compiled to WebAssembly, so the tab turns Java
source into a WebAssembly module and runs it, with no JVM and no server. Nothing
typed into the editor leaves the visitor's browser.

Static files only: no backend, no build step to deploy, every path relative, so
the folder works at a domain root and in a subdirectory.

## What a Run does

1. `javac` compiles the file in the editor and reports its diagnostics. A
   failure shows in the **Problems** tab with a line and column; clicking a
   diagnostic jumps to that line.
2. The engine finds the class with `public static void main(String[] args)`.
3. A small launcher class is generated and compiled with the program. It calls
   that `main`, and rethrows anything the program throws, which is how a Java
   failure comes back as a Java message instead of an anonymous trap.
4. TeaVM compiles the class files to one WebAssembly module.
5. The module runs in a fresh Worker. `System.out` and `System.err` stream to
   the console while it runs; `System.in` reads the lines the visitor types.

The compiler Worker stays alive between Runs, so the class library is parsed
once per visit: the first Run of a visit costs about 2.9 s, later Runs about
0.8 s on a laptop.

## Size and first load

Measured in headless Chrome 159 against a local server with no compression:

| File | Bytes |
|---|---|
| `engine/runtime/compiler.wasm` | 4,858,640 |
| `engine/runtime/runtime-classlib-teavm.bin` | 2,422,195 |
| `engine/runtime/compile-classlib-teavm.bin` | 211,757 |
| `assets/editor.bundle.js` | 590,586 |
| fonts, CSS, app and engine scripts | about 200,000 |
| **first load, 14 requests** | **8,278,680 (7.90 MiB)** |

Served with gzip or brotli, as Cloudflare Pages and Netlify do, that is about
4.5 MB: `compiler.wasm` is 1.85 MB gzipped, and the two class libraries are
already gzipped. Everything is cached by the browser afterwards, and the class
libraries are the part a second language on the same engine would reuse.

The class libraries are vendored in this folder on purpose: no CDN request, no
hash to trust at load, and the app keeps working when a third party is down.

## Input, and what the host has to send

Input is asked for **during the run**, never before it. The bar under the output
is hidden until the program reaches a read on `System.in`; at that moment the run
pauses, the bar opens with the prompt the program just printed, and it closes
once the line is taken. `Stop` works the whole time.

That pause needs `SharedArrayBuffer`, which browsers only expose to a
cross-origin isolated page. The app must be served with:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

`_headers` ships in this folder and does exactly that.

| Host | Sends the headers from `_headers` |
|---|---|
| Cloudflare Pages | yes |
| Netlify | yes |
| nginx | not from the file: two `add_header` lines |
| GitHub Pages, plain object storage | no |

**On a host that ignores `_headers`** nothing fails silently and there is no
pre-run form. The page prints this in the console:

```
# live input needs the page to be cross-origin isolated: this host did not send
# Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: require-corp,
# so a running program cannot pause for a line and System.in reads end of input at once.
# Lines in the stdin tab are fed to the program instead.
```

The **stdin** tab is optional and never required before Run: it feeds its lines
to the program's reads first, which is handy for pasting a long list of answers.

## What works

Java 21 syntax as javac accepts it, and TeaVM's class library to run it:
records, sealed types, pattern matching in `switch`, text blocks, `var`,
generics, lambdas and method references, `String`/`StringBuilder`/`Math`,
`ArrayList`, `HashMap`, `TreeMap`, `HashSet`, `ArrayDeque`, `PriorityQueue`,
`Collections`, `Arrays`, streams and `Collectors`, `Optional`, `BigInteger`,
`BigDecimal`, `java.time`, `String.format` and `printf`, `System.out` and
`System.err`, `System.in` with `Scanner`, `BufferedReader`, `InputStreamReader`
and plain `InputStream.read`.

## Limits, stated honestly

- **No line numbers in a Java stack trace.** TeaVM does not keep them, so a
  runtime failure shows the exception and its message
  (`Exception in thread "main" java.lang.ArrayIndexOutOfBoundsException`) and
  nothing more. Compile errors do have line and column.
- **Deep recursion does not raise `StackOverflowError`.** The WebAssembly
  instance dies with a JavaScript stack overflow, which the engine reports as
  "the program ran out of stack (too much recursion)".
- No threads that run in parallel: `Thread.start()` compiles, but the body runs
  inline. No files on disk, no sockets, no `Swing`. Reflection has names but no
  metadata. `System.exit` does not exist.
- `Scanner` is the app's own implementation (see `engine/patch/`): whitespace
  separated tokens, no `useDelimiter`, no locale aware numbers, no radix
  arguments, no `nextBigInteger`.
- A program that never reads input has 10 seconds; one waiting at the input bar
  has 30 seconds, reset on every line. Output is capped at 128 KB per Run.
- `Stop` throws the program's Worker away, because compiled WebAssembly cannot
  be interrupted from inside. The next Run gets a fresh one; the compiler is
  untouched, so stopping costs nothing but the current run.

## Deploy

1. Unzip, upload the folder to any static host.
2. Cloudflare Pages, direct upload: framework preset none, no build command,
   output directory the folder root where `index.html` sits.
3. GitHub Pages also works for the plain files (`.nojekyll` is included), but it
   does not send the two headers, so input falls back to the stdin tab.
4. Keep `engine/runtime/` and `engine/patch/` as they are: the four files in
   `runtime/` are the engine, and `patch/` is the record of the two class
   library archives that were changed.

## Files

```
index.html                  the app shell
assets/app.css              every colour is a CSS variable
assets/app.js               the front end: it draws and listens, nothing else
assets/editor.bundle.js     CodeMirror 6 with a Java mode, vendored
assets/fonts/               Inter and JetBrains Mono
engine/index.js             the API: init, run, feed, eof, stop, dispose
engine/compile-worker.js    javac + TeaVM, kept warm between Runs
engine/run-worker.js        one per Run; streams output, serves System.in
engine/runtime/             compiler.wasm, its loader, the two class libraries
engine/patch/               the class library change, its sources and its build
_headers                    the two cross origin headers
```

## Licence

The app's own code is AGPL-3.0-or-later (see `LICENSE`), each source file
carries its SPDX line. The engine keeps its own licences: TeaVM and
teavm-javac are Apache-2.0, the javac inside `compiler.wasm` is GPLv2 with the
Classpath Exception. `THIRD-PARTY.md` lists every component with its licence and
where its notice is.

## Reviewer checklist

1. `engine/index.js`: the API, the run/stop lifecycle, the ring buffer.
2. `engine/run-worker.js`: the console imports, `readByte`, and the `Atomics.wait`
   that parks the program.
3. `engine/compile-worker.js`: the two javac passes, the launcher, the file name
   retry.
4. `engine/patch/`: what changed in the two class library archives, and
   `build.sh` reproducing them.
5. Run the input example with the headers, then the same example on a host
   without them, then a `while (true)` loop.
