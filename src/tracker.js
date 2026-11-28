'use strict';
const vscode = require('vscode');

const TICK_MS = 5000;
const PERSIST_EVERY_MS = 15000;
const CLOSED_GAP_MS = 2 * 60000; // editor was closed this long while recording → treat as paused
const CURRENT_KEY = 'codestride.recording';
const HISTORY_KEY = 'codestride.recordings';
const MAX_HISTORY = 200;
const MAX_TIMELINE_MIN = 24 * 60;
const TRACKED_SCHEMES = new Set(['file', 'untitled', 'vscode-remote', 'vscode-vfs', 'vscode-notebook-cell']);

function cfg() {
  const c = vscode.workspace.getConfiguration('codestride');
  return {
    idleMs: Math.max(1, c.get('idleThresholdMinutes', 5)) * 60000,
    errorPersistMs: Math.max(0, c.get('errorMinPersistSeconds', 3)) * 1000,
    ignored: new Set(c.get('ignoredLanguages', [])),
  };
}

function countNewlines(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

function codeStr(code) {
  if (code === undefined || code === null) return '';
  if (typeof code === 'object') return String(code.value);
  return String(code);
}

function downsample(arr, max) {
  if (arr.length <= max) return arr.slice();
  const out = new Array(max).fill(0);
  const step = arr.length / max;
  for (let i = 0; i < arr.length; i++) out[Math.min(max - 1, Math.floor(i / step))] += arr[i];
  return out;
}

function newRecording(now) {
  return {
    version: 2,
    id: String(now),
    startedAt: now,
    paused: false,
    pauseStartedAt: null,
    pausedMs: 0,
    lastBeat: now,
    lastActivity: now,
    activeMs: 0,
    linesAdded: 0,
    linesDeleted: 0,
    chars: 0,
    edits: 0,
    saves: 0,
    files: [],
    languages: {}, // id -> { ms, lines }
    errorsSeen: 0,
    errorsFixed: 0,
    warningsSeen: 0,
    peakErrors: 0,
    terminalRuns: 0,
    failedRuns: 0,
    debugSessions: 0,
    timeline: [], // edits per minute of recording time
    workspace: vscode.workspace.name || 'No folder',
  };
}

/** Recording time = wall clock from Record to Stop, minus pauses. */
function elapsedMs(r, now = Date.now()) {
  if (!r) return 0;
  const pausedNow = r.paused && r.pauseStartedAt ? now - r.pauseStartedAt : 0;
  return Math.max(0, now - r.startedAt - r.pausedMs - pausedNow);
}

class Recorder {
  /** @param {vscode.ExtensionContext} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.listeners = new Set();
    this.disposables = [];
    this.focused = vscode.window.state.focused;
    this.lastTick = Date.now();
    this.lastPersist = 0;
    this.resetErrorState();

    this.r = this.restore();
    if (this.r) this.seedBaseline();
    this.subscribe();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  // ---------- state ----------
  restore() {
    const r = this.ctx.workspaceState.get(CURRENT_KEY);
    if (!r || r.version !== 2) return null;
    const now = Date.now();
    if (!r.paused && now - r.lastBeat > CLOSED_GAP_MS) r.pausedMs += now - r.lastBeat; // don't count time the editor was closed
    r.lastBeat = now;
    this.fileSet = new Set(r.files);
    return r;
  }

  resetErrorState() {
    this.fileSet = new Set();
    this.baseline = new Set();
    this.pending = new Map();
    this.confirmed = new Map();
    this.currentErrors = new Map();
    this.seenWarnings = new Set();
  }

  /** Errors that already exist when recording starts don't count as "hit". */
  seedBaseline() {
    for (const [uri, diags] of vscode.languages.getDiagnostics()) {
      const set = new Set();
      for (const d of diags) {
        if (d.severity !== vscode.DiagnosticSeverity.Error) continue;
        const k = this.key(uri, d);
        this.baseline.add(k);
        set.add(k);
      }
      this.currentErrors.set(uri.toString(), set);
    }
  }

  get recording() { return !!this.r; }
  get paused() { return !!(this.r && this.r.paused); }
  get live() { return !!(this.r && !this.r.paused); }

  start() {
    if (this.r) return;
    const now = Date.now();
    this.resetErrorState();
    this.r = newRecording(now);
    this.seedBaseline();
    this.lastTick = now;
    this.persist(true);
    this.emit();
  }

  pause() {
    if (!this.r || this.r.paused) return;
    this.r.paused = true;
    this.r.pauseStartedAt = Date.now();
    this.persist(true);
    this.emit();
  }

  resume() {
    if (!this.r || !this.r.paused) return;
    const now = Date.now();
    this.r.pausedMs += now - (this.r.pauseStartedAt || now);
    this.r.paused = false;
    this.r.pauseStartedAt = null;
    this.r.lastActivity = now;
    this.lastTick = now;
    this.persist(true);
    this.emit();
  }

  /** Stop and save. Returns the summary (or null if nothing was recording). */
  stop() {
    if (!this.r) return null;
    if (this.r.paused) this.resume();
    const s = this.summarize(this.r, Date.now());
    const hist = this.history();
    hist.push(s);
    while (hist.length > MAX_HISTORY) hist.shift();
    this.ctx.globalState.update(HISTORY_KEY, hist);
    this.r = null;
    this.resetErrorState();
    this.ctx.workspaceState.update(CURRENT_KEY, undefined);
    this.emit();
    return s;
  }

  discard() {
    this.r = null;
    this.resetErrorState();
    this.ctx.workspaceState.update(CURRENT_KEY, undefined);
    this.emit();
  }

  // ---------- events ----------
  subscribe() {
    const d = this.disposables;
    d.push(vscode.workspace.onDidChangeTextDocument((e) => this.onEdit(e)));
    d.push(vscode.workspace.onDidSaveTextDocument((doc) => {
      if (this.live && this.trackable(doc)) { this.touch(); this.r.saves++; }
    }));
    const touchIf = (doc) => { if (this.live && this.trackable(doc)) this.touch(); };
    d.push(vscode.window.onDidChangeTextEditorSelection((e) => touchIf(e.textEditor.document)));
    d.push(vscode.window.onDidChangeTextEditorVisibleRanges((e) => touchIf(e.textEditor.document)));
    d.push(vscode.window.onDidChangeActiveTextEditor((ed) => ed && touchIf(ed.document)));
    d.push(vscode.window.onDidChangeWindowState((st) => {
      this.focused = st.focused;
      if (st.focused) this.lastTick = Date.now();
    }));
    d.push(vscode.languages.onDidChangeDiagnostics((e) => this.onDiagnostics(e)));
    d.push(vscode.debug.onDidStartDebugSession(() => { if (this.live) this.r.debugSessions++; }));
    if (typeof vscode.window.onDidEndTerminalShellExecution === 'function') {
      d.push(vscode.window.onDidEndTerminalShellExecution((e) => {
        if (!this.live) return;
        this.r.terminalRuns++;
        if (typeof e.exitCode === 'number' && e.exitCode !== 0) this.r.failedRuns++;
      }));
    }
  }

  trackable(doc) {
    if (!doc || !TRACKED_SCHEMES.has(doc.uri.scheme)) return false;
    return !cfg().ignored.has(doc.languageId);
  }

  key(uri, d) {
    return `${uri.toString()}|${d.source || ''}|${codeStr(d.code)}|${d.message}`;
  }

  lang(id) {
    if (!this.r.languages[id]) this.r.languages[id] = { ms: 0, lines: 0 };
    return this.r.languages[id];
  }

  touch(now = Date.now()) { this.r.lastActivity = now; }

  onEdit(e) {
    if (!this.live) return;
    const doc = e.document;
    if (!this.trackable(doc) || e.contentChanges.length === 0) return;
    const now = Date.now();
    this.touch(now);
    let added = 0;
    let removed = 0;
    let chars = 0;
    for (const ch of e.contentChanges) {
      added += countNewlines(ch.text);
      removed += ch.range.end.line - ch.range.start.line;
      chars += ch.text.length;
    }
    this.lang(doc.languageId).lines += added;
    this.r.linesAdded += added;
    this.r.linesDeleted += removed;
    this.r.chars += chars;
    this.r.edits++;

    const idx = Math.min(MAX_TIMELINE_MIN - 1, Math.floor(elapsedMs(this.r, now) / 60000));
    const t = this.r.timeline;
    while (t.length <= idx) t.push(0);
    t[idx] += 1;

    const u = doc.uri.toString();
    if (!this.fileSet.has(u)) { this.fileSet.add(u); this.r.files.push(u); }
  }

  onDiagnostics(e) {
    const now = Date.now();
    for (const uri of e.uris) {
      if (!TRACKED_SCHEMES.has(uri.scheme)) continue;
      const u = uri.toString();
      const edited = this.fileSet.has(u);
      const errs = new Set();
      for (const d of vscode.languages.getDiagnostics(uri)) {
        const k = this.key(uri, d);
        if (d.severity === vscode.DiagnosticSeverity.Error) errs.add(k);
        else if (this.live && edited && d.severity === vscode.DiagnosticSeverity.Warning && !this.seenWarnings.has(k)) {
          this.seenWarnings.add(k);
          this.r.warningsSeen++;
        }
      }
      for (const k of errs) {
        if (this.baseline.has(k) || this.confirmed.has(k) || this.pending.has(k)) continue;
        if (!this.live || !edited) this.baseline.add(k); // not caused by you (yet)
        else this.pending.set(k, now);
      }
      const prev = this.currentErrors.get(u) || new Set();
      for (const k of prev) {
        if (errs.has(k)) continue;
        if (this.live && this.confirmed.has(k)) {
          this.confirmed.delete(k);
          this.r.errorsFixed++;
        } else if (this.live && edited && this.baseline.has(k)) {
          this.baseline.delete(k);
          this.r.errorsFixed++; // fixed something that was already broken
        }
        this.pending.delete(k);
      }
      this.currentErrors.set(u, errs);
    }
  }

  tick() {
    const now = Date.now();
    const dt = Math.min(now - this.lastTick, TICK_MS * 3);
    this.lastTick = now;
    if (!this.r) return;
    this.r.lastBeat = now;
    if (this.live) {
      const c = cfg();
      if (this.focused && now - this.r.lastActivity <= c.idleMs) {
        this.r.activeMs += dt;
        const ed = vscode.window.activeTextEditor;
        if (ed && this.trackable(ed.document)) this.lang(ed.document.languageId).ms += dt;
      }
      for (const [k, t] of this.pending) {
        if (now - t < c.errorPersistMs) continue;
        this.pending.delete(k);
        this.confirmed.set(k, true);
        this.r.errorsSeen++;
      }
      if (this.confirmed.size > this.r.peakErrors) this.r.peakErrors = this.confirmed.size;
    }
    this.persist();
  }

  persist(force = false) {
    const now = Date.now();
    if (!force && now - this.lastPersist < PERSIST_EVERY_MS) return;
    this.lastPersist = now;
    this.ctx.workspaceState.update(CURRENT_KEY, this.r || undefined);
  }

  onChange(fn) {
    this.listeners.add(fn);
    return { dispose: () => this.listeners.delete(fn) };
  }

  emit() { for (const fn of this.listeners) { try { fn(); } catch (_) { /* ignore */ } } }

  dispose() {
    clearInterval(this.timer);
    this.persist(true);
    this.disposables.forEach((x) => x.dispose());
  }

  // ---------- read side ----------
  elapsed() { return elapsedMs(this.r); }

  summarize(r, now) {
    return {
      id: r.id,
      startedAt: r.startedAt,
      endedAt: now,
      elapsedMs: elapsedMs(r, now),
      activeMs: r.activeMs,
      linesAdded: r.linesAdded,
      linesDeleted: r.linesDeleted,
      chars: r.chars,
      edits: r.edits,
      saves: r.saves,
      files: r.files.length,
      languages: r.languages,
      errorsSeen: r.errorsSeen,
      errorsFixed: r.errorsFixed,
      warningsSeen: r.warningsSeen,
      peakErrors: r.peakErrors,
      terminalRuns: r.terminalRuns,
      failedRuns: r.failedRuns,
      debugSessions: r.debugSessions,
      timeline: downsample(r.timeline, 180),
      workspace: r.workspace,
    };
  }

  liveSummary() {
    return this.r ? { ...this.summarize(this.r, Date.now()), live: true, paused: this.r.paused } : null;
  }

  history() { return (this.ctx.globalState.get(HISTORY_KEY) || []).slice(); }

  clearHistory() { this.ctx.globalState.update(HISTORY_KEY, []); }

  /** Everything the recap panel needs: a list to pick from + the selected recording. */
  panelData(selectedId) {
    const hist = this.history().reverse();
    const live = this.liveSummary();
    const list = live ? [live, ...hist] : hist;
    const sel = list.find((x) => x.id === selectedId) || list[0] || null;
    return {
      recordings: list.slice(0, 30).map((x) => ({
        id: x.id, startedAt: x.startedAt, elapsedMs: x.elapsedMs, linesAdded: x.linesAdded, workspace: x.workspace, live: !!x.live,
      })),
      selected: sel,
      displayName: vscode.workspace.getConfiguration('codestride').get('displayName', ''),
    };
  }
}

module.exports = { Recorder, elapsedMs };
