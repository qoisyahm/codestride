/* CodeStride recap card renderer — Strava-style minimal sticker. Runs inside the webview. */
(function () {
  'use strict';

  const vscode = typeof acquireVsCodeApi === 'function'
    ? acquireVsCodeApi()
    : { postMessage: (m) => (window.__sent = (window.__sent || []).concat([m])), getState: () => null, setState: () => {} };

  const W = 1080;
  const FONT = "'Inter', 'Segoe UI', 'SF Pro Display', 'Helvetica Neue', Arial, sans-serif";
  const ORANGE = '#ff5a1f';

  const LANGS = {
    javascript: ['JavaScript', '#f1e05a'], javascriptreact: ['JSX', '#f1e05a'], typescript: ['TypeScript', '#3178c6'],
    typescriptreact: ['TSX', '#3178c6'], python: ['Python', '#3572A5'], java: ['Java', '#b07219'], kotlin: ['Kotlin', '#A97BFF'],
    dart: ['Dart', '#00B4AB'], go: ['Go', '#00ADD8'], rust: ['Rust', '#dea584'], c: ['C', '#8a8a8a'], cpp: ['C++', '#f34b7d'],
    csharp: ['C#', '#178600'], php: ['PHP', '#4F5D95'], ruby: ['Ruby', '#CC342D'], swift: ['Swift', '#F05138'],
    html: ['HTML', '#e34c26'], css: ['CSS', '#663399'], scss: ['SCSS', '#c6538c'], less: ['Less', '#1d365d'],
    vue: ['Vue', '#41b883'], svelte: ['Svelte', '#ff3e00'], json: ['JSON', '#9aa0a6'], jsonc: ['JSON', '#9aa0a6'],
    markdown: ['Markdown', '#4a8bd6'], yaml: ['YAML', '#cb171e'], sql: ['SQL', '#e38c00'], shellscript: ['Shell', '#89e051'],
    powershell: ['PowerShell', '#2b6cb0'], dockerfile: ['Docker', '#2496ed'], lua: ['Lua', '#4a4ad8'], r: ['R', '#198CE7'],
    xml: ['XML', '#0060ac'], prisma: ['Prisma', '#5a67d8'], blade: ['Blade', '#f7523f'], plaintext: ['Text', '#9aa0a6'],
    astro: ['Astro', '#ff5a03'], elixir: ['Elixir', '#6e4a7e'], haskell: ['Haskell', '#5e5086'], scala: ['Scala', '#c22d40'],
    zig: ['Zig', '#ec915c'], toml: ['TOML', '#9c4221'], jupyter: ['Jupyter', '#DA5B0B'],
  };
  const FALLBACK = ['#4ecdc4', '#ffd93d', '#6c5ce7', '#ff6b6b', '#45aaf2', '#a8e6cf'];

  const $ = (id) => document.getElementById(id);
  const canvas = $('card');
  const ctx = canvas.getContext('2d');

  const TOGGLES = ['showLines', 'showPace', 'showTime', 'showErrors', 'showChart', 'showLangs', 'showMeta'];
  const saved = vscode.getState() || {};
  const ui = Object.assign({
    bg: 'black', ink: 'light', format: 'story',
    showLines: true, showPace: true, showTime: true, showErrors: true, showChart: true, showLangs: true, showMeta: false,
  }, saved);
  let rec = null;
  let displayName = '';

  // ---------------- formatting ----------------
  const nf = (n) => Math.round(n).toLocaleString('en-US');
  function stravaTime(ms) {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s % 60}s`;
    return `${s}s`;
  }
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const hhmm = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const day = (t) => { const d = new Date(t); return `${DAY[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`; };

  function languages(r) {
    const entries = Object.entries(r.languages || {});
    const byMs = entries.reduce((a, [, v]) => a + v.ms, 0) > 0;
    const merged = [];
    for (const [id, v] of entries) {
      const meta = LANGS[id] || [id.charAt(0).toUpperCase() + id.slice(1), null];
      const val = byMs ? v.ms : v.lines;
      if (val <= 0) continue;
      const ex = merged.find((x) => x.name === meta[0]);
      if (ex) ex.value += val; else merged.push({ name: meta[0], color: meta[1], value: val });
    }
    const total = merged.reduce((a, l) => a + l.value, 0);
    merged.sort((a, b) => b.value - a.value);
    let fb = 0;
    merged.forEach((l) => { l.pct = (l.value / total) * 100; if (!l.color) l.color = FALLBACK[fb++ % FALLBACK.length]; });
    return merged;
  }

  // ---------------- palette ----------------
  function palette() {
    const dark = ui.bg === 'white' || (ui.bg === 'transparent' && ui.ink === 'dark');
    return {
      fill: ui.bg === 'black' ? '#000000' : ui.bg === 'white' ? '#ffffff' : null,
      text: dark ? '#0b0b0b' : '#ffffff',
      label: dark ? 'rgba(11,11,11,0.72)' : 'rgba(255,255,255,0.86)',
      track: dark ? 'rgba(11,11,11,0.12)' : 'rgba(255,255,255,0.18)',
      shadow: ui.bg === 'transparent' ? (dark ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.55)') : null,
    };
  }

  // ---------------- primitives ----------------
  function font(size, weight) { ctx.font = `${weight || 600} ${size}px ${FONT}`; }
  function center(str, y, size, weight, color, spacing) {
    font(size, weight);
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing || 0}px`;
    ctx.fillText(str, W / 2, y);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }
  /** Big value with a smaller unit after it, centered as one unit. */
  function valueWithUnit(value, unit, y, size, color, unitColor) {
    font(size, 800);
    const vw = ctx.measureText(value).width;
    const us = Math.round(size * 0.5);
    font(us, 700);
    const uw = unit ? ctx.measureText(unit).width + 14 : 0;
    const x = W / 2 - (vw + uw) / 2;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    font(size, 800);
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
    if (unit) { font(us, 700); ctx.fillStyle = unitColor; ctx.fillText(unit, x + vw + 14, y); }
  }

  function smooth(arr, passes) {
    let a = arr.length ? arr.slice() : [0, 0];
    if (a.length === 1) a = [a[0], a[0]];
    const rad = Math.max(1, Math.round(a.length / 40));
    for (let p = 0; p < passes; p++) {
      a = a.map((_, i) => {
        let s = 0; let n = 0;
        for (let j = i - rad; j <= i + rad; j++) if (j >= 0 && j < a.length) { s += a[j]; n++; }
        return s / n;
      });
    }
    return a;
  }

  // ---------------- blocks ----------------
  // Each block: { h, draw(y) }. Sizes are for a 1080px wide canvas.
  function statBlock(label, value, unit, P, extra) {
    return {
      h: 168,
      draw: (y) => {
        center(label, y + 40, 40, 500, P.label);
        valueWithUnit(value, unit, y + 40 + 108, 112, P.text, extra || P.text);
      },
    };
  }

  function chartBlock(r, P) {
    const w = 640;
    const h = 330;
    return {
      h,
      draw: (y) => {
        const series = smooth(r.timeline || [], 2);
        const max = Math.max(...series);
        const x0 = (W - w) / 2;
        const pts = series.map((v, i) => [x0 + (i / (series.length - 1)) * w, y + h - 20 - (max > 0 ? (v / max) : 0.5) * (h - 40)]);
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 0; i < pts.length - 1; i++) {
          const p0 = pts[i - 1] || pts[i];
          const p1 = pts[i];
          const p2 = pts[i + 1];
          const p3 = pts[i + 2] || p2;
          ctx.bezierCurveTo(
            p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6,
            p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6,
            p2[0], p2[1]
          );
        }
        ctx.strokeStyle = ORANGE;
        ctx.lineWidth = 11;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      },
    };
  }

  function langsBlock(langs, P, maxN) {
    let list = langs.slice(0, maxN);
    if (langs.length > maxN) {
      list = langs.slice(0, maxN - 1);
      const rest = langs.slice(maxN - 1).reduce((a, l) => a + l.pct, 0);
      list.push({ name: 'Other', color: P.label, pct: rest });
    }
    const n = list.length;
    const d = n <= 3 ? 170 : n === 4 ? 150 : 130; // donut diameter
    const colW = Math.min(250, (W - 120) / n);
    return {
      h: d + 74,
      draw: (y) => {
        list.forEach((l, i) => {
          const cx = W / 2 + (i - (n - 1) / 2) * colW;
          const cy = y + d / 2;
          const rOuter = d / 2;
          const thick = d * 0.15;
          const rMid = rOuter - thick / 2;
          ctx.lineCap = 'butt';
          ctx.lineWidth = thick;
          ctx.strokeStyle = P.track;
          ctx.beginPath(); ctx.arc(cx, cy, rMid, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = l.color;
          ctx.lineCap = l.pct > 99.5 ? 'butt' : 'round';
          ctx.beginPath();
          ctx.arc(cx, cy, rMid, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * Math.min(l.pct, 99.99)) / 100);
          ctx.stroke();
          const pct = l.pct >= 10 || l.pct === 0 ? `${Math.round(l.pct)}%` : `${l.pct.toFixed(1)}%`;
          font(Math.round(d * 0.2), 800);
          ctx.fillStyle = P.text;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(pct, cx, cy + 2);
          ctx.textBaseline = 'alphabetic';
          let size = 32;
          font(size, 600);
          while (ctx.measureText(l.name).width > colW - 16 && size > 20) { size -= 2; font(size, 600); }
          ctx.fillStyle = P.text;
          ctx.fillText(l.name, cx, y + d + 52);
        });
      },
    };
  }

  function logoBlock(P) {
    return {
      h: 70,
      draw: (y) => {
        const base = y + 56;
        font(58, 900);
        const word = 'CODESTRIDE';
        if ('letterSpacing' in ctx) ctx.letterSpacing = '2px';
        const ww = ctx.measureText(word).width;
        const markW = 60;
        const gap = 16;
        const x = W / 2 - (markW + gap + ww) / 2;
        // mark: two stacked chevrons ("stride")
        ctx.lineWidth = 9;
        ctx.lineJoin = 'miter';
        ctx.lineCap = 'butt';
        ctx.strokeStyle = ORANGE;
        ctx.beginPath(); ctx.moveTo(x + 2, base - 2); ctx.lineTo(x + 22, base - 44); ctx.lineTo(x + 42, base - 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x + 24, base - 2); ctx.lineTo(x + 40, base - 32); ctx.lineTo(x + 58, base - 2); ctx.stroke();
        ctx.fillStyle = P.text;
        ctx.textAlign = 'left';
        ctx.save();
        ctx.transform(1, 0, -0.12, 1, 0, 0); // slight italic like a sports wordmark
        ctx.fillText(word, x + markW + gap + base * 0.12, base);
        ctx.restore();
        if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      },
    };
  }

  function metaBlock(r, P) {
    const where = [displayName, r.workspace].filter(Boolean).join('  ·  ');
    return {
      h: where ? 96 : 50,
      draw: (y) => {
        center(`${day(r.startedAt)}  ·  ${hhmm(r.startedAt)}–${hhmm(r.endedAt)}`, y + 36, 32, 600, P.label);
        if (where) center(where, y + 84, 32, 600, P.label);
      },
    };
  }

  // ---------------- render ----------------
  function render() {
    if (!rec) { canvas.width = W; canvas.height = 600; ctx.clearRect(0, 0, W, 600); return; }
    const P = palette();
    const r = rec;
    const langs = languages(r);
    const hours = r.elapsedMs / 3600000;
    const pace = hours > 0.01 ? r.linesAdded / hours : 0;

    const blocks = [];
    const gaps = [];
    const add = (b, gapBefore) => { blocks.push(b); gaps.push(blocks.length === 1 ? 0 : gapBefore); };
    if (ui.showMeta) add(metaBlock(r, P), 0);
    if (ui.showLines) add(statBlock('Lines of Code', nf(r.linesAdded), '', P), 44);
    if (ui.showPace) add(statBlock('Pace', nf(pace), 'lines/hr', P, P.label), 44);
    if (ui.showTime) add(statBlock('Time', stravaTime(r.elapsedMs), '', P), 44);
    if (ui.showErrors) add(statBlock('Errors', nf(r.errorsSeen), `${nf(r.errorsFixed)} fixed`, P, P.label), 44);
    if (ui.showChart) add(chartBlock(r, P), 70);
    if (ui.showLangs && langs.length) add(langsBlock(langs, P, ui.format === 'post' ? 4 : 5), 70);
    add(logoBlock(P), 80);

    const content = blocks.reduce((a, b) => a + b.h, 0) + gaps.reduce((a, g) => a + g, 0);
    const pad = 90;
    const H = ui.format === 'story' ? 1920 : ui.format === 'post' ? 1350 : Math.ceil(content + pad * 2);
    canvas.width = W;
    canvas.height = H;
    ctx.clearRect(0, 0, W, H);
    if (P.fill) { ctx.fillStyle = P.fill; ctx.fillRect(0, 0, W, H); }

    // scale down if it doesn't fit (e.g. 4:5 with everything on)
    const avail = H - pad * 2;
    const scale = Math.min(1, avail / content);
    const top = (H - content * scale) / 2;
    ctx.save();
    ctx.translate(W / 2, top);
    ctx.scale(scale, scale);
    ctx.translate(-W / 2, 0);
    if (P.shadow) { ctx.shadowColor = P.shadow; ctx.shadowBlur = 18; ctx.shadowOffsetY = 2; }
    let y = 0;
    blocks.forEach((b, i) => { y += gaps[i]; b.draw(y); y += b.h; });
    ctx.restore();
  }

  // ---------------- UI ----------------
  function persist() { vscode.setState(ui); }
  function msg(t) { $('msg').textContent = t || ''; }

  function syncControls() {
    $('format').value = ui.format;
    TOGGLES.forEach((k) => { $(k).checked = !!ui[k]; });
    document.querySelectorAll('#bg button').forEach((b) => b.classList.toggle('on', b.dataset.v === ui.bg));
    document.querySelectorAll('#ink button').forEach((b) => b.classList.toggle('on', b.dataset.v === ui.ink));
    $('ink').classList.toggle('disabled', ui.bg !== 'transparent');
  }

  function fileName() {
    const t = new Date(rec ? rec.startedAt : Date.now());
    const p = (n) => String(n).padStart(2, '0');
    return `codestride-${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}-${p(t.getHours())}${p(t.getMinutes())}-${ui.bg}.png`;
  }

  function bind() {
    syncControls();
    document.querySelectorAll('#bg button').forEach((b) => b.addEventListener('click', () => { ui.bg = b.dataset.v; persist(); syncControls(); render(); }));
    document.querySelectorAll('#ink button').forEach((b) => b.addEventListener('click', () => { ui.ink = b.dataset.v; persist(); syncControls(); render(); }));
    $('format').addEventListener('change', (e) => { ui.format = e.target.value; persist(); render(); });
    TOGGLES.forEach((k) => $(k).addEventListener('change', (e) => { ui[k] = e.target.checked; persist(); render(); }));
    $('recording').addEventListener('change', (e) => vscode.postMessage({ type: 'select', id: e.target.value }));
    $('save').addEventListener('click', () => vscode.postMessage({ type: 'save', dataUrl: canvas.toDataURL('image/png'), name: fileName() }));
    $('phone').addEventListener('click', () => {
      msg('Starting local share…');
      vscode.postMessage({ type: 'phone', dataUrl: canvas.toDataURL('image/png'), transparent: ui.bg === 'transparent' });
    });
    $('copy').addEventListener('click', () => canvas.toBlob(async (blob) => {
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); msg('Copied — paste it anywhere.'); }
      catch (_) { msg('Clipboard is blocked here — use Save PNG or Send to phone.'); }
    }, 'image/png'));
    if (navigator.canShare) {
      $('share').hidden = false;
      $('share').addEventListener('click', () => canvas.toBlob(async (blob) => {
        const file = new File([blob], fileName(), { type: 'image/png' });
        try {
          if (!navigator.canShare({ files: [file] })) throw new Error('no');
          await navigator.share({ files: [file] });
        } catch (_) { msg('Sharing isn’t available here — use Send to phone.'); }
      }, 'image/png'));
    }
  }

  function fillRecordings(list, selectedId) {
    const sel = $('recording');
    sel.innerHTML = '';
    if (!list.length) {
      const o = document.createElement('option');
      o.textContent = 'No recordings yet';
      sel.appendChild(o);
      return;
    }
    list.forEach((r) => {
      const o = document.createElement('option');
      o.value = r.id;
      o.textContent = `${r.live ? '● LIVE  ' : ''}${day(r.startedAt)} ${hhmm(r.startedAt)} · ${stravaTime(r.elapsedMs)} · ${nf(r.linesAdded)} lines`;
      if (r.id === selectedId) o.selected = true;
      sel.appendChild(o);
    });
  }

  window.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type === 'data') {
      rec = m.selected;
      displayName = m.displayName || '';
      fillRecordings(m.recordings || [], rec && rec.id);
      if (!rec) msg('Click “Record” in the status bar to start your first session.');
      else if (rec.live) msg(rec.paused ? 'Paused — this is a live preview.' : 'Recording — this is a live preview.');
      else msg('');
      const go = () => render();
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(go); else go();
    } else if (m.type === 'qr') {
      $('qr').src = `data:image/svg+xml;base64,${btoa(m.qr)}`;
      $('qrurl').textContent = m.url;
      $('qrbox').hidden = false;
      msg('Link works for 10 minutes. Phone must be on the same Wi-Fi.');
    } else if (m.type === 'error') {
      msg(m.text);
    }
  });

  bind();
  window.__render = render;
  window.__ui = ui;
  vscode.postMessage({ type: 'ready' });
})();
