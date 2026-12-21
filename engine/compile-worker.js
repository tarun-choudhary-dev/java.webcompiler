// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · Java engine — the compile side
   ----------------------------------------------------------------------------
   Runs in its own Worker, because javac and TeaVM block the thread they run
   on. Two passes of javac and one TeaVM pass per Run:

     1. javac compiles the editor's file. Diagnostics come back to the page.
     2. The classes that have a main method are found.
     3. A launcher class is generated and javac compiles it with the program.
     4. TeaVM turns the class files into one WebAssembly module.

   The launcher is what makes a Java failure look like a Java failure: it calls
   the program's main and rethrows anything it throws, so the run side can
   report "Exception in thread "main" java.lang.NullPointerException" instead
   of an anonymous WebAssembly trap.

   The compiler instance is kept between runs, so the class library is parsed
   once and later Runs only pay for javac and the WebAssembly pass.
   ========================================================================== */

import { load } from './runtime/compiler.wasm-runtime.js';

const RUNTIME_DIR = './runtime/';

let compiler = null;
let bootPromise = null;
let diagnostics = [];
let outputLimitReached = false;

function fetchBytes(path) {
  return fetch(path).then((response) => {
    if (!response.ok) throw new Error(`${path} failed to load (HTTP ${response.status})`);
    return response.arrayBuffer().then((buffer) => new Int8Array(buffer));
  });
}

function collect(diagnostic) {
  if (diagnostics.length > 200) {
    outputLimitReached = true;
    return;
  }
  diagnostics.push({
    type: diagnostic.type,
    severity: diagnostic.severity,
    file: diagnostic.fileName || '',
    line: diagnostic.lineNumber || 0,
    column: diagnostic.columnNumber || 0,
    message: String(diagnostic.message || ''),
  });
}

async function boot() {
  if (bootPromise) return bootPromise;
  bootPromise = (async () => {
    const [mod, sdk, classlib] = await Promise.all([
      load(RUNTIME_DIR + 'compiler.wasm', {}),
      fetchBytes(RUNTIME_DIR + 'compile-classlib-teavm.bin'),
      fetchBytes(RUNTIME_DIR + 'runtime-classlib-teavm.bin'),
    ]);
    compiler = mod.exports.createCompiler();
    compiler.setSdk(sdk);
    compiler.setTeaVMClasslib(classlib);
    compiler.onDiagnostic(collect);
    return { sdk: sdk.length, classlib: classlib.length };
  })();
  return bootPromise;
}

/* The file name javac expects: a public type has to live in a file of its own
   name, and a package line puts it in a directory. A public type wins over the
   first type in the file, because that is the rule javac enforces. */
