// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// webcompiler Java — the front end.
// This file only draws and listens. Everything about compiling and running
// Java lives behind engine/index.js, which exposes init / run / feed / eof /
// stop / dispose and reports output, diagnostics and input requests back here.
import { JavaEngine } from '../engine/index.js';
import { createEditor } from './editor.bundle.js';

const $ = id => document.getElementById(id);
const els = {
  runBtn: $('runBtn'), runLabel: $('runLabel'), stopBtn: $('stopBtn'),
  duration: $('duration'), output: $('output'), bootNote: $('bootNote'), bootMsg: $('bootMsg'),
  themeToggle: $('themeToggle'), snippetSelect: $('snippetSelect'), cursorPos: $('cursorPos'),
  stdinArea: $('stdinArea'), inputBar: $('inputBar'), stdinInput: $('stdinInput'), eofBtn: $('eofBtn'),
  diagList: $('diagList'), diagCount: $('diagCount'),
};

/* Live input needs SharedArrayBuffer, which needs a cross-origin isolated page.
   Without the two headers the stdin tab is the program's whole input. */
const ISOLATED = self.crossOriginIsolated === true && typeof SharedArrayBuffer === 'function';

const EXAMPLES = {
  hello: `public class Main {
    public static void main(String[] args) {
        System.out.println("Hello, Java on WebAssembly!");
        for (int i = 1; i <= 3; i++) {
            System.out.println("line " + i);
        }
    }
}
`,
  records: `record Point(int x, int y) {
    Point plus(Point other) {
        return new Point(x + other.x, y + other.y);
    }

    double length() {
        return Math.sqrt(x * x + y * y);
    }
}

sealed interface Shape permits Circle, Square {}
record Circle(double radius) implements Shape {}
record Square(double side) implements Shape {}

public class Main {
    static double area(Shape shape) {
        return switch (shape) {
            case Circle c -> Math.PI * c.radius() * c.radius();
            case Square s -> s.side() * s.side();
        };
    }

    public static void main(String[] args) {
        Point a = new Point(3, 4);
        System.out.println(a + " length " + a.length());
        System.out.println(a.plus(new Point(1, 1)));

        Shape[] shapes = { new Circle(2), new Square(3) };
        for (Shape shape : shapes) {
            System.out.printf("%-8s %.3f%n", shape.getClass().getSimpleName(), area(shape));
        }
    }
}
`,
  collections: `import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;

public class Main {
    public static void main(String[] args) {
        List<String> words = new ArrayList<>(List.of("pear", "fig", "banana", "kiwi", "apple"));

        Map<Integer, List<String>> byLength = new TreeMap<>(
                words.stream().collect(Collectors.groupingBy(String::length)));
        for (Map.Entry<Integer, List<String>> entry : byLength.entrySet()) {
            System.out.println(entry.getKey() + " letters: " + entry.getValue());
        }

        String joined = words.stream()
                .sorted(Comparator.naturalOrder())
                .map(String::toUpperCase)
                .collect(Collectors.joining(", "));
        System.out.println("sorted: " + joined);

        int total = words.stream().mapToInt(String::length).sum();
        System.out.println("total letters: " + total);
    }
}
`,
  input: `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner in = new Scanner(System.in);

        System.out.print("Your name? ");
        String name = in.next();

        System.out.print("How many lines to count? ");
        int count = in.nextInt();

        System.out.println("Hello, " + name + "!");
        for (int i = 1; i <= count; i++) {
            System.out.println("  " + i);
        }
        System.out.println("Done.");
    }
}
`,
  error: `public class Main {
    static int third(int[] values) {
        return values[2];
    }

    public static void main(String[] args) {
        int[] values = { 10, 20 };
        System.out.println("about to read index 2 of a 2 element array");
        System.out.println(third(values));
    }
}
`,
};

const DOC_KEY = 'wc-doc-java';
const STDIN_KEY = 'wc-stdin-java';

