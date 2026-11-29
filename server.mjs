import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { LabEngine } from './engine.mjs';

const PUBLIC_DIRECTORY = fileURLToPath(new URL('./public/', import.meta.url));
const ASSETS = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/i18n.js', ['i18n.js', 'text/javascript; charset=utf-8']]
]);

async function readJson(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) {
    const error = new Error('Content-Type: application/json is required.');
    error.status = 415;
    throw error;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16384) { const error = new Error('Request body is too large.'); error.status = 413; throw error; }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

export async function startServer({ port = 8787, host = '127.0.0.1', engine = new LabEngine() } = {}) {
  await engine.start();
  let mutation = Promise.resolve();
  const mutate = action => {
    const next = mutation.then(action);
    mutation = next.catch(() => {});
    return next;
  };
  const server = http.createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cache-Control', 'no-store');
    const json = (status, value) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify(value));
    };
    try {
      const address = server.address();
      const allowedHosts = new Set([`127.0.0.1:${address.port}`, `localhost:${address.port}`]);
      if (!allowedHosts.has(request.headers.host)) return json(403, { error: 'Use the local server address.' });
      const url = new URL(request.url, `http://127.0.0.1:${address.port}`);
      if (request.method === 'POST') {
        const origin = request.headers.origin;
        if (origin && ![...allowedHosts].some(value => origin === `http://${value}`)) return json(403, { error: 'Cross-origin changes are not allowed.' });
        const body = await readJson(request);
        if (url.pathname === '/api/config') return json(200, await mutate(() => engine.configure(body)));
        if (url.pathname === '/api/reset') return json(200, await mutate(() => engine.reset()));
        if (url.pathname === '/api/input') return json(200, engine.input(body));
        return json(404, { error: 'API route not found.' });
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'Method not allowed.' });
      if (url.pathname === '/api/state') return json(200, engine.snapshot());
      if (url.pathname === '/health') return json(200, { ok: true, mode: engine.config.mode });
      if (url.pathname === '/api/export.csv') {
        response.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="packet-lab-${engine.config.mode}.csv"`
        });
        return response.end(engine.exportCsv());
      }
      if (url.pathname === '/favicon.ico') { response.writeHead(204); return response.end(); }
      const asset = ASSETS.get(url.pathname);
      if (!asset) return json(404, { error: 'Page not found.' });
      response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'");
      const content = await readFile(path.join(PUBLIC_DIRECTORY, asset[0]));
      response.writeHead(200, { 'Content-Type': asset[1] });
      response.end(request.method === 'HEAD' ? undefined : content);
    } catch (error) {
      if (!response.headersSent) json(error.status ?? (error instanceof TypeError || error instanceof RangeError || error instanceof SyntaxError ? 400 : 500), { error: error.message });
      else response.end();
    }
  });
  server.requestTimeout = 10000;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, resolve);
    });
  } catch (error) { await engine.close(); throw error; }
  const localUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    server, engine, url: localUrl,
    async close() {
      await mutation;
      await engine.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const portIndex = process.argv.indexOf('--port');
  const port = portIndex >= 0 ? Number(process.argv[portIndex + 1]) : Number(process.env.PORT || 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('Port must be an integer between 0 and 65535.');
    process.exitCode = 1;
  } else {
    try {
      const app = await startServer({ port });
      console.log(`Packet Lab is ready at ${app.url}`);
      console.log('Local-only actual TCP/UDP sockets. Press Ctrl+C to stop.');
      let stopping = false;
      const stop = async () => { if (stopping) return; stopping = true; await app.close(); };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
    } catch (error) { console.error(`Cannot start Packet Lab: ${error.message}`); process.exitCode = 1; }
  }
}
