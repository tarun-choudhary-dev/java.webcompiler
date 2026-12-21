// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · Java engine
   ----------------------------------------------------------------------------
   ENGINE API — the whole surface the UI may use:

     const engine = new JavaEngine({ onOutput, onStatus, onInputRequest });
     await engine.init();
     const result = await engine.run(source, { stdin, live });
     engine.feed(text);   engine.eof();   await engine.stop();   engine.dispose();
     engine.ready, engine.busy, engine.info

   How it works: javac and TeaVM run in a compile Worker that stays alive, so
   the class library is parsed once per visit. The module TeaVM produces runs in
   a second Worker that is created for each Run and thrown away afterwards,
   which is how Stop ends a runaway program. Output streams character by
   character through the module's console imports; System.in reads through a
   blocking import parked on a shared ring buffer, so the program can pause and
   ask for a line while the page stays responsive.
   ========================================================================== */

const COMPILE_WORKER_URL = new URL('./compile-worker.js', import.meta.url);
const RUN_WORKER_URL = new URL('./run-worker.js', import.meta.url);

const COMPILE_TIMEOUT_MS = 90000;
const RUN_DEADLINE_MS = 10000;
const INPUT_IDLE_MS = 30000;

export class JavaEngine {
  #compileWorker = null;
  #runWorker = null;
  #seq = 0;
  #pending = new Map();
  #ready = false;
  #busy = false;
  #onOutput;
  #onStatus;
  #onInputRequest;
  #ring = null;
  #timer = null;
  #finish = null;
  #sizes = null;
  #waitingForInput = false;

  constructor({ onOutput, onStatus, onInputRequest } = {}) {
    this.#onOutput = onOutput;
    this.#onStatus = onStatus;
    this.#onInputRequest = onInputRequest;
  }

  get ready() { return this.#ready; }
  get busy() { return this.#busy; }
  get info() {
    return {
      engine: 'javac 21 + TeaVM 0.17.1 (teavm-javac)',
      runtime: 'Java to WebAssembly GC, no JVM',
      sizes: this.#sizes,
    };
  }

  async init() {
    this.#onStatus?.('starting');
    this.#startCompileWorker();
    const ready = await this.#request({ type: 'init' }, 60000);
    this.#sizes = ready.sizes || null;
    this.#ready = true;
    this.#onStatus?.('ready');
    return this.#sizes;
  }

  #startCompileWorker() {
    this.#compileWorker?.terminate();
    this.#compileWorker = new Worker(COMPILE_WORKER_URL, { type: 'module', name: 'webcompiler-java-compiler' });
    this.#compileWorker.onmessage = (event) => {
      const data = event.data || {};
      if (data.type === 'phase') {
        this.#onStatus?.(data.phase === 'teavm' ? 'generating' : 'compiling');
        return;
      }
      if (data.type === 'failed') {
        for (const entry of this.#pending.values()) entry.reject(new Error(data.error || 'the compiler failed to start'));
        this.#pending.clear();
        return;
      }
      if (data.type !== 'compiled' && data.type !== 'ready') return;
      const entry = this.#pending.get(data.id);
      if (!entry) return;
      this.#pending.delete(data.id);
      clearTimeout(entry.timer);
      entry.resolve(data.type === 'ready' ? data : data.result);
    };
    this.#compileWorker.onerror = (event) => {
      const error = new Error(event.message || 'the compiler Worker crashed');
      for (const entry of this.#pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(error);
      }
      this.#pending.clear();
    };
  }

