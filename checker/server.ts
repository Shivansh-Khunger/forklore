// Standalone HTTP service that checks generated interactives in headless Chromium.
// Deployed in a container on Render so the Next.js app can run on Vercel without a browser.
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { interactivePage, type Made } from '../src/lib/interactive';
import { BrowserError, hasChrome, tryOutInBrowser } from '../src/server/browser';

const DEFAULT_MAX_BODY = 512 * 1024;
const DEFAULT_MAX_QUEUE = 16;

type Runner = (html: string, opts: { signal?: AbortSignal }) => Promise<string[]>;
export type CheckerOptions = {
  secret: string;
  maxConcurrent?: number;
  maxQueue?: number;
  maxBodyBytes?: number;
  run?: Runner;
  checkChrome?: () => Promise<boolean>;
};

const digest = (s: string) => createHash('sha256').update(s).digest();
const authorized = (req: IncomingMessage, secret: string) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return false;
  const given = header.slice(7);
  if (!given) return false;
  return timingSafeEqual(digest(given), digest(secret));
};

const sendJson = (res: ServerResponse, status: number, body: object) => {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

const isMade = (v: unknown): v is Made => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  if (typeof o.code !== 'string' || !o.code.trim()) return false;
  if (!o.words || typeof o.words !== 'object' || Array.isArray(o.words)) return false;
  return Object.values(o.words).every(x => typeof x === 'string');
};

const readBody = (req: IncomingMessage, maxBytes: number) =>
  new Promise<Buffer>((ok, no) => {
    const chunks: Buffer[] = [];
    let total = 0, done = false;
    const fail = (err: BrowserError) => { if (!done) { done = true; no(err); } };
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) { req.destroy(); return fail(new BrowserError(413, 'Interactive payload is too large.')); }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!done) { done = true; ok(Buffer.concat(chunks)); } });
    req.on('error', err => fail(new BrowserError(400, err.message)));
  });

export function createCheckerServer(opts: CheckerOptions) {
  if (!opts.secret) throw Error('TRYOUT_SECRET must be set.');
  const maxConcurrent = Math.max(1, opts.maxConcurrent ?? 1);
  const maxQueue = Math.max(1, opts.maxQueue ?? DEFAULT_MAX_QUEUE);
  const maxBodyBytes = opts.maxBodyBytes ?? DEFAULT_MAX_BODY;
  const run = opts.run ?? tryOutInBrowser;
  const checkChrome = opts.checkChrome ?? hasChrome;

  let active = 0;
  type Waiter = { start: () => void; cancel: () => void };
  const waiting: Waiter[] = [];

  const acquire = (signal: AbortSignal) => new Promise<void>((ok, no) => {
    if (signal.aborted) return no(new BrowserError(499, 'The interactive check was cancelled.'));
    if (active < maxConcurrent) { active++; return ok(); }
    if (waiting.length >= maxQueue) return no(new BrowserError(429, 'Checker is busy. Please try again.'));
    const waiter: Waiter = {
      start: () => { signal.removeEventListener('abort', onAbort); active++; ok(); },
      cancel: () => { no(new BrowserError(499, 'The interactive check was cancelled.')); },
    };
    const onAbort = () => {
      const idx = waiting.indexOf(waiter);
      if (idx >= 0) { waiting.splice(idx, 1); waiter.cancel(); }
    };
    signal.addEventListener('abort', onAbort, { once: true });
    waiting.push(waiter);
  });
  const release = () => {
    active--;
    const next = waiting.shift();
    if (next) next.start();
  };

  return createServer(async (req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (req.method === 'GET' && path === '/health') {
      const chrome = await checkChrome();
      return sendJson(res, chrome ? 200 : 503, { ok: chrome, chrome, active, queued: waiting.length });
    }
    if (req.method !== 'POST' || path !== '/check') return sendJson(res, 404, { error: 'Not found.' });
    if (!authorized(req, opts.secret)) return sendJson(res, 401, { error: 'Unauthorized.' });
    if (Number(req.headers['content-length']) > maxBodyBytes) return sendJson(res, 413, { error: 'Interactive payload is too large.' });

    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });

    let acquired = false;
    try {
      const raw = await readBody(req, maxBodyBytes);
      let parsed: unknown;
      try { parsed = JSON.parse(raw.toString('utf8')); } catch { return sendJson(res, 400, { error: 'Invalid JSON body.' }); }
      if (!isMade(parsed)) return sendJson(res, 400, { error: 'Expected { words: Record<string, string>, code: string }.' });
      await acquire(abort.signal);
      acquired = true;
      const problems = await run(interactivePage({ words: parsed.words, code: parsed.code }), { signal: abort.signal });
      sendJson(res, 200, { problems });
    } catch (e) {
      if (e instanceof BrowserError) {
        if (e.status === 499) return;
        return sendJson(res, e.status, { error: e.message });
      }
      console.error('checker:', e);
      sendJson(res, 500, { error: 'Interactive check failed.' });
    } finally {
      if (acquired) release();
    }
  });
}

if (import.meta.main) {
  const secret = process.env.TRYOUT_SECRET ?? '';
  if (!secret) {
    console.error('TRYOUT_SECRET is required to start the interactive checker.');
    process.exit(1);
  }
  const port = Number(process.env.PORT) || 4181;
  const host = process.env.HOST || '0.0.0.0';
  const maxConcurrent = Number(process.env.MAX_CONCURRENT_CHECKS) || 1;
  const server = createCheckerServer({ secret, maxConcurrent });
  server.listen(port, host, () => {
    console.log(`forklore-checker listening on http://${host}:${port} (maxConcurrent=${maxConcurrent})`);
  });
  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
