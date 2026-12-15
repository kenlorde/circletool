'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateGoldSignal } = require('../lib/circletool-gold-engine.cjs');
const { buildSignal, cleanCandles, encodeSignal } = require('../lib/circletool-mt5-feed.cjs');

const now = 1800000000;
function fixture(trend = 1) {
  return { quote: { price: 3700 + trend * 26, epoch: now },
    candles: Array.from({ length: 260 }, (_, i) => {
      const close = 3700 + trend * i * 0.1 + 0.5 * Math.sin(i * 0.7);
      return { epoch: now - (260 - i) * 3600, open: close - 0.1,
        high: close + 0.5, low: close - 0.5, close };
    }) };
}
test('uses closed candles and produces directional levels', () => {
  for (const trend of [1, -1]) {
    const signal = buildSignal(fixture(trend), '1H', now);
    assert.equal(signal.direction, trend === 1 ? 'BUY' : 'SELL');
    assert.ok(trend * (signal.entry - signal.sl) > 0);
    assert.ok(trend * (signal.tp3 - signal.tp2) > 0);
    assert.equal(encodeSignal(signal).split('|').length, 11);
  }
});
test('rejects stale, future, incomplete and invalid market data', () => {
  const m = fixture();
  assert.equal(buildSignal({ ...m, quote: { price: 3700, epoch: now - 91 } }, '1H', now), null);
  assert.equal(buildSignal({ ...m, quote: { price: 3700, epoch: now + 31 } }, '1H', now), null);
  assert.equal(buildSignal({ ...m, candles: m.candles.slice(0, 30) }, '1H', now), null);
  assert.equal(buildSignal(m, '__proto__', now), null);
  assert.equal(calculateGoldSignal([], 3700), null);
  const closed = cleanCandles([...m.candles, { epoch: now, open: 10, high: 12, low: 9, close: 11 }], 3600, now);
  assert.ok(closed.every(c => c.time + 3600 <= now));
});

test('fetches history and tick from the same requested gold symbol', async () => {
  const { fetchMarket } = require('../lib/circletool-mt5-feed.cjs');
  const requests = [];
  class FakeSocket {
    constructor() { this.handlers = {}; queueMicrotask(() => this.emit('open')); }
    addEventListener(event, fn) { this.handlers[event] = fn; }
    emit(event, data) { this.handlers[event]?.(data); }
    send(raw) {
      const req = JSON.parse(raw);
      requests.push(req);
      let response;
      if (req.active_symbols) response = { active_symbols: [{ underlying_symbol: 'frxXAUUSD', underlying_symbol_name: 'Gold/USD' }] };
      if (req.ticks_history) response = { candles: fixture().candles };
      if (req.ticks) response = { tick: { symbol: req.ticks, quote: 3700, epoch: now } };
      if (response) queueMicrotask(() => this.emit('message', { data: JSON.stringify(response) }));
    }
    close() { this.emit('close'); }
  }
  const market = await fetchMarket('wss://example.invalid', 3600, FakeSocket);
  assert.equal(market.candles.length, 260);
  assert.equal(market.quote.epoch, now);
  assert.equal(requests[1].ticks_history, 'frxXAUUSD');
  assert.equal(requests[2].ticks, 'frxXAUUSD');
});
