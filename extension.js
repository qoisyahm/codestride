'use strict';
const vscode = require('vscode');
const os = require('os');
const path = require('path');
const { Recorder } = require('./src/tracker');
const phone = require('./src/phone');

let rec;
let mainItem;
let pauseItem;
let stopItem;
let clock;
let panel;
let panelSelected = null;
let lastCtx = null;

function hms(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

function refreshStatus() {
  if (lastCtx !== rec.recording) {
    lastCtx = rec.recording;
    vscode.commands.executeCommand('setContext', 'codestride.recording', lastCtx);
  }
  const show = vscode.workspace.getConfiguration('codestride').get('showStatusBar', true);
  if (!show) { [mainItem, pauseItem, stopItem].forEach((i) => i.hide()); return; }
  if (!rec.recording) {
    mainItem.text = '$(record) Record';
    mainItem.tooltip = 'CodeStride: start recording a coding session';
    mainItem.command = 'codestride.startRecording';
    mainItem.backgroundColor = undefined;
    mainItem.show();
    pauseItem.hide();
    stopItem.hide();
    return;
  }
  const r = rec.r;
  const icon = r.paused ? '$(debug-pause)' : '$(circle-large-filled)';
  mainItem.text = `${icon} ${hms(rec.elapsed())}  $(code) ${r.linesAdded}  $(error) ${r.errorsSeen}`;
  mainItem.tooltip = r.paused ? 'CodeStride: paused — click to see the live card' : 'CodeStride: recording — click to see the live card';
  mainItem.command = 'codestride.showRecap';
  mainItem.backgroundColor = r.paused ? new vscode.ThemeColor('statusBarItem.warningBackground') : new vscode.ThemeColor('statusBarItem.errorBackground');
  pauseItem.text = r.paused ? '$(debug-start)' : '$(debug-pause)';
  pauseItem.tooltip = r.paused ? 'Resume recording' : 'Pause recording';
  pauseItem.command = r.paused ? 'codestride.resumeRecording' : 'codestride.pauseRecording';
  stopItem.text = '$(debug-stop)';
  stopItem.tooltip = 'Stop recording & show recap';
  stopItem.command = 'codestride.stopRecording';
  [mainItem, pauseItem, stopItem].forEach((i) => i.show());
}

function nonce() {
  let t = '';
  const c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) t += c.charAt(Math.floor(Math.random() * c.length));
  return t;
}

