import { timingSafeEqual, createHash } from 'node:crypto';
import { getSignal, encodeSignal, TIMEFRAMES } from '@/lib/circletool-mt5-feed.cjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 25;

const headers = { 'Cache-Control': 'no-store, max-age=0', 'Content-Type': 'text/plain; charset=utf-8' };
const reply = (body: string, status = 200) => new Response(body, { status, headers });
const digest = (value: string) => createHash('sha256').update(value).digest();

export async function GET(request: Request) {
  const secret = process.env.CIRCLETOOL_MT5_BRIDGE_TOKEN;
  if (!secret || secret.length < 32) return reply('Bridge is not configured', 503);
  const auth = request.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ') || !timingSafeEqual(digest(auth.slice(7)), digest(secret))) {
    return reply('Unauthorized', 401);
  }
  const tf = new URL(request.url).searchParams.get('tf') ?? '1H';
  if (!Object.prototype.hasOwnProperty.call(TIMEFRAMES, tf)) return reply('Invalid timeframe', 400);
  try {
    return reply(encodeSignal(await getSignal(tf)));
  } catch {
    return reply('Fresh gold data unavailable', 503);
  }
}
