// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · Java engine — the run side
   ----------------------------------------------------------------------------
   One Worker per Run, thrown away afterwards. That is what makes Stop work: a
   compiled Java loop cannot be interrupted from inside, so the page terminates
   this Worker and the next Run gets a fresh instance.

   Three host hooks are supplied to the module:
     putcharStdout / putcharStderr  one character at a time, batched here
     readByte                       System.in, one byte at a time

   readByte is where input is asked for during the run. If the visitor typed
   lines into the stdin tab, those bytes are served first. Otherwise the Worker
   posts an input request, which is what opens the bar in the page, and parks
   on Atomics.wait until a line arrives in the shared ring buffer.
   ========================================================================== */

import { load } from './runtime/compiler.wasm-runtime.js';

const OUTPUT_LIMIT = 131072;

let stdout = '';
let stderr = '';
let sent = 0;
let truncated = false;

let preloaded = new Uint8Array(0);
let preloadedPos = 0;
let ctrl = null;
let data = null;
let cap = 0;
let readPos = 0;
let eofSent = false;

function flush() {
  if (stdout) {
    self.postMessage({ type: 'out', channel: 'stdout', text: stdout });
    stdout = '';
  }
  if (stderr) {
    self.postMessage({ type: 'out', channel: 'stderr', text: stderr });
    stderr = '';
  }
}

function account(text) {
  if (truncated) return false;
  sent += text.length;
  if (sent > OUTPUT_LIMIT) {
    truncated = true;
    return false;
  }
  return true;
}

function writeStdout(ch) {
  const text = String.fromCharCode(ch);
  if (!account(text)) return;
  stdout += text;
  if (stdout.length >= 4096) {
    self.postMessage({ type: 'out', channel: 'stdout', text: stdout });
    stdout = '';
  }
}

function writeStderr(ch) {
  const text = String.fromCharCode(ch);
  if (!account(text)) return;
  stderr += text;
  if (stderr.length >= 4096) {
    self.postMessage({ type: 'out', channel: 'stderr', text: stderr });
    stderr = '';
  }
}

/* One byte of program input, or -1 at end of input. */
function readByte() {
  if (preloadedPos < preloaded.length) {
    return preloaded[preloadedPos++];
  }
  if (!ctrl) {
    return -1;
  }
  let asked = false;
  for (;;) {
    const write = Atomics.load(ctrl, 1);
    if (readPos < write) {
      const byte = data[readPos % cap];
      readPos++;
      return byte;
    }
    if (Atomics.load(ctrl, 2)) {
      return -1;
    }
    if (!asked) {
      flush();
      self.postMessage({ type: 'input' });
      asked = true;
    }
    Atomics.wait(ctrl, 1, write, 30000);
  }
}

function explain(error) {
  const raw = String(error && error.message || error || 'the program stopped');
  if (/Maximum call stack size exceeded/i.test(raw)) {
    return {
      message: 'the program ran out of stack (too much recursion)',
      detail: 'TeaVM raises a JavaScript stack overflow here instead of java.lang.StackOverflowError.',
    };
  }
  if (error instanceof WebAssembly.RuntimeError) {
    return { message: 'the program hit a WebAssembly trap: ' + raw, detail: '' };
  }
  return { message: raw, detail: '' };
}

self.onmessage = async (event) => {
  const message = event.data || {};
  if (message.type !== 'run') return;
  preloaded = message.stdin ? new TextEncoder().encode(String(message.stdin)) : new Uint8Array(0);
  preloadedPos = 0;
  ctrl = message.sab ? new Int32Array(message.sab, 0, 4) : null;
  data = message.sab ? new Uint8Array(message.sab, 16) : null;
  cap = data ? data.byteLength : 0;
  readPos = 0;
  eofSent = false;

  let app;
  try {
    app = await load(new Uint8Array(message.wasm), {
      installImports(imports) {
        const console_ = imports.teavmConsole;
        if (console_) {
          console_.putcharStdout = writeStdout;
          console_.putcharStderr = writeStderr;
          console_.readByte = readByte;
        }
      },
    });
  } catch (error) {
    self.postMessage({ type: 'exit', ok: false, message: 'the module failed to start: ' + String(error && error.message || error), detail: '' });
    return;
  }

  try {
    app.exports.main([]);
    flush();
    self.postMessage({ type: 'exit', ok: true, truncated });
  } catch (error) {
    flush();
    const explained = explain(error);
    self.postMessage({ type: 'exit', ok: false, message: explained.message, detail: explained.detail, truncated });
  }
};
