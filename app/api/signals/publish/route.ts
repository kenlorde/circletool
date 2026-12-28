import { NextRequest, NextResponse } from 'next/server';
import { parseSignal, signSignal, SIGNAL_MARKETS, modeLabel } from '@/lib/signal-link';
import { verifyScheduledPublisher } from '@/lib/github-signal-auth';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const respond=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request:NextRequest) {
  const secret=process.env.SIGNAL_SIGNING_SECRET, bot=process.env.TELEGRAM_SIGNAL_BOT_TOKEN;
  const channel=process.env.TELEGRAM_SIGNAL_CHANNEL ?? '@derivcapitalcommunity';
  if (!secret || !bot) return respond({error:'Publishing not configured.'},503);
  // The dedicated publisher header carries the same short-lived GitHub OIDC JWT.
  // Keep normal Authorization support for existing callers; verify both identically.
  const publisherToken=request.headers.get('x-circletool-publisher-oidc');
  const auth=publisherToken ? 'Bearer '+publisherToken : (request.headers.get('authorization') ?? '');
  if (!(await verifyScheduledPublisher(auth))) return respond({error:'Unauthorized'},401);
  let raw:unknown; try { raw=await request.json(); } catch { return respond({error:'Invalid JSON'},400); }
  const signal=parseSignal(raw), now=Date.now();
  if (!signal || signal.issuedAt>now+30000 || signal.expiresAt<=now) return respond({error:'Invalid or expired scan payload'},400);
  const strategy=modeLabel(signal.mode,signal.barrier), market=SIGNAL_MARKETS[signal.market];
  const url=new URL('https://www.circletool.pro/');
  url.searchParams.set('signal',signSignal(signal,secret));
  const time=(t:number)=>new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Nairobi',dateStyle:'medium',timeStyle:'short'}).format(t);
  const rate=(signal.hits/signal.sample*100).toFixed(2);
  const confidence=signal.confidence??'validated';
  const watch=confidence==='watch-only';
  const quality=confidence==='validated'?'Validated historical test':confidence==='low-confidence'?'Low confidence — exploratory':'Watch only — no reliable edge';
  const strategyIcon=confidence==='validated'?'🟢':confidence==='low-confidence'?'🟠':'🟡';
  const lines=[
    '🚀 DERIV CAPITAL AI SIGNAL 🚀',
    '━━━━━━━━━━━━━━━━━━━━',
    strategyIcon+' Digits '+strategy,
    '📍 Market: '+market,
    '',
    '📊 Confidence: '+quality,
    '🧭 Validity: until '+time(signal.expiresAt)+' EAT',
    '🎯 Entry digit: '+signal.entryDigit,
    '⏱ Contract duration: 1 tick',
    '🏆 Observed historical rate: '+rate+'% ('+signal.hits+'/'+signal.sample+')',
    ...(signal.trainingSample && signal.trainingHits!==undefined ? ['📈 Training: '+(signal.trainingHits/signal.trainingSample*100).toFixed(2)+'% ('+signal.trainingHits+'/'+signal.trainingSample+')']:[]),
    '💰 Break-even: '+(signal.ask/signal.payout*100).toFixed(2)+'% (quoted)',
    '🕒 Issued: '+time(signal.issuedAt)+' EAT',
    '🆔 '+signal.id,
    '',
    watch?'🛡 Watch only. No active trade.':confidence==='low-confidence'?'🛡 Review stake and risk before execution. Historical rates do not establish a reliable edge.':'🛡 Review stake and risk before execution. Past results do not guarantee future outcomes.',
  ];
  try {
    const result=await fetch('https://api.telegram.org/bot'+bot+'/sendMessage',{
      method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
      body:JSON.stringify({chat_id:channel,text:lines.join('\n'),link_preview_options:{is_disabled:true},
        reply_markup:{inline_keyboard:[[{text:watch?'🔎 View Setup in Circletool':'🚀 Open Signal in Circletool',url:url.toString()}]]}}),
      signal:AbortSignal.timeout(15000),
    });
    const reply=await result.json();
    if (!result.ok || !reply.ok) return respond({error:'Telegram rejected publication.'},502);
    return respond({messageId:reply.result?.message_id,signalId:signal.id,url:url.toString()});
  } catch { return respond({error:'Telegram publication status unknown; check channel before retrying.'},502); }
}
