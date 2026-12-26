import { NextRequest, NextResponse } from 'next/server';
import { verifySignal, SIGNAL_MARKETS, modeLabel } from '@/lib/signal-link';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  const secret = process.env.SIGNAL_SIGNING_SECRET;
  if (!secret) return NextResponse.json({error:'Signal links are not configured.'},{status:503,headers:{'Cache-Control':'no-store'}});
  const token = request.nextUrl.searchParams.get('token') ?? '';
  const signal = verifySignal(token,secret);
  if (!signal) return NextResponse.json({error:'Signal expired or invalid.'},{status:400,headers:{'Cache-Control':'no-store'}});
  return NextResponse.json({...signal,marketName:SIGNAL_MARKETS[signal.market],strategy:modeLabel(signal.mode,signal.barrier)},{headers:{'Cache-Control':'no-store'}});
}
