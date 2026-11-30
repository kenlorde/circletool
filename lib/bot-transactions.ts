export type SmartAIContractType = 'CALL' | 'PUT' | 'DIGITOVER' | 'DIGITUNDER' | 'DIGITEVEN' | 'DIGITODD';
export function botContractLabel(transaction: Pick<BotTransaction, 'contractType' | 'barrier'>): string {
  const labels: Record<SmartAIContractType, string> = { CALL: 'Rise', PUT: 'Fall', DIGITOVER: 'Over', DIGITUNDER: 'Under', DIGITEVEN: 'Even', DIGITODD: 'Odd' };
  if (!transaction.contractType) return `Under ${transaction.barrier}`;
  return labels[transaction.contractType] + (['DIGITOVER', 'DIGITUNDER'].includes(transaction.contractType) ? ` ${transaction.barrier}` : '');
}
function validSmartContract(x: BotTransaction) {
  if (['CALL', 'PUT', 'DIGITEVEN', 'DIGITODD'].includes(x.contractType ?? '')) return x.barrier === '';
  if (!/^[0-9]$/.test(x.barrier)) return false;
  return x.contractType === 'DIGITOVER' ? Number(x.barrier) <= 8 : x.contractType === 'DIGITUNDER' && Number(x.barrier) >= 1;
}
export interface BotTransaction {
  accountId: string;
  botId: 'master' | 'expert' | 'smart' | 'scanner' | 'staddle' | 'quantum';
  contractType?: SmartAIContractType;
  contractId: number;
  symbol: string;
  currency: string;
  barrier: string;
  ticks: number;
  stake: number;
  purchasedAt: number;
  settledAt?: number;
  profit?: number;
  status: 'open' | 'won' | 'lost' | 'break-even';
}
const key = (accountId: string) => `circletool.bot-transactions.v1:${accountId}`;
export function readBotTransactions(accountId: string): BotTransaction[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key(accountId)) ?? '[]');
    if (!Array.isArray(data)) return [];
    return data.filter((x): x is BotTransaction => !!x && x.accountId === accountId && ['master','expert','smart','scanner','staddle','quantum'].includes(x.botId) && Number.isSafeInteger(x.contractId) && x.contractId > 0 && typeof x.symbol === 'string' && typeof x.currency === 'string' && (['smart','scanner','staddle','quantum'].includes(x.botId) ? validSmartContract(x) : ['7','8'].includes(x.barrier)) && Number.isInteger(x.ticks) && x.ticks > 0 && Number.isFinite(x.stake) && x.stake > 0 && Number.isFinite(x.purchasedAt) && ['open','won','lost','break-even'].includes(x.status) && (x.status === 'open' || (Number.isFinite(x.profit) && Number.isFinite(x.settledAt)))).slice(0,200);
  } catch { return []; }
}
export function upsertBotTransaction(rows: BotTransaction[], transaction: BotTransaction): BotTransaction[] {
  const existing = rows.find(x => x.accountId === transaction.accountId && x.contractId === transaction.contractId);
  // Late purchase messages cannot replace an already recorded settlement.
  const next = existing && existing.status !== 'open' && transaction.status === 'open' ? existing : transaction;
  return [next, ...rows.filter(x => x.accountId === transaction.accountId && x.contractId !== transaction.contractId)].sort((a,b)=>b.purchasedAt-a.purchasedAt).slice(0,200);
}
export function saveBotTransaction(transaction: BotTransaction): BotTransaction[] {
  const rows = upsertBotTransaction(readBotTransactions(transaction.accountId),transaction);
  localStorage.setItem(key(transaction.accountId),JSON.stringify(rows));
  return rows;
}

export const BOT_TRANSACTION_RESET_DELAY_MS = 60_000;

function resetKey(accountId: string, botId: BotTransaction['botId']) {
  return `circletool.bot-transaction-reset.v1:${accountId}:${botId}`;
}

export function readBotTransactionResetAt(accountId: string, botId: BotTransaction['botId']) {
  const deadline = Number(localStorage.getItem(resetKey(accountId, botId)));
  return Number.isSafeInteger(deadline) && deadline > 0 ? deadline : null;
}

export function scheduleBotTransactionReset(accountId: string, botId: BotTransaction['botId']) {
  localStorage.setItem(resetKey(accountId, botId), String(Date.now() + BOT_TRANSACTION_RESET_DELAY_MS));
}

export function cancelBotTransactionReset(accountId: string, botId: BotTransaction['botId']) {
  localStorage.removeItem(resetKey(accountId, botId));
}

export function resetBotTransactions(accountId: string, botId: BotTransaction['botId']) {
  const remaining = readBotTransactions(accountId).filter(row => row.botId !== botId || row.status === 'open');
  localStorage.setItem(key(accountId), JSON.stringify(remaining));
  if (!remaining.some(row => row.botId === botId)) cancelBotTransactionReset(accountId, botId);
}
