// Checks a generated interactive in headless Chromium — remotely on Render when TRYOUT_URL is set (Vercel), or locally otherwise.
import 'server-only';
import { interactivePage, type Made } from '@/lib/interactive';
import { Oops } from './ai';
import { BrowserError, tryOutInBrowser } from './browser';

async function tryOutRemote(made: Made, baseUrl: string): Promise<string[]> {
  const secret = process.env.TRYOUT_SECRET;
  if (!secret) throw new Oops(503, 'Set TRYOUT_SECRET alongside TRYOUT_URL to check interactives.');
  const url = `${baseUrl.replace(/\/+$/, '')}/check`;
  const timeoutMs = Number(process.env.TRYOUT_TIMEOUT_MS) || 90000;
  let r: Response;
  try {
    r = await fetch(url, {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify(made),
    });
  } catch (e) {
    throw new Oops(502, `The interactive checker could not be reached: ${e instanceof Error ? e.message : String(e)}`);
  }
  const j = (await r.json().catch(() => null)) as { problems?: unknown; error?: string } | null;
  if (!r.ok) throw new Oops(r.status >= 400 && r.status < 600 ? r.status : 502, j?.error || `The interactive checker returned ${r.status}.`);
  if (!j || !Array.isArray(j.problems)) throw new Oops(502, 'The interactive checker returned an unexpected response.');
  return j.problems.slice(0, 12).map(String);
}

/** What is wrong with it, in words Claude can act on. An empty list means a learner can have it. */
export async function tryOut(made: Made): Promise<string[]> {
  const remote = process.env.TRYOUT_URL?.trim();
  if (remote) return tryOutRemote(made, remote);
  if (process.env.VERCEL) throw new Oops(503, 'Set TRYOUT_URL and TRYOUT_SECRET to check interactives on the Render checker service.');
  try {
    return await tryOutInBrowser(interactivePage(made));
  } catch (e) {
    if (e instanceof BrowserError) throw new Oops(e.status, e.message);
    throw e;
  }
}