/* ---------------- theme ---------------- */
const rootEl = document.documentElement;
let dark = localStorage.getItem('wc-theme') !== 'light';
function applyTheme() {
  rootEl.dataset.theme = dark ? 'dark' : 'light';
  editor?.setDark(dark);
  localStorage.setItem('wc-theme', dark ? 'dark' : 'light');
}
els.themeToggle.addEventListener('click', () => { dark = !dark; applyTheme(); });

/* ---------------- editor ---------------- */
const editor = createEditor({
  parent: $('editor'),
  doc: localStorage.getItem(DOC_KEY) || EXAMPLES.hello,
  language: 'java',
  dark,
  onChange: text => localStorage.setItem(DOC_KEY, text),
  onCursor: ({ line, col }) => { els.cursorPos.textContent = `Ln ${line}, Col ${col}`; },
  onRun: () => runCode(),
});
applyTheme();

els.snippetSelect.addEventListener('change', () => {
  const key = els.snippetSelect.value;
  if (key && EXAMPLES[key]) editor.setDoc(EXAMPLES[key]);
  els.snippetSelect.value = '';
});

/* ---------------- panes ---------------- */
document.querySelectorAll('.ptab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.ptab').forEach(t => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + tab.dataset.pane));
  });
});
function showPane(name) {
  document.querySelector(`.ptab[data-pane="${name}"]`)?.click();
}

/* ---------------- output ---------------- */
/* The echo of a typed line belongs under the prompt that asked for it, never
   above it. The prompt is printed by the program, so when the output so far
   still ends with a newline the prompt has not reached the page yet: the echo
   is held and printed after the next piece of output, which is the prompt. */
let outEndsWithNewline = true;
let pendingEcho = null;

function appendOutput(text, cls) {
  if (pendingEcho !== null) {
    const held = pendingEcho;
    pendingEcho = null;
    rawAppend(text, cls);
    rawAppend(held, 'out-stdin');
    outEndsWithNewline = true;
    return;
  }
  rawAppend(text, cls);
  outEndsWithNewline = /\n$/.test(text);
}

function echoTypedLine(value, cls) {
  const line = value + '\n';
  if (outEndsWithNewline === false) { rawAppend(line, cls || 'out-stdin'); return; }
  pendingEcho = line;
  setTimeout(() => {
    if (pendingEcho === null) return;
    const held = pendingEcho;
    pendingEcho = null;
    rawAppend(held, cls || 'out-stdin');
    outEndsWithNewline = true;
  }, 2500);
}

function rawAppend(text, cls) {
  const span = document.createElement('span');
  if (cls) span.className = cls;
  span.textContent = text;
  els.output.appendChild(span);
  els.output.scrollTop = els.output.scrollHeight;
}
function clearOutput() { els.output.textContent = ''; pendingEcho = null; outEndsWithNewline = true; }

/* ---------------- diagnostics ---------------- */
function clearDiagnostics() {
  els.diagList.textContent = '';
  els.diagCount.textContent = '';
}

function renderDiagnostics(diagnostics, note) {
  clearDiagnostics();
  if (!diagnostics.length) {
    const empty = document.createElement('div');
    empty.className = 'diag-empty';
    empty.textContent = note || 'No diagnostics. javac is happy with this file.';
    els.diagList.appendChild(empty);
    return;
  }
  const errors = diagnostics.filter(d => d.severity === 'error').length;
  const warnings = diagnostics.filter(d => d.severity === 'warning').length;
  els.diagCount.textContent = String(diagnostics.length);
  for (const d of diagnostics) {
    const item = document.createElement('div');
    item.className = 'diag-item ' + (d.severity === 'error' ? 'error' : 'warning');
    const pos = document.createElement('span');
    pos.className = 'diag-pos';
    pos.textContent = d.line ? `${d.line}${d.column ? ':' + d.column : ''}` : (d.file || 'javac');
    const text = document.createElement('span');
    text.className = 'diag-text';
    text.textContent = d.message;
    const code = document.createElement('span');
    code.className = 'diag-code';
    code.textContent = d.type === 'teavm' ? 'TeaVM' : 'javac';
    text.appendChild(code);
    item.append(pos, text);
    if (d.line) item.addEventListener('click', () => editor.goto(d.line, d.column || 1));
    els.diagList.appendChild(item);
  }
  const summary = document.createElement('div');
  summary.className = 'grid-note';
  summary.textContent = `${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}`;
  els.diagList.appendChild(summary);
}

