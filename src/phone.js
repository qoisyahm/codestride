'use strict';
/**
 * "Send to phone": serves the recap PNG on your local Wi-Fi for a few minutes and
 * returns a QR code. Scan it with your phone, save/share the image, post it to your story.
 */
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const QRCode = require('./vendor/qrcode');
const QRErrorCorrectLevel = require('./vendor/qrcode/QRErrorCorrectLevel');

const LIFETIME_MS = 10 * 60000;
let server = null;
let timer = null;

function lanAddresses() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(nets)) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal || a.address.startsWith('169.254.')) continue;
      const virtual = /vethernet|docker|vmnet|virtualbox|vbox|wsl|hyper-v|tailscale|zerotier|utun|br-|veth/i.test(name);
      const privateNet = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
      out.push({ address: a.address, score: (privateNet ? 2 : 0) + (virtual ? -3 : 0) + (a.address.startsWith('192.168.') ? 1 : 0) });
    }
  }
  return out.sort((x, y) => y.score - x.score).map((x) => x.address);
}

function qrSvg(text) {
  const qr = new QRCode(-1, QRErrorCorrectLevel.M);
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const q = 4; // quiet zone
  let path = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c + q} ${r + q}h1v1h-1z`;
  }
  const s = n + q * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" shape-rendering="crispEdges"><rect width="${s}" height="${s}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

function page(imgPath, transparent) {
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CodeStride</title><style>
body{margin:0;background:#000;color:#fff;font-family:-apple-system,system-ui,sans-serif;text-align:center;padding:20px}
img{max-width:100%;max-height:70vh;border-radius:12px;${transparent ? 'background:repeating-conic-gradient(#333 0 25%,#222 0 50%) 0 0/24px 24px;' : ''}}
a,button{display:block;margin:14px auto 0;max-width:320px;padding:14px;border-radius:999px;border:0;background:#ff5a1f;color:#fff;font-size:16px;font-weight:700;text-decoration:none}
p{opacity:.75;font-size:14px;line-height:1.5}
</style></head><body>
<img id="img" src="${imgPath}" alt="CodeStride recap">
<button id="share" hidden>Bagikan ke Story</button>
<a href="${imgPath}" download="codestride.png">Simpan gambar</a>
<p>Atau <b>tekan lama</b> gambarnya &rarr; Simpan / Bagikan, lalu buka Instagram / TikTok &rarr; Story &rarr; pilih dari galeri.</p>
<script>
const b=document.getElementById('share');
if(navigator.canShare){fetch('${imgPath}').then(r=>r.blob()).then(bl=>{const f=new File([bl],'codestride.png',{type:'image/png'});
if(navigator.canShare({files:[f]})){b.hidden=false;b.onclick=()=>navigator.share({files:[f]}).catch(()=>{});}});}
</script></body></html>`;
}

function stop() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (server) server.close();
  server = null;
}

/** @returns {Promise<{url:string, qr:string, expiresAt:number, others:string[]}>} */
function share(pngBuffer, transparent) {
  stop();
  const addrs = lanAddresses();
  if (!addrs.length) return Promise.reject(new Error('No Wi-Fi / LAN connection found. Connect your laptop and phone to the same network.'));
  const token = crypto.randomBytes(8).toString('hex');
  const imgPath = `/${token}/codestride.png`;
  server = http.createServer((req, res) => {
    const url = (req.url || '').split('?')[0];
    if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
    if (url === `/${token}` || url === `/${token}/`) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(page(imgPath, transparent));
    } else if (url === imgPath) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': pngBuffer.length, 'Cache-Control': 'no-store' });
      res.end(pngBuffer);
    } else {
      res.writeHead(404); res.end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', (err) => { stop(); reject(err); });
    server.listen(0, '0.0.0.0', () => {
      const port = server.address().port;
      const urls = addrs.map((a) => `http://${a}:${port}/${token}`);
      timer = setTimeout(stop, LIFETIME_MS);
      resolve({ url: urls[0], others: urls.slice(1), qr: qrSvg(urls[0]), expiresAt: Date.now() + LIFETIME_MS });
    });
  });
}

module.exports = { share, stop, qrSvg };
