'use strict';
const WebSocket = globalThis.WebSocket ?? require('undici').WebSocket;
const { calculateGoldSignal } = require('./circletool-gold-engine.cjs');
const TIMEFRAMES = { '15M': 900, '1H': 3600, '4H': 14400, '1D': 86400 };
const ENDPOINTS = [
  'wss://api.derivws.com/trading/v1/options/ws/public',
  'wss://ws.derivws.com/websockets/v3?app_id=1089'
];

function cleanCandles(raw, seconds, now) {
  if (!Array.isArray(raw)) return [];
  const byTime = new Map();
  for (const x of raw) {
    const c = { time: Number(x.open_time ?? x.epoch), open: Number(x.open),
      high: Number(x.high), low: Number(x.low), close: Number(x.close) };
    if (!Object.values(c).every(Number.isFinite) || c.time <= 0 || c.low <= 0 ||
      c.low > Math.min(c.open, c.close) || c.high < Math.max(c.open, c.close) ||
      c.time + seconds > now) continue;
    byTime.set(c.time, c);
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time).slice(-260);
}

function fetchMarket(endpoint, seconds, Socket = WebSocket) {
  return new Promise((resolve, reject) => {
    let ws, done = false, symbol, candles, quote;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws?.close(); } catch {}
      if (error) reject(error); else resolve(value);
    };
    const timer = setTimeout(() => finish(Error('Market data timeout')), 9000);
    try { ws = new Socket(endpoint); } catch (e) { finish(e); return; }
    ws.addEventListener('open', () => {
      try { ws.send(JSON.stringify({ active_symbols: 'brief', req_id: 1 })); }
      catch (e) { finish(e); }
    });
    ws.addEventListener('message', event => {
      try {
        const data = JSON.parse(String(event.data));
        if (data.error) { finish(Error('Market data rejected')); return; }
        if (data.active_symbols) {
          const item = data.active_symbols.find(s => (s.symbol ?? s.underlying_symbol) === 'frxXAUUSD') ||
            data.active_symbols.find(s => /gold|xau/i.test(s.display_name ?? s.underlying_symbol_name ?? ''));
          symbol = item?.symbol ?? item?.underlying_symbol;
          if (!symbol) { finish(Error('Gold symbol unavailable')); return; }
          ws.send(JSON.stringify({ ticks_history: symbol, end: 'latest', count: 260,
            style: 'candles', granularity: seconds, adjust_start_time: 1, req_id: 2 }));
          ws.send(JSON.stringify({ ticks: symbol, subscribe: 1, req_id: 3 }));
        }
        if (data.candles) candles = data.candles;
        if (data.tick && data.tick.symbol === symbol) {
          quote = { price: Number(data.tick.quote), epoch: Number(data.tick.epoch) };
        }
        if (candles && quote) finish(null, { candles, quote });
      } catch (e) { finish(e); }
    });
    ws.addEventListener('error', () => finish(Error('Market data connection failed')));
    ws.addEventListener('close', () => { if (!done) finish(Error('Market data disconnected')); });
  });
}

function buildSignal(market, tf, now = Math.floor(Date.now() / 1000)) {
  if (!Object.prototype.hasOwnProperty.call(TIMEFRAMES, tf)) return null;
  const seconds = TIMEFRAMES[tf];
  if (!market?.quote) return null;
  const { price, epoch } = market.quote;
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(epoch) ||
    now - epoch > 90 || epoch > now + 30) return null;
  const candles = cleanCandles(market.candles, seconds, now);
  if (candles.length < 200) return null;
  const last = candles[candles.length - 1];
  if (now - (last.time + seconds) > seconds + 120) return null;
  const signal = calculateGoldSignal(candles, price);
  if (!signal) return null;
  return { ...signal, tf, quoteEpoch: epoch, barEpoch: last.time };
}

const cache = new Map();
async function getSignal(tf) {
  if (!Object.prototype.hasOwnProperty.call(TIMEFRAMES, tf)) throw Error('Invalid timeframe');
  const old = cache.get(tf);
  if (old && Date.now() - old.at < 20000) return old.promise;
  const promise = (async () => {
    for (const endpoint of ENDPOINTS) {
      try {
        const market = await fetchMarket(endpoint, TIMEFRAMES[tf]);
        const signal = buildSignal(market, tf);
        if (signal) return signal;
      } catch {}
    }
    throw Error('Fresh gold data unavailable');
  })();
  cache.set(tf, { at: Date.now(), promise });
  try { return await promise; } catch (e) { cache.delete(tf); throw e; }
}
function encodeSignal(s) {
  return ['CT1', s.tf, s.direction, s.quoteEpoch, s.barEpoch, s.entry.toFixed(2),
    s.sl.toFixed(2), s.tp1.toFixed(2), s.tp2.toFixed(2), s.tp3.toFixed(2), s.score].join('|');
}
module.exports = { TIMEFRAMES, cleanCandles, buildSignal, getSignal, encodeSignal, fetchMarket };
