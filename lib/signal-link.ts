import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNAL_MARKETS = {
  R_10: 'Volatility 10 Index', R_25: 'Volatility 25 Index',
  R_50: 'Volatility 50 Index', R_75: 'Volatility 75 Index',
  '1HZ10V': 'Volatility 10 (1s) Index', '1HZ100V': 'Volatility 100 (1s) Index',
} as const;
export type SignalMarket = keyof typeof SIGNAL_MARKETS;
export type SignalMode = 'DIGITUNDER' | 'DIGITOVER' | 'DIGITMATCH' | 'DIGITDIFF' | 'DIGITEVEN' | 'DIGITODD';
export type SignalConfidence = 'validated' | 'low-confidence' | 'watch-only';
export type SignalPayload = {
  id: string; market: SignalMarket; mode: SignalMode; barrier: number | null;
  entryDigit: number; duration: 1; issuedAt: number; expiresAt: number;
  sample: number; hits: number; ask: number; payout: number;
  trainingSample?: number; trainingHits?: number; confidence?: SignalConfidence;
};
const modes = new Set(['DIGITUNDER','DIGITOVER','DIGITMATCH','DIGITDIFF','DIGITEVEN','DIGITODD']);
const digit = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 9;
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
export function parseSignal(input: unknown): SignalPayload | null {
  if (!input || typeof input !== 'object') return null;
  const v = input as Record<string, unknown>;
  if (typeof v.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v.id) ||
      typeof v.market !== 'string' || !Object.prototype.hasOwnProperty.call(SIGNAL_MARKETS, v.market) ||
      typeof v.mode !== 'string' || !modes.has(v.mode) || !digit(v.entryDigit) ||
      v.duration !== 1 || !finite(v.issuedAt) || !finite(v.expiresAt) ||
      !Number.isSafeInteger(v.issuedAt) || !Number.isSafeInteger(v.expiresAt) ||
      v.expiresAt <= v.issuedAt || v.expiresAt-v.issuedAt > 600000 ||
      !finite(v.sample) || !Number.isSafeInteger(v.sample) || v.sample < 1 || v.sample > 1000 ||
      !finite(v.hits) || !Number.isSafeInteger(v.hits) || v.hits < 0 || v.hits > v.sample ||
      !finite(v.ask) || v.ask <= 0 || !finite(v.payout) || v.payout <= v.ask) return null;
  if (['DIGITEVEN','DIGITODD'].includes(v.mode)) {
    if (v.barrier !== null) return null;
  } else if (!digit(v.barrier) || (v.mode === 'DIGITUNDER' && v.barrier === 0) ||
      (v.mode === 'DIGITOVER' && v.barrier === 9)) return null;
  // Classify measured history; never represent it as predictive accuracy.
  const lower = (hits:number,n:number) => {
    const p=hits/n,z=2.64;
    return (p+z*z/(2*n)-z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n)))/(1+z*z/n);
  };
  const be=v.ask/v.payout;
  if (v.trainingSample===undefined && v.trainingHits===undefined && v.confidence===undefined) {
    // Preserve prior signed links, only if they pass the original check.
    if(v.sample<75 || lower(v.hits,v.sample)<=be) return null;
    return v as unknown as SignalPayload;
  }
  if(!finite(v.trainingSample) || !Number.isSafeInteger(v.trainingSample) || v.trainingSample<1 || v.trainingSample>1000 ||
     !finite(v.trainingHits) || !Number.isSafeInteger(v.trainingHits) || v.trainingHits<0 || v.trainingHits>v.trainingSample) return null;
  const enough=v.trainingSample>=75 && v.sample>=75;
  const confidence:SignalConfidence =
    enough && Math.min(lower(v.trainingHits,v.trainingSample),lower(v.hits,v.sample))>be ? 'validated' :
    enough && v.trainingHits/v.trainingSample>be && v.hits/v.sample>be ? 'low-confidence' : 'watch-only';
  if(v.confidence!==undefined && v.confidence!==confidence) return null;
  return {...v,confidence} as unknown as SignalPayload;
}
export function secureEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x,y);
}
export function signSignal(signal: SignalPayload, secret: string): string {
  const body = Buffer.from(JSON.stringify(signal)).toString('base64url');
  return body + '.' + createHmac('sha256', secret).update(body).digest('base64url');
}
export function verifySignal(token: string, secret: string, now = Date.now()): SignalPayload | null {
  if (!secret || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body,sig] = parts;
  if (!secureEqual(sig, createHmac('sha256', secret).update(body).digest('base64url'))) return null;
  try {
    const value = parseSignal(JSON.parse(Buffer.from(body,'base64url').toString('utf8')));
    return value && value.issuedAt <= now + 30000 && value.expiresAt > now ? value : null;
  } catch { return null; }
}
export const modeLabel = (mode: SignalMode, barrier: number | null) =>
  ({DIGITUNDER:'Under',DIGITOVER:'Over',DIGITMATCH:'Matches',DIGITDIFF:'Differs',DIGITEVEN:'Even',DIGITODD:'Odd'}[mode]) +
  (barrier === null ? '' : ' ' + barrier);