function webviewHtml(webview, extUri) {
  const media = (f) => webview.asWebviewUri(vscode.Uri.joinPath(extUri, 'media', f));
  const n = nonce();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data: blob:; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; script-src 'nonce-${n}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${media('recap.css')}">
<title>CodeStride</title>
</head>
<body>
  <div class="app">
    <aside class="controls">
      <h1>CodeStride</h1>
      <label>Recording <select id="recording"></select></label>
      <div class="seg" id="bg" role="group" aria-label="Background">
        <button data-v="black">Black</button><button data-v="white">White</button><button data-v="transparent">Transparent</button>
      </div>
      <div class="seg" id="ink" role="group" aria-label="Text color">
        <button data-v="light">White text</button><button data-v="dark">Black text</button>
      </div>
      <label>Size
        <select id="format">
          <option value="story">Story 9:16 (1080×1920)</option>
          <option value="post">Feed 4:5 (1080×1350)</option>
          <option value="fit">Sticker (fit to content)</option>
        </select>
      </label>
      <fieldset>
        <legend>Show</legend>
        <label class="check"><input id="showLines" type="checkbox"> Lines</label>
        <label class="check"><input id="showPace" type="checkbox"> Pace</label>
        <label class="check"><input id="showTime" type="checkbox"> Time</label>
        <label class="check"><input id="showErrors" type="checkbox"> Errors</label>
        <label class="check"><input id="showChart" type="checkbox"> Chart</label>
        <label class="check"><input id="showLangs" type="checkbox"> Languages</label>
        <label class="check"><input id="showMeta" type="checkbox"> Date &amp; project</label>
      </fieldset>
      <div class="buttons">
        <button id="phone" class="primary">Send to phone (QR)</button>
        <button id="share" hidden>Share…</button>
        <button id="copy">Copy image</button>
        <button id="save">Save PNG</button>
      </div>
      <div id="qrbox" class="qrbox" hidden>
        <img id="qr" alt="QR code">
        <p>Scan with your phone (same Wi-Fi), then share to your story.</p>
        <code id="qrurl"></code>
      </div>
      <p id="msg" class="msg"></p>
    </aside>
    <main class="preview"><canvas id="card"></canvas></main>
  </div>
  <script nonce="${n}" src="${media('recap.js')}"></script>
</body>
</html>`;
}

function postData() {
  if (!panel) return;
  panel.webview.postMessage({ type: 'data', ...rec.panelData(panelSelected) });
}

function openRecap(context, selectId) {
  if (selectId !== undefined) panelSelected = selectId;
  if (panel) {
    panel.reveal(vscode.ViewColumn.Active);
    postData();
    return;
  }
  panel = vscode.window.createWebviewPanel('codestrideRecap', 'CodeStride', vscode.ViewColumn.Active, {
    enableScripts: true,
    retainContextWhenHidden: true,
    localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
  });
  panel.iconPath = new vscode.ThemeIcon('record');
  panel.webview.html = webviewHtml(panel.webview, context.extensionUri);
  panel.onDidDispose(() => { panel = undefined; });
  panel.webview.onDidReceiveMessage(async (msg) => {
    try {
      if (msg.type === 'ready') postData();
      else if (msg.type === 'select') { panelSelected = msg.id; postData(); }
      else if (msg.type === 'save') await savePng(msg.dataUrl, msg.name);
      else if (msg.type === 'phone') {
        const res = await phone.share(toBuffer(msg.dataUrl), !!msg.transparent);
        panel.webview.postMessage({ type: 'qr', ...res });
      }
    } catch (err) {
      panel && panel.webview.postMessage({ type: 'error', text: String(err && err.message ? err.message : err) });
    }
  });
}

function toBuffer(dataUrl) {
  return Buffer.from(String(dataUrl).replace(/^data:image\/png;base64,/, ''), 'base64');
}

async function savePng(dataUrl, name) {
  const target = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.file(path.join(os.homedir(), 'Downloads', name || 'codestride.png')),
    filters: { 'PNG image': ['png'] },
    saveLabel: 'Save recap',
  });
  if (!target) return;
  await vscode.workspace.fs.writeFile(target, toBuffer(dataUrl));
  const pick = await vscode.window.showInformationMessage(`Saved ${path.basename(target.fsPath)}`, 'Open', 'Show in folder');
  if (pick === 'Open') vscode.env.openExternal(target);
  if (pick === 'Show in folder') vscode.commands.executeCommand('revealFileInOS', target);
}

function activate(context) {
  rec = new Recorder(context);

  mainItem = vscode.window.createStatusBarItem('codestride.main', vscode.StatusBarAlignment.Left, 100);
  pauseItem = vscode.window.createStatusBarItem('codestride.pause', vscode.StatusBarAlignment.Left, 99);
  stopItem = vscode.window.createStatusBarItem('codestride.stop', vscode.StatusBarAlignment.Left, 98);
  [mainItem, pauseItem, stopItem].forEach((i) => { i.name = 'CodeStride'; context.subscriptions.push(i); });
  refreshStatus();
  let n = 0;
  clock = setInterval(() => {
    if (!rec.recording) return;
    refreshStatus();
    if (panel && panel.visible && ++n % 5 === 0) postData(); // keep the live card fresh
  }, 1000);
  context.subscriptions.push(rec.onChange(() => { refreshStatus(); if (panel) postData(); }));

  context.subscriptions.push(
    vscode.commands.registerCommand('codestride.startRecording', () => {
      if (rec.recording) { vscode.window.showInformationMessage('CodeStride is already recording.'); return; }
      rec.start();
      panelSelected = null;
    }),
    vscode.commands.registerCommand('codestride.pauseRecording', () => rec.pause()),
    vscode.commands.registerCommand('codestride.resumeRecording', () => rec.resume()),
    vscode.commands.registerCommand('codestride.stopRecording', () => {
      const s = rec.stop();
      if (!s) { vscode.window.showInformationMessage('CodeStride: nothing is recording. Click "Record" in the status bar to start.'); return; }
      openRecap(context, s.id);
    }),
    vscode.commands.registerCommand('codestride.showRecap', () => openRecap(context)),
    vscode.commands.registerCommand('codestride.discardRecording', async () => {
      if (!rec.recording) return;
      const ok = await vscode.window.showWarningMessage('Discard the current recording? Nothing will be saved.', { modal: true }, 'Discard');
      if (ok === 'Discard') rec.discard();
    }),
    vscode.commands.registerCommand('codestride.clearHistory', async () => {
      const ok = await vscode.window.showWarningMessage('Delete all saved CodeStride recordings? This cannot be undone.', { modal: true }, 'Delete');
      if (ok === 'Delete') { rec.clearHistory(); if (panel) postData(); }
    }),
    vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('codestride')) refreshStatus(); }),
    { dispose: () => { clearInterval(clock); phone.stop(); rec.dispose(); } }
  );
}

function deactivate() {
  if (rec) rec.persist(true);
  phone.stop();
}

module.exports = { activate, deactivate };