function sourceFileName(source, override) {
  const pkg = /^\s*package\s+([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*;/m.exec(source);
  const packageName = pkg ? pkg[1].replace(/\s+/g, '') : '';
  const dir = packageName ? packageName.replace(/\./g, '/') + '/' : '';
  const decls = /\b(public\s+)?(?:final\s+|abstract\s+|sealed\s+|non-sealed\s+)*(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/g;
  let first = null;
  let firstPublic = null;
  let match;
  while ((match = decls.exec(source)) !== null) {
    if (!first) first = match[2];
    if (match[1] && !firstPublic) firstPublic = match[2];
  }
  const name = override || firstPublic || first || 'Main';
  return { fileName: dir + name + '.java', packageName };
}

function launcherSource(entryClass, runnerName) {
  return `public class ${runnerName} {
    public static void main(String[] args) {
        try {
            ${entryClass}.main(args);
        } catch (Throwable t) {
            throw new RuntimeException("Exception in thread \\"main\\" " + t);
        }
    }
}
`;
}

function pickEntry(candidates, prefer) {
  if (candidates.length === 0) return { error: 'no class in the file has a public static void main(String[] args) method' };
  const simple = candidates.map(name => ({ full: name, simple: name.split('.').pop() }));
  const named = simple.find(c => c.simple === prefer) || simple.find(c => c.simple === 'Main');
  if (named) return { entry: named.full };
  if (simple.length === 1) return { entry: simple[0].full };
  return {
    error: 'more than one class has a main method: ' + simple.map(c => c.simple).join(', ')
      + '. Keep one, or name the one to run Main.',
  };
}

async function compileAndBuild(source) {
  await boot();
  diagnostics = [];
  outputLimitReached = false;
  compiler.clearSourceFiles();
  compiler.clearOutputFiles();

  const startedJavac = performance.now();
  let { fileName, packageName } = sourceFileName(source);
  compiler.addSourceFile(fileName, source);
  self.postMessage({ type: 'phase', phase: 'javac' });
  let compiled = compiler.compile();
  let javacDiagnostics = diagnostics.slice();
  let errors = javacDiagnostics.filter(d => d.severity === 'error');

  /* "class Main is public, should be declared in a file named Main.java": the
     file name guess was wrong, so rename the file and try once more. */
  const rename = errors.length === 1
    ? /should be declared in a file named ([A-Za-z_$][\w$]*)\.java/.exec(errors[0].message)
    : null;
  if (!compiled && rename) {
    diagnostics = [];
    compiler.clearSourceFiles();
    compiler.clearOutputFiles();
    const retry = sourceFileName(source, rename[1]);
    fileName = retry.fileName;
    packageName = retry.packageName;
    compiler.addSourceFile(fileName, source);
    compiled = compiler.compile();
    javacDiagnostics = diagnostics.slice();
    errors = javacDiagnostics.filter(d => d.severity === 'error');
  }

  if (!compiled || errors.length > 0) {
    return { ok: false, stage: 'javac', diagnostics: javacDiagnostics, truncated: outputLimitReached, timings: { javac: performance.now() - startedJavac } };
  }

  const candidates = (compiler.detectMainClasses() || []).map(name => String(name).replace(/\//g, '.'));
  const prefer = packageName ? packageName + '.' + fileName.replace(/^.*\//, '').replace(/\.java$/, '') : 'Main';
  const picked = pickEntry(candidates, prefer.split('.').pop());
  if (picked.error) {
    return { ok: false, stage: 'entry', diagnostics: javacDiagnostics, error: picked.error };
  }

  let runnerName = 'WebcompilerRunner';
  while (new RegExp('\\b' + runnerName + '\\b').test(source)) runnerName += '_';
  compiler.addSourceFile(runnerName + '.java', launcherSource(picked.entry, runnerName));
  if (!compiler.compile()) {
    return { ok: false, stage: 'javac', diagnostics: diagnostics.slice(), error: 'the launcher did not compile' };
  }

  const javacMs = performance.now() - startedJavac;
  self.postMessage({ type: 'phase', phase: 'teavm' });
  const startedTeavm = performance.now();
  const generated = await compiler.generateWebAssembly({
    outputName: 'app',
    mainClass: runnerName,
    obfuscated: false,
    strictMode: true,
  });
  const teavmDiagnostics = diagnostics.slice();
  const teavmErrors = teavmDiagnostics.filter(d => d.severity === 'error');
  if (!generated || teavmErrors.length > 0) {
    return { ok: false, stage: 'teavm', diagnostics: teavmDiagnostics, truncated: outputLimitReached };
  }

  const wasm = compiler.getWebAssemblyOutputFile('app.wasm');
  if (!wasm) {
    return { ok: false, stage: 'teavm', diagnostics: teavmDiagnostics, error: 'TeaVM produced no module' };
  }
  return {
    ok: true,
    entry: picked.entry,
    timings: { javac: javacMs, teavm: performance.now() - startedTeavm },
    wasm: wasm.buffer,
    wasmBytes: wasm.length,
    diagnostics: teavmDiagnostics,
    truncated: outputLimitReached,
  };
}

self.onmessage = async (event) => {
  const data = event.data || {};
  if (data.type === 'init') {
    try {
      const sizes = await boot();
      self.postMessage({ type: 'ready', id: data.id, sizes });
    } catch (error) {
      self.postMessage({ type: 'failed', id: data.id, error: String(error && error.message || error) });
    }
    return;
  }
  if (data.type === 'compile') {
    const id = data.id;
    try {
      const result = await compileAndBuild(String(data.source || ''));
      const transfer = result.ok ? [result.wasm] : [];
      self.postMessage({ type: 'compiled', id, result }, transfer);
    } catch (error) {
      self.postMessage({
        type: 'compiled',
        id,
        result: { ok: false, stage: 'engine', error: String(error && error.message || error) },
      });
    }
  }
};