  #request(message, timeoutMs) {
    const id = ++this.#seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error('the compiler did not answer in time'));
      }, timeoutMs || COMPILE_TIMEOUT_MS);
      this.#pending.set(id, { resolve, reject, timer });
      this.#compileWorker.postMessage({ ...message, id });
    });
  }

  async run(source, { stdin = '', live = false } = {}) {
    if (!this.#ready) throw new Error('engine is not ready');
    if (this.#busy) throw new Error('engine is busy');
    this.#busy = true;
    this.#waitingForInput = false;
    const started = performance.now();
    try {
      let built;
      try {
        built = await this.#request({ type: 'compile', source }, COMPILE_TIMEOUT_MS);
      } catch (error) {
        if (error && error.stopped) {
          return {
            status: 'stopped',
            durationMs: performance.now() - started,
            diagnostics: [],
            error: { message: 'stopped by the visitor', detail: '' },
          };
        }
        throw error;
      }
      const compileMs = performance.now() - started;
      if (!built || !built.ok) {
        return {
          status: 'compile-error',
          durationMs: performance.now() - started,
          stage: built && built.stage,
          diagnostics: (built && built.diagnostics) || [],
          error: built && built.error ? { message: built.error } : null,
          truncated: Boolean(built && built.truncated),
        };
      }
      this.#onStatus?.('running');
      const runResult = await this.#execute(built, stdin, live);
      return {
        status: runResult.ok ? 'ok' : (runResult.status || 'error'),
        durationMs: performance.now() - started,
        compileMs,
        timings: {
          javac: built.timings ? built.timings.javac : 0,
          teavm: built.timings ? built.timings.teavm : 0,
          program: Math.max(0, performance.now() - started - compileMs),
        },
        diagnostics: built.diagnostics || [],
        error: runResult.error || null,
        truncated: Boolean(built.truncated || runResult.truncated),
      };
    } finally {
      this.#busy = false;
      this.#ring = null;
      this.#disarm();
      this.#onStatus?.('ready');
    }
  }

  #execute(built, stdin, live) {
    return new Promise((resolve) => {
      this.#finish = resolve;
      const worker = new Worker(RUN_WORKER_URL, { type: 'module', name: 'webcompiler-java-program' });
      this.#runWorker = worker;

      let sab = null;
      if (live && typeof SharedArrayBuffer === 'function' && self.crossOriginIsolated) {
        sab = new SharedArrayBuffer(16 + 65536);
        this.#ring = ringWriter(sab);
      }

      worker.onmessage = (event) => {
        const data = event.data || {};
        if (data.type === 'out') {
          this.#onOutput?.(data.text, data.channel);
          return;
        }
        if (data.type === 'input') {
          this.#waitingForInput = true;
          this.#onInputRequest?.(true);
          this.#arm(INPUT_IDLE_MS);
          return;
        }
        if (data.type === 'exit') {
          this.#onInputRequest?.(false);
          this.#settle({
            ok: data.ok,
            status: data.ok ? 'ok' : 'error',
            error: data.ok ? null : { message: data.message, detail: data.detail },
            truncated: data.truncated,
          });
        }
      };
      worker.onerror = (event) => {
        this.#settle({
          ok: false,
          status: 'error',
          error: { message: event.message || 'the program Worker crashed', detail: '' },
        });
      };

      this.#arm(RUN_DEADLINE_MS);
      worker.postMessage({
        type: 'run',
        wasm: built.wasm,
        sab,
        stdin,
      }, [built.wasm]);
    });
  }

  #settle(result) {
    const finish = this.#finish;
    this.#finish = null;
    this.#waitingForInput = false;
    this.#disarm();
    this.#ring = null;
    if (this.#runWorker) {
      this.#runWorker.terminate();
      this.#runWorker = null;
    }
    if (finish) finish(result);
  }

  #arm(ms) {
    this.#disarm();
    this.#timer = setTimeout(() => {
      const waiting = this.#waitingForInput;
      this.#settle({
        ok: false,
        status: 'timeout',
        error: {
          message: waiting
            ? `stopped after ${Math.round(ms / 1000)} s of waiting for input`
            : `stopped after ${Math.round(ms / 1000)} s without finishing`,
          detail: 'a compiled program cannot be interrupted from inside, so its Worker is replaced',
        },
      });
    }, ms);
  }

  #disarm() {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
  }

  feed(text) {
    if (!this.#ring) return false;
    this.#arm(INPUT_IDLE_MS);
    return this.#ring.write(text);
  }

  eof() {
    this.#ring?.eof();
  }

  async stop() {
    if (this.#runWorker) {
      // A compiled program cannot be interrupted from inside: throw its Worker away.
      this.#settle({
        ok: false,
        status: 'stopped',
        error: { message: 'stopped by the visitor', detail: '' },
      });
      return this.#ready;
    }
    if (this.#busy) {
      // Stopped while javac or TeaVM was working: only a fresh Worker ends that.
      for (const entry of this.#pending.values()) {
        clearTimeout(entry.timer);
        const error = new Error('stopped');
        error.stopped = true;
        entry.reject(error);
      }
      this.#pending.clear();
      this.#ready = false;
      this.#startCompileWorker();
      try {
        await this.init();
      } catch {
        this.#ready = false;
      }
    }
    return this.#ready;
  }

  dispose() {
    this.#disarm();
    this.#runWorker?.terminate();
    this.#runWorker = null;
    this.#compileWorker?.terminate();
    this.#compileWorker = null;
    this.#ready = false;
  }
}

/* A ring of bytes the page writes and the parked Worker reads. The same shape
   as the other apps: two counters and an end-of-input flag, then the bytes. */
function ringWriter(buffer) {
  const ctrl = new Int32Array(buffer, 0, 4);
  const bytes = new Uint8Array(buffer, 16);
  const cap = bytes.byteLength;
  const encoder = new TextEncoder();
  return {
    write(text) {
      const encoded = encoder.encode(text);
      if (Atomics.load(ctrl, 2)) return false;
      const read = Atomics.load(ctrl, 0);
      const write = Atomics.load(ctrl, 1);
      if (encoded.length > cap - (write - read)) return false;
      const start = write % cap;
      const first = Math.min(encoded.length, cap - start);
      bytes.set(encoded.subarray(0, first), start);
      if (first < encoded.length) bytes.set(encoded.subarray(first), 0);
      Atomics.store(ctrl, 1, write + encoded.length);
      Atomics.notify(ctrl, 1);
      return true;
    },
    eof() {
      Atomics.store(ctrl, 2, 1);
      Atomics.notify(ctrl, 1);
    },
  };
}
