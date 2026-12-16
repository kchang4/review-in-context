// A tiny headless-Chrome driver over the DevTools protocol (no dependencies). Node 22 provides WebSocket.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CANDIDATES = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
export const chromePath = CANDIDATES.find((p) => fs.existsSync(p)) || null;

// Chrome's helpers hold its stderr pipe open, so a Chrome that is not killed as a whole group keeps the test run from exiting.
function killGroup(chrome) {
  try { process.kill(-chrome.pid, 'SIGKILL'); } catch { try { chrome.kill('SIGKILL'); } catch { /* already gone */ } }
  try { chrome.stderr.destroy(); chrome.unref(); } catch { /* ignore */ }
}

// Start Chrome and wait for its DevTools port. A Chrome that does not start in time is killed and tried once more.
async function launch(profile, width, height) {
  for (let attempt = 1; ; attempt++) {
    const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--disable-gpu', '--hide-scrollbars', `--window-size=${width},${height}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
    try {
      const port = await new Promise((resolve, reject) => {
        let buf = ''; const t = setTimeout(() => reject(new Error('Chrome did not start')), 20000);
        chrome.stderr.on('data', (d) => { buf += d; const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(buf); if (m) { clearTimeout(t); resolve(m[1]); } });
        chrome.on('exit', () => { clearTimeout(t); reject(new Error('Chrome exited: ' + buf.slice(-300))); });
      });
      return { chrome, port };
    } catch (e) { killGroup(chrome); if (attempt >= 2) throw e; }
  }
}

export async function openPage(url, { width = 1440, height = 900 } = {}) {
  if (!chromePath) throw new Error('no Chrome found (set CHROME)');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rcc-chrome-'));
  const { chrome, port } = await launch(profile, width, height);
  let ws = null;
  const close = async () => {
    try { if (ws) ws.close(); } catch { /* ignore */ }
    killGroup(chrome);
    fs.rmSync(profile, { recursive: true, force: true });
  };
  try {
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0; const waiting = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.enable');
    await send('Page.navigate', { url });
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.result && r.result.exceptionDetails) throw new Error('page error: ' + JSON.stringify(r.result.exceptionDetails.exception || r.result.exceptionDetails).slice(0, 400));
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    const waitFor = async (expression, ms = 8000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) { try { if (await evalJs('!!(' + expression + ')')) return true; } catch { /* page still loading */ } await new Promise((r) => setTimeout(r, 80)); }
      throw new Error('timed out waiting for: ' + expression);
    };
    return {
      evalJs, waitFor, close,
      screenshot: async (file) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(r.result.data, 'base64')); return file; },
      text: (sel) => evalJs(`(document.querySelector(${JSON.stringify(sel)})||{}).innerText||''`),
      count: (sel) => evalJs(`document.querySelectorAll(${JSON.stringify(sel)}).length`),
      click: (sel, i = 0) => evalJs(`(document.querySelectorAll(${JSON.stringify(sel)})[${i}]).click(), true`),
    };
  } catch (e) { await close(); throw e; }
}