/* ---------------- live input ---------------- */
let liveActive = false;
function showInputBar(show) {
  if (show === liveActive && els.inputBar.hidden === !show) return;
  liveActive = show;
  els.inputBar.hidden = !show;
  if (show) els.stdinInput.focus();
}

els.inputBar.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = els.stdinInput.value;
  if (!liveActive) return;
  if (engine.feed(value + '\n')) {
    echoTypedLine(value);
    els.stdinInput.value = '';
    showInputBar(false);
  } else {
    appendOutput('# input not sent: the buffer is full or input is closed\n', 'out-warn');
  }
});

els.eofBtn.addEventListener('click', () => {
  engine.eof();
  showInputBar(false);
  appendOutput('# end of input sent\n', 'out-meta');
});

els.stdinArea.value = localStorage.getItem(STDIN_KEY) || '';
els.stdinArea.addEventListener('input', () => localStorage.setItem(STDIN_KEY, els.stdinArea.value));

/* ---------------- engine ---------------- */
let streamed = false;
const engine = new JavaEngine({
  onOutput: (text, channel) => {
    streamed = true;
    appendOutput(text, channel === 'stderr' ? 'out-stderr' : 'out-stdout');
  },
  onStatus: (status) => {
    if (!busy) return;
    if (status === 'compiling') els.runLabel.textContent = 'Compiling…';
    else if (status === 'generating') els.runLabel.textContent = 'Building…';
    else if (status === 'running') els.runLabel.textContent = 'Running…';
  },
  /* The program reached a read on System.in and its Worker is parked. */
  onInputRequest: (waiting) => {
    if (waiting) {
      if (ISOLATED) showInputBar(true);
      return;
    }
    showInputBar(false);
  },
});

let ready = false;
let busy = false;
function renderStatus() {
  els.runBtn.disabled = !ready || busy;
  els.stopBtn.disabled = !busy;
}
function setBusy(next) { busy = next; renderStatus(); }

const READS_INPUT = /\bSystem\s*\.\s*in\b|\bScanner\b|\bBufferedReader\b|\bInputStreamReader\b/;

function noteInputSupport(source) {
  if (!READS_INPUT.test(source) || ISOLATED) return;
  appendOutput(
    '# this page is not cross-origin isolated: it did not receive\n' +
    '# Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: require-corp.\n' +
    '# Without them a running program cannot pause for a line, so System.in reads end of\n' +
    '# input at once and the stdin tab below is what the program reads. The site has to\n' +
    '# send those two headers for live input.\n',
    'out-warn',
  );
}
/* An empty stdin tab on a host without isolation feeds the program end of input
   at once, and it carries on with empty answers. Stop before the run instead. */
function refuseWithoutInput() {
  appendOutput(
    '# the run was not started: this program reads input, the page is not cross-origin\n' +
    '# isolated, and the stdin tab is empty, so it would only have received end of input.\n' +
    '# Type the lines it should read into the stdin tab, or have the site send the two\n' +
    '# headers so the program can pause and ask for them instead.\n',
    'out-warn',
  );
}

function ms(value) {
  const n = Math.round(value);
  return n < 1000 ? n + ' ms' : (n / 1000).toFixed(n < 10000 ? 2 : 1) + ' s';
}

