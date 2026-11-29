import { spawn } from 'node:child_process';
import { startServer } from './server.mjs';

const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check');
const noBrowser = checkOnly || args.has('--no-browser');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function launch() {
  let lastError;
  for (const port of [8787, 8788, 8789, 0]) {
    try { return await startServer({ port }); }
    catch (error) {
      lastError = error;
      if (error.code !== 'EADDRINUSE') throw error;
    }
  }
  throw lastError;
}

function openBrowser(url) {
  if (process.platform !== 'win32') return;
  // The URL is the loopback address returned by our own HTTP server.
  // No shell interpolation or external service is involved.
  const opener = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
    detached: true, stdio: 'ignore', windowsHide: true
  });
  opener.on('error', () => {
    console.log('Please open the local address printed above in your browser.');
  });
  opener.unref();
}

let app;
try {
  app = await launch();
  console.log('');
  console.log('======================================================');
  console.log('  PACKET LAB - TCP / UDP CLASSROOM DEMO');
  console.log('======================================================');
  console.log(`  OPEN: ${app.url}`);
  console.log('  Windows x64 portable / no installation / offline');
  console.log('  Keep this window open while using the app.');
  console.log('  Press Ctrl+C or close this window to stop.');
  console.log('======================================================');
  console.log('');

  if (checkOnly) {
    const deadline = Date.now() + 5000;
    let state;
    do {
      await sleep(100);
      state = app.engine.snapshot();
    } while ((state.tcp.received < 5 || state.udp.received < 5) && Date.now() < deadline);
    if (state.tcp.received < 5 || state.udp.received < 5 || state.tcp.missing !== 0) {
      throw new Error('Actual TCP/UDP baseline check did not pass.');
    }
    const response = await fetch(app.url);
    if (!response.ok || !(await response.text()).includes('Packet Lab')) {
      throw new Error('The local browser interface did not respond correctly.');
    }
    console.log(`CHECK PASSED: actual TCP ${state.tcp.received}, actual UDP ${state.udp.received}, TCP sequence gaps ${state.tcp.missing}`);
    console.log(`Runtime: ${process.version} / ${process.platform} / ${process.arch}`);
    await app.close();
    app = null;
  } else {
    if (!noBrowser) openBrowser(app.url);
    let stopping = false;
    const stop = async () => {
      if (stopping) return;
      stopping = true;
      await app.close();
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  }
} catch (error) {
  if (app) await app.close().catch(() => {});
  console.error(`Cannot start Packet Lab: ${error.message}`);
  console.error('Extract the WHOLE ZIP and run START.cmd from the extracted folder.');
  process.exitCode = 1;
}
