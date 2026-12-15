export const TIMEFRAMES: Record<string, number>;
export type GoldSignal = {
  direction: 'BUY' | 'SELL' | 'WAIT'; score: number; entry: number; sl: number;
  tp1: number; tp2: number; tp3: number; tf: string; quoteEpoch: number; barEpoch: number;
};
export function getSignal(tf: string): Promise<GoldSignal>;
export function encodeSignal(signal: GoldSignal): string;