async function boot() {
  els.runLabel.textContent = 'Loading…';
  els.runBtn.classList.add('loading');
  try {
    const sizes = await engine.init();
    ready = true;
    els.runBtn.classList.remove('loading');
    els.runLabel.textContent = 'Run';
    renderStatus();
    els.bootNote.style.display = 'none';
    const total = sizes ? (sizes.sdk + sizes.classlib) : 0;
    appendOutput('# engine ready: javac 21 and TeaVM 0.17.1, both compiled to WebAssembly\n', 'out-meta');
    appendOutput(`# class libraries vendored: ${(total / 1048576).toFixed(2)} MB, loaded once\n`, 'out-meta');
    appendOutput('# Run compiles with javac, builds a WebAssembly module, then runs it. Ctrl+Enter also runs.\n\n', 'out-meta');
  } catch (error) {
    els.runBtn.classList.remove('loading');
    els.runLabel.textContent = 'Failed';
    els.runBtn.disabled = true;
    els.bootMsg.innerHTML = '<strong>Engine failed to start</strong>';
    const detail = document.createElement('div');
    detail.textContent = error.message;
    els.bootMsg.appendChild(detail);
    els.bootNote.querySelector('.spinner').style.display = 'none';
  }
}

async function runCode() {
  if (!ready || busy) {
    if (!ready) appendOutput('# the engine is still starting\n', 'out-meta');
    else appendOutput('# a program is still running: press Stop first\n', 'out-warn');
    return;
  }
  const source = editor.getDoc();
  clearOutput();
  clearDiagnostics();
  if (!ISOLATED && READS_INPUT.test(source) && !(els.stdinArea && els.stdinArea.value.trim())) {
    noteInputSupport(source);
    refuseWithoutInput();
    return;
  }
  els.duration.textContent = '';
  setBusy(true);
  showPane('output');
  const started = performance.now();
  streamed = false;
  noteInputSupport(source);
  try {
    const result = await engine.run(source, { stdin: els.stdinArea.value, live: ISOLATED });
    renderDiagnostics(result.diagnostics || []);
    if (result.status === 'compile-error') {
      const errors = (result.diagnostics || []).filter(d => d.severity === 'error');
      if (errors.length) {
        showPane('problems');
        appendOutput(`\n✗ javac found ${errors.length} error${errors.length === 1 ? '' : 's'}: see Problems\n`, 'out-err');
        const first = errors[0];
        appendOutput(`  ${first.file}:${first.line}: ${first.message}\n`, 'out-err');
      } else {
        appendOutput(`\n✗ ${result.error ? result.error.message : 'the build produced no module'}\n`, 'out-err');
        showPane('problems');
      }
    } else if (result.status === 'ok') {
      const t = result.timings || {};
      appendOutput(`\n✓ done · ${ms(result.durationMs)}\n`, 'out-ok');
      appendOutput(`# javac ${ms(t.javac || 0)} · TeaVM ${ms(t.teavm || 0)} · program ${ms(t.program || 0)}\n`, 'out-meta');
    } else if (result.status === 'timeout') {
      appendOutput(`\n⏱ ${result.error.message}\n`, 'out-warn');
    } else if (result.status === 'stopped') {
      appendOutput(`\n# stopped\n`, 'out-meta');
    } else {
      appendOutput(`\n✗ ${result.error ? result.error.message : 'the program stopped'}\n`, 'out-err');
      if (result.error && result.error.detail) appendOutput(`# ${result.error.detail}\n`, 'out-meta');
    }
    if (result.truncated) appendOutput('# output was truncated at the engine limit\n', 'out-meta');
    els.duration.textContent = `${Math.round(performance.now() - started)} ms`;
  } catch (error) {
    appendOutput(`\n[engine] ${error.message}\n`, 'out-warn');
  } finally {
    showInputBar(false);
    setBusy(false);
    els.runLabel.textContent = ready ? 'Run' : els.runLabel.textContent;
  }
}

els.runBtn.addEventListener('click', runCode);

els.stopBtn.addEventListener('click', async () => {
  appendOutput('\n# stopping — the program Worker is replaced\n', 'out-meta');
  engine.eof();
  showInputBar(false);
  const ok = await engine.stop();
  ready = ok;
  els.runLabel.textContent = ok ? 'Run' : 'Failed';
  renderStatus();
});

boot();
