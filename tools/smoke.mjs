// Launches the built app (Windows: WebView2), waits for the first screen and
// checks it rendered without errors. Needs `npm run package` first.
// Usage: node tools/smoke.mjs [executable]
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const exe = process.argv[2] || fileURLToPath(new URL('../src-tauri/target/release/arcjournal.exe', import.meta.url));
// A free port, so the check never attaches to another browser's debugger.
const port = await new Promise((resolve) => {
  const srv = createServer().listen(0, '127.0.0.1', () => { const { port: p } = srv.address(); srv.close(() => resolve(p)); });
});

const child = spawn(exe, [], {
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (d) => { log += d; });
child.stderr.on('data', (d) => { log += d; });

function evaluate(ws, expression) {
  return new Promise((resolve) => {
    const id = Math.floor(Math.random() * 1e9);
    const onMessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id === id) { ws.removeEventListener('message', onMessage); resolve(msg.result?.result?.value); }
    };
    ws.addEventListener('message', onMessage);
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
  });
}

let ok = false;
try {
  let page;
  for (let i = 0; i < 40 && !page; i++) {
    await sleep(500);
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      page = targets.find((t) => t.type === 'page' && /tauri\.localhost/.test(t.url));
    } catch { /* not up yet */ }
  }
  if (!page) throw new Error('No window appeared');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let text = '';
  for (let i = 0; i < 30 && !/Sign in with Arcnode|Unlock|Lock your journal/.test(text); i++) {
    await sleep(500);
    text = (await evaluate(ws, 'document.body.innerText')) || '';
  }
  const info = await evaluate(ws, `JSON.stringify({
    url: location.href,
    csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || null,
    bridge: Object.keys(window.arcjournal || {}),
    node: typeof require,
    font: getComputedStyle(document.body).fontFamily,
  })`);
  console.log(info);
  console.log(text.slice(0, 400));
  ok = /Sign in with Arcnode/.test(text) && JSON.parse(info).node === 'undefined';
  ws.close();
} catch (err) {
  console.error(err.message);
} finally {
  child.kill();
}
const errors = log.split('\n').filter((l) => /Uncaught|ERR_|Refused|Error/i.test(l) && !/GPU|gpu_|DevTools|Autofill/.test(l));
if (errors.length) console.log('Console:\n' + errors.slice(0, 20).join('\n'));
console.log(ok ? 'SMOKE OK' : 'SMOKE FAILED');
process.exit(ok ? 0 : 1);
