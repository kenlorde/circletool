'use strict';

// Shared calculations copied from the Gold Signals chart. Signals use the last
// CLOSED candle for scoring; entry and levels use the fresh quote.
function calculateGoldSignal(candles, quote) {
  if (!Array.isArray(candles) || candles.length < 50 || !Number.isFinite(quote) || quote <= 0) return null;
  const state = {
    candles,
    params: { emaFast: 21, emaMid: 50, emaSlow: 200, rsiPeriod: 14,
      rsiOverbought: 70, rsiOversold: 30, atrPeriod: 14, atrMultiplier: 1.5, adxPeriod: 14 },
    indicators: {}
  };
function calculateEMA(values, period) {
  const k = 2 / (period + 1);
  const ema = new Array(values.length).fill(null);
  if (values.length === 0) return ema;

  let sum = 0;
  const initCount = Math.min(period, values.length);
  for (let i = 0; i < initCount; i++) {
    sum += values[i];
  }
  ema[initCount - 1] = sum / initCount;

  for (let i = initCount; i < values.length; i++) {
    ema[i] = values[i] * k + ema[i - 1] * (1 - k);
  }
  // Backfill early indices softly for visual continuity
  for (let i = 0; i < initCount - 1; i++) {
    ema[i] = ema[initCount - 1];
  }
  return ema;
}

function calculateRSI(closes, period = 14) {
  const rsi = new Array(closes.length).fill(50);
  if (closes.length <= period) return rsi;

  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;

    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;

    if (avgLoss === 0) {
      rsi[i] = 100;
    } else {
      const rs = avgGain / avgLoss;
      rsi[i] = 100 - 100 / (1 + rs);
    }
  }
  return rsi;
}

function calculateMACD(closes, fast = 12, slow = 26, signal = 9) {
  const emaFast = calculateEMA(closes, fast);
  const emaSlow = calculateEMA(closes, slow);
  const macdLine = closes.map((_, i) => emaFast[i] - emaSlow[i]);
  const signalLine = calculateEMA(macdLine, signal);
  const hist = macdLine.map((m, i) => m - signalLine[i]);
  return { macdLine, signalLine, hist };
}

function calculateATR(candles, period = 14) {
  const atr = new Array(candles.length).fill(0);
  if (candles.length === 0) return atr;

  const tr = candles.map((c, i) => {
    if (i === 0) return c.high - c.low;
    const prevClose = candles[i - 1].close;
    return Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
  });

  let sum = 0;
  for (let i = 0; i < Math.min(period, tr.length); i++) sum += tr[i];
  let prevAtr = sum / Math.min(period, tr.length);

  for (let i = 0; i < candles.length; i++) {
    if (i < period) {
      atr[i] = prevAtr;
    } else {
      prevAtr = (prevAtr * (period - 1) + tr[i]) / period;
      atr[i] = prevAtr;
    }
  }
  return atr;
}

function calculateADX(candles, period = 14) {
  const adx = new Array(candles.length).fill(22);
  if (candles.length < period * 2) return adx;

  const plusDM = [0];
  const minusDM = [0];
  const tr = [candles[0].high - candles[0].low];

  for (let i = 1; i < candles.length; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);

    const prevClose = candles[i - 1].close;
    tr.push(Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - prevClose),
      Math.abs(candles[i].low - prevClose)
    ));
  }

  const smoothTR = calculateEMA(tr, period);
  const smoothPlus = calculateEMA(plusDM, period);
  const smoothMinus = calculateEMA(minusDM, period);

  const dx = candles.map((_, i) => {
    if (!smoothTR[i] || smoothTR[i] === 0) return 20;
    const pdi = (smoothPlus[i] / smoothTR[i]) * 100;
    const mdi = (smoothMinus[i] / smoothTR[i]) * 100;
    const denom = pdi + mdi;
    return denom === 0 ? 0 : (Math.abs(pdi - mdi) / denom) * 100;
  });

  return calculateEMA(dx, period);
}

