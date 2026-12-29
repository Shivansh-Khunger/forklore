import { afterEach, mock, test } from 'bun:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createCheckerServer } from '../checker/server';

await mock.module('server-only', () => ({}));
const { tryOut } = await import('@/server/tryout');
const { hasChrome } = await import('@/server/browser');

const sample = { words: { goal: 'Test', start: 'Go', showing: 'Show', done: 'Done' }, code: 'F.define({ rounds: [] });' };
const servers: ReturnType<typeof createCheckerServer>[] = [];
const start = async (opts: Parameters<typeof createCheckerServer>[0]) => {
  const s = createCheckerServer(opts);
  servers.push(s);
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

afterEach(async () => {
  delete process.env.TRYOUT_URL;
  delete process.env.TRYOUT_SECRET;
  delete process.env.TRYOUT_TIMEOUT_MS;
  delete process.env.VERCEL;
  for (const s of servers.splice(0)) {
    s.close();
    s.closeAllConnections();
  }
});

test('checker health, auth, validation, and payload limits', async () => {
  let seenHtml = '';
  const url = await start({
    secret: 'top-secret',
    checkChrome: async () => true,
    run: async html => { seenHtml = html; return ['round 0: sample problem']; },
  });

  const h = await fetch(`${url}/health`);
  assert.equal(h.status, 200);
  assert.deepEqual(await h.json(), { ok: true, chrome: true, active: 0, queued: 0 });

  assert.equal((await fetch(`${url}/nope`)).status, 404);
  assert.equal((await fetch(`${url}/check`, { method: 'POST', body: JSON.stringify(sample) })).status, 401);
  assert.equal((await fetch(`${url}/check`, { method: 'POST', headers: { authorization: 'Bearer wrong' }, body: JSON.stringify(sample) })).status, 401);
  assert.equal((await fetch(`${url}/check`, { method: 'POST', headers: { authorization: 'Bearer top-secret' }, body: '{bad' })).status, 400);
  assert.equal((await fetch(`${url}/check`, { method: 'POST', headers: { authorization: 'Bearer top-secret' }, body: JSON.stringify({ words: { a: 1 }, code: 'x' }) })).status, 400);
  assert.equal((await fetch(`${url}/check`, { method: 'POST', headers: { authorization: 'Bearer top-secret' }, body: JSON.stringify({ words: {}, code: '  ' }) })).status, 400);

  const big = await fetch(`${url}/check`, {
    method: 'POST',
    headers: { authorization: 'Bearer top-secret', 'content-type': 'application/json' },
    body: JSON.stringify({ words: {}, code: 'x'.repeat(600 * 1024) }),
  });
  assert.equal(big.status, 413);

  const ok = await fetch(`${url}/check`, {
    method: 'POST',
    headers: { authorization: 'Bearer top-secret', 'content-type': 'application/json' },
    body: JSON.stringify(sample),
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { problems: ['round 0: sample problem'] });
  assert.ok(seenHtml.includes('forklore-interactive'), 'renders through frame.html');
  assert.ok(seenHtml.includes(sample.code), 'embeds interactive code');
});

test('checker reports unhealthy when chrome is missing and gates concurrency', async () => {
  let active = 0, peak = 0;
  const url = await start({
    secret: 's',
    maxConcurrent: 1,
    checkChrome: async () => false,
    run: async () => {
      active++;
      peak = Math.max(peak, active);
      await Bun.sleep(40);
      active--;
      return [];
    },
  });

  assert.equal((await fetch(`${url}/health`)).status, 503);
  const req = () => fetch(`${url}/check`, {
    method: 'POST',
    headers: { authorization: 'Bearer s', 'content-type': 'application/json' },
    body: JSON.stringify(sample),
  });
  const rs = await Promise.all([req(), req(), req()]);
  assert.ok(rs.every(r => r.status === 200));
  assert.equal(peak, 1, 'never exceeds maxConcurrent');
});

test('checker rejects overflow when queue is full', async () => {
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const url = await start({
    secret: 's',
    maxConcurrent: 1,
    maxQueue: 1,
    run: async () => { await gate; return []; },
  });
  const req = () => fetch(`${url}/check`, {
    method: 'POST',
    headers: { authorization: 'Bearer s', 'content-type': 'application/json' },
    body: JSON.stringify(sample),
  });
  const p1 = req(), p2 = req();
  await Bun.sleep(25);
  const p3 = await req();
  assert.equal(p3.status, 429);
  release();
  assert.equal((await p1).status, 200);
  assert.equal((await p2).status, 200);
});

test('tryOut routes to remote checker when TRYOUT_URL is set and refuses local fallback on Vercel', async () => {
  process.env.VERCEL = '1';
  await assert.rejects(() => tryOut(sample), /TRYOUT_URL/);
  delete process.env.VERCEL;

  const url = await start({
    secret: 'shared-secret',
    run: async () => [],
  });
  process.env.TRYOUT_URL = `${url}/`;
  await assert.rejects(() => tryOut(sample), /TRYOUT_SECRET/);

  process.env.TRYOUT_SECRET = 'wrong-secret';
  await assert.rejects(() => tryOut(sample), /Unauthorized/);

  process.env.TRYOUT_SECRET = 'shared-secret';
  assert.deepEqual(await tryOut(sample), []);
});

test.skipIf(!await hasChrome())('a real browser accepts word keys as text and names the line that crashed', async () => {
  const words = { goal: 'Tap the box', start: 'Go', start2: 'Again', showing: 'Watch', done: 'Done', box: 'The box', no: 'Not yet', yes: 'Right' };
  const code = (demo: string) => `let on, box;
F.define({
  rounds: [{}, {}],
  start() { on = false; box = F.add(F.svg(100, 'box'), 'rect', { x: 10, y: 10, width: 80, height: 60 }); F.tap(box, 'box', () => { on = true; }); },
  intro() { F.say('showing'); },
  state: () => ({ on }), check: () => ({ solved: on, say: F.t(on ? 'yes' : 'no') }), hint: () => F.t('no'),
  async demo() {
    ${demo}
  },
});`;
  const [good, crash, stuck, loose] = await Promise.all(['on = true;', 'box.missing.go();', 'on = false;', "on = true; F.say('Not in the list');"].map(d => tryOut({ words, code: code(d) })));
  assert.deepEqual(good, []);
  assert.match(crash[0], /round 0: .*undefined.*, at: box\.missing\.go\(\);/);
  assert.match(stuck[0], /does not reach the goal.*"Not yet".*\{"on":false\}/);
  assert.match(loose.join(), /missing words: Not in the list/);
}, 30000);
