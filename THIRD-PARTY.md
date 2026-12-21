# Third party components — webcompiler-java

The code in this folder written for webcompiler.online is licensed under the
GNU Affero General Public License, version 3 or later (see `LICENSE`). That does
not replace the licences of the components below, which keep their own terms and
notices and are redistributed unmodified, except for the two class library
archives named at the end.

| Component | Licence | Copyright | Where | Notice |
|---|---|---|---|---|
| teavm-javac | Apache-2.0 | Alexey Andreev | `engine/runtime/compiler.wasm` | `engine/runtime/LICENSE-apache-2.0.txt` |
| TeaVM 0.17.1 | Apache-2.0 | Alexey Andreev | `engine/runtime/compiler.wasm` | `engine/runtime/LICENSE-apache-2.0.txt` |
| OpenJDK javac 21 | GPLv2 with the Classpath Exception | Oracle and/or its affiliates, and other OpenJDK contributors | `engine/runtime/compiler.wasm` | `engine/runtime/LICENSE-openjdk-gplv2-classpath.txt` |
| TeaVM class libraries | Apache-2.0 | Alexey Andreev | `engine/runtime/*.bin` | `engine/runtime/LICENSE-apache-2.0.txt` |
| CodeMirror 6 and Lezer, including the Java language package | MIT | Marijn Haverbeke | `assets/editor.bundle.js` | this file, below |
| Inter, JetBrains Mono | SIL OFL 1.1 | The Inter Project Authors, JetBrains s.r.o. | `assets/fonts/` | this file, below |

Nothing in this folder loads from a third party at runtime. The compiler, the
class libraries and the editor are all served from this folder.

## teavm-javac and TeaVM

`compiler.wasm` is the WebAssembly module the teavm-javac project publishes for
its playground: OpenJDK's `javac` and TeaVM, both compiled to WebAssembly GC by
TeaVM itself. Project: https://github.com/konsoletyper/teavm-javac

From that project's README, verbatim:

> NOTICE: This project uses components from the OpenJDK project, which is
> licensed under the GNU General Public License v2 with the Classpath Exception.
> See: https://openjdk.org/legal/gplv2+ce.html
>
> No code from OpenJDK is modified or included in source form in this project.
> During the build process, OpenJDK source code may be downloaded and compiled
> into bytecode for inclusion in the final WebAssembly output, as permitted by
> the Classpath Exception.

`engine/runtime/LICENSE-openjdk-gplv2-classpath.txt` carries the GPLv2 text and
the Classpath Exception notice. `engine/runtime/PROVENANCE.json` records the
size and SHA-256 of every runtime file.

## The two class library archives are patched

`compile-classlib-teavm.bin` and `runtime-classlib-teavm.bin` are TeaVM's class
libraries with one replacement and two additions each, because TeaVM has no
standard input and no `java.util.Scanner`. `engine/patch/` holds the sources,
the build script and the hashes of the unpatched files. Both archives are
Apache-2.0 like the rest of TeaVM, and the added classes are written for this
app under the same AGPL-3.0-or-later as the rest of the front end.

## CodeMirror and Lezer

`assets/editor.bundle.js` is CodeMirror 6 with the Java language package,
bundled, with no CDN involved. MIT licence, Copyright (C) by Marijn Haverbeke
and others. Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the "Software"), to
deal in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do
so, subject to the following conditions: the above copyright notice and this
permission notice shall be included in all copies or substantial portions of the
Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR
OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

## Fonts

Inter and JetBrains Mono are used under the SIL Open Font License 1.1. The Inter
Project Authors (https://github.com/rsms/inter), JetBrains s.r.o.
(https://github.com/JetBrains/JetBrainsMono). The fonts are redistributed
unmodified as `.woff2` files in `assets/fonts/`.