function evaluateConfluenceAt(index) {
  const c = state.candles[index];
  const prevC = index > 0 ? state.candles[index - 1] : c;
  const emaFast = state.indicators.emaFast[index];
  const emaMid = state.indicators.emaMid[index];
  const emaSlow = state.indicators.emaSlow[index];
  const rsi = state.indicators.rsi[index];
  const macd = state.indicators.macdLine[index];
  const macdSig = state.indicators.signalLine[index];
  const macdHist = state.indicators.macdHist[index];
  const prevHist = index > 0 ? state.indicators.macdHist[index - 1] : macdHist;
  const atr = state.indicators.atr[index];
  const adx = state.indicators.adx[index];

  // 1. Trend Filter: Price vs EMA 50 & EMA 200 (Weight: 35%)
  let trendScore = 0;
  let trendLabel = 'Neutral';
  if (c.close > emaMid && c.close > emaSlow) {
    trendScore = emaFast > emaMid ? 100 : 75;
    trendLabel = 'Bullish';
  } else if (c.close < emaMid && c.close < emaSlow) {
    trendScore = emaFast < emaMid ? -100 : -75;
    trendLabel = 'Bearish';
  } else if (c.close > emaSlow) {
    trendScore = 30;
    trendLabel = 'Mild Bull';
  } else {
    trendScore = -30;
    trendLabel = 'Mild Bear';
  }

  // 2. Momentum: RSI (14) (Weight: 25%)
  let rsiScore = 0;
  let rsiLabel = 'Neutral';
  const ob = state.params.rsiOverbought;
  const os = state.params.rsiOversold;
  if (rsi <= os) {
    rsiScore = 95; // Oversold bounce opportunity
    rsiLabel = 'Oversold (Buy)';
  } else if (rsi >= ob) {
    rsiScore = -95; // Overbought reversal risk
    rsiLabel = 'Overbought (Sell)';
  } else if (rsi > 53) {
    rsiScore = ((rsi - 50) / (ob - 50)) * 65;
    rsiLabel = 'Bullish Mom.';
  } else if (rsi < 47) {
    rsiScore = -((50 - rsi) / (50 - os)) * 65;
    rsiLabel = 'Bearish Mom.';
  }

  // 3. Trend Momentum: MACD (12, 26, 9) (Weight: 25%)
  let macdScore = 0;
  let macdLabel = 'Neutral';
  const histExpanding = Math.abs(macdHist) > Math.abs(prevHist);
  if (macd > macdSig && macdHist > 0) {
    macdScore = histExpanding ? 95 : 65;
    macdLabel = 'Bullish Cross';
  } else if (macd < macdSig && macdHist < 0) {
    macdScore = histExpanding ? -95 : -65;
    macdLabel = 'Bearish Cross';
  }

  // 4. Volatility & Trend Strength: ADX (14) & ATR (14) (Weight: 15%)
  // ADX amplifies the directional conviction when > 23
  const directionalSign = Math.sign(trendScore + macdScore) || 1;
  let strengthScore = 0;
  let strengthLabel = 'Weak Trend';
  if (adx >= 25) {
    strengthScore = directionalSign * Math.min(100, (adx / 45) * 100);
    strengthLabel = adx >= 35 ? 'Strong Trend' : 'Active Trend';
  } else {
    strengthScore = directionalSign * 15;
    strengthLabel = 'Consolidating';
  }

  const composite = Math.round(
    trendScore * 0.35 +
    rsiScore * 0.25 +
    macdScore * 0.25 +
    strengthScore * 0.15
  );

  const clampedScore = Math.max(-100, Math.min(100, composite));

  let rating = 'NEUTRAL';
  if (clampedScore >= 52) rating = 'STRONG BUY';
  else if (clampedScore >= 20) rating = 'BUY';
  else if (clampedScore <= -52) rating = 'STRONG SELL';
  else if (clampedScore <= -20) rating = 'SELL';

  return {
    score: clampedScore,
    rating,
    factors: [
      {
        name: `Trend (EMA ${state.params.emaMid}/${state.params.emaSlow})`,
        reading: c.close > emaSlow ? `Above $${emaSlow.toFixed(0)}` : `Below $${emaSlow.toFixed(0)}`,
        weight: '35%',
        bias: trendLabel,
        score: trendScore
      },
      {
        name: `RSI (${state.params.rsiPeriod})`,
        reading: rsi.toFixed(1),
        weight: '25%',
        bias: rsiLabel,
        score: rsiScore
      },
      {
        name: 'MACD (12,26,9)',
        reading: (macdHist >= 0 ? '+' : '') + macdHist.toFixed(2),
        weight: '25%',
        bias: macdLabel,
        score: macdScore
      },
      {
        name: `ADX / ATR (${state.params.atrPeriod})`,
        reading: `${adx.toFixed(1)} / $${atr.toFixed(2)}`,
        weight: '15%',
        bias: strengthLabel,
        score: strengthScore
      }
    ]
  };
}


  const closes = candles.map(c => c.close);
  const p = state.params;
  const i = candles.length - 1;
  state.indicators.emaFast = calculateEMA(closes, p.emaFast);
  state.indicators.emaMid = calculateEMA(closes, p.emaMid);
  state.indicators.emaSlow = calculateEMA(closes, p.emaSlow);
  state.indicators.rsi = calculateRSI(closes, p.rsiPeriod);
  const macd = calculateMACD(closes, 12, 26, 9);
  state.indicators.macdLine = macd.macdLine;
  state.indicators.signalLine = macd.signalLine;
  state.indicators.macdHist = macd.hist;
  state.indicators.atr = calculateATR(candles, p.atrPeriod);
  state.indicators.adx = calculateADX(candles, p.adxPeriod);
  const analysis = evaluateConfluenceAt(i);
  const distance = state.indicators.atr[i] * p.atrMultiplier;
  if (!Number.isFinite(distance) || distance <= 0 || !Number.isFinite(analysis.score)) return null;
  const direction = analysis.score >= 20 ? 'BUY' : analysis.score <= -20 ? 'SELL' : 'WAIT';
  const sign = direction === 'BUY' ? 1 : -1;
  const round = n => Number(n.toFixed(2));
  return { direction, score: analysis.score, entry: round(quote),
    sl: round(quote - sign * distance), tp1: round(quote + sign * distance * 1.5),
    tp2: round(quote + sign * distance * 2.5), tp3: round(quote + sign * distance * 4) };
}
module.exports = { calculateGoldSignal };
