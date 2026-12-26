'use client';

/**
 * The real, functional Digits app (live WebSocket, real auth/trading), rendered
 * via DigitsView. Optionally takes a no-code `appConfig` to render the
 * configurable control styles/order. Shared by the deployed page and the editor
 * (/edit) so the editor preview is fully live.
 */

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { SignalPayload } from '@/lib/signal-link';
import type { ContractMode } from '@/lib/types';
import { useContractDigitResult } from '../hooks/use-contract-digit-result';
import { useDigitsTrading } from '../hooks/use-digits-trading';
import { useDerivWSContext } from '@/components/custom/deriv-ws-provider';
import { useLogoSrc } from '@/components/custom/logo-src-provider';
import { ContractNotifications } from './contract-notifications';
import { DigitsView } from './digits-view';
import type { DigitsAppConfig } from '../lib/app-config';

export function LiveDigits({
  appConfig,
  editMode,
  onSelect,
  selectedKey,
  rearrangeMode,
  onReorder,
  logoSrc: logoSrcOverride,
  appName,
  showAppName,
}: {
  appConfig?: DigitsAppConfig;
  editMode?: boolean;
  onSelect?: (key: string) => void;
  selectedKey?: string | null;
  rearrangeMode?: boolean;
  onReorder?: (order: DigitsAppConfig['order']) => void;
  /** Override the provider logo — used by the editor to show the previewed logo. */
  logoSrc?: string;
  appName?: string;
  showAppName?: boolean;
}) {
  const providerLogo = useLogoSrc();
  const logoSrc = logoSrcOverride ?? providerLogo;
  const { ws, isConnected, isExhausted, auth } = useDerivWSContext();
  const { authState, accounts, activeAccount, login, signUp, logout, switchAccount } = auth;

  const trading = useDigitsTrading({
    ws,
    isConnected,
    isExhausted,
    isAuthenticated: !!auth.wsUrl,
    isRealAccount: auth.authState === 'authenticated' && activeAccount?.account_type === 'real',
    onAuthWSFailed: logout,
  });

  const [signal, setSignal] = useState<(SignalPayload & { marketName: string; strategy: string }) | null>(null);
  const [signalStatus, setSignalStatus] = useState<'none'|'loading'|'ready'|'expired'|'invalid'>('none');
  const linkPresent = useRef(false);
  const applied = useRef<string | null>(null);
  useEffect(() => {
    if (editMode) return;
    let token = new URLSearchParams(window.location.search).get('signal');
    try {
      const pending = sessionStorage.getItem('circletool.pendingSignal');
      sessionStorage.removeItem('circletool.pendingSignal');
      if (!token && pending && pending.length <= 4096) {
        token = pending;
        const url = new URL(window.location.href);
        url.searchParams.set('signal', token);
        window.history.replaceState(null, '', url.toString());
      }
    } catch { /* signed URL remains usable without storage */ }
    if (!token) return;
    linkPresent.current = true;
    setSignalStatus('loading');
    const controller = new AbortController();
    fetch('/api/signals/resolve?token=' + encodeURIComponent(token), { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Invalid or expired signal');
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (data.expiresAt <= Date.now()) { setSignalStatus('expired'); return; }
        setSignal(data);
        setSignalStatus('ready');
      })
      .catch(() => { if (!controller.signal.aborted) setSignalStatus('invalid'); });
    return () => controller.abort();
  }, [editMode]);
  useEffect(() => {
    if (!signal || signalStatus !== 'ready' || applied.current === signal.id) return;
    if (signal.expiresAt <= Date.now()) { setSignalStatus('expired'); return; }
    if (!trading.symbols.some(item => item.underlying_symbol === signal.market)) return;
    if (trading.activeSymbol?.underlying_symbol !== signal.market) {
      trading.selectSymbol(signal.market); return;
    }
    applied.current = signal.id;
    const type = ['DIGITOVER','DIGITUNDER'].includes(signal.mode) ? 'over-under'
      : ['DIGITMATCH','DIGITDIFF'].includes(signal.mode) ? 'matches-differs' : 'even-odd';
    trading.setTradeType(type);
    trading.setContractMode(signal.mode);
    if (signal.barrier !== null) trading.setSelectedDigit(signal.barrier);
    trading.setDuration(signal.duration);
  }, [signal, signalStatus, trading.symbols, trading.activeSymbol, trading.selectSymbol, trading.setTradeType, trading.setContractMode, trading.setSelectedDigit, trading.setDuration]);
  useEffect(() => {
    if (!signal || signalStatus !== 'ready') return;
    const id = window.setTimeout(() => setSignalStatus('expired'), Math.max(0,signal.expiresAt-Date.now()));
    return () => window.clearTimeout(id);
  }, [signal, signalStatus]);
  const dismissSignal = () => {
    linkPresent.current = false;
    applied.current = null;
    setSignal(null);
    setSignalStatus('none');
    const url = new URL(window.location.href);
    url.searchParams.delete('signal');
    window.history.replaceState(null, '', url.toString());
  };
  const signalSettingsMatch = !!signal && signalStatus === 'ready' && applied.current === signal.id &&
    trading.activeSymbol?.underlying_symbol === signal.market &&
    trading.contractMode === signal.mode &&
    (signal.barrier === null || trading.selectedDigit === signal.barrier) &&
    trading.duration === signal.duration;
  const signalEntryReady = !!signal && !!trading.currentTick &&
    trading.lastDigit === signal.entryDigit;
  const signalCanExecute = signalSettingsMatch && signalEntryReady &&
    authState === 'authenticated' && activeAccount?.account_type === 'real' &&
    trading.isConnected && !!trading.proposal && !trading.isBuying &&
    Number.isFinite(Number(trading.stake)) && Number(trading.stake) > 0;
  const checkedBuy = async (mode?: ContractMode) => {
    if (linkPresent.current) {
      if (!signal || signalStatus !== 'ready' || Date.now() >= signal.expiresAt || applied.current !== signal.id) {
        toast.error('Signal is not active. Dismiss it to continue manual trading.'); return;
      }
      if (trading.activeSymbol?.underlying_symbol !== signal.market ||
          (mode ?? trading.contractMode) !== signal.mode ||
          (signal.barrier !== null && trading.selectedDigit !== signal.barrier) ||
          trading.duration !== signal.duration || !trading.currentTick || trading.lastDigit !== signal.entryDigit) {
        toast.error('The linked signal settings or entry condition are not currently met.'); return;
      }
      if (authState !== 'authenticated' || activeAccount?.account_type !== 'real' ||
          !trading.isConnected || trading.isBuying) {
        toast.error('Connect your real trading account before executing this signal.'); return;
      }
      const quote = mode ? trading.modeProposals[mode] : trading.proposal;
      if (!quote || !Number.isFinite(quote.askPrice) || quote.askPrice <= 0 ||
          !Number.isFinite(Number(trading.stake)) || Number(trading.stake) <= 0) {
        toast.error('Review the stake and wait for a valid live quote.'); return;
      }
    }
    await trading.buyContract(mode);
  };
  const contractDigitResult = useContractDigitResult(trading.buyResult, trading.openPositions, trading.pipSize, auth.wsUrl);

  return (
    <>
    {!editMode && authState === 'authenticated' && <ContractNotifications
      key={auth.wsUrl ?? 'public'} buyResult={trading.buyResult} positions={trading.openPositions}
      contractMode={trading.contractMode} marketName={trading.activeSymbol?.underlying_symbol_name ?? 'selected market'}
    />}
    {!editMode && signalStatus !== 'none' && (
      <aside className="mx-auto my-2 flex max-w-4xl flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3 text-sm text-card-foreground" role="status">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{signalStatus === 'ready' && signal ? 'Deriv Capital signal · ' + signal.strategy : signalStatus === 'loading' ? 'Verifying signal…' : 'Signal expired or invalid'}</p>
          {signalStatus === 'ready' && signal && <p>{signal.marketName} · Entry digit {signal.entryDigit} · {signal.duration} tick · Expires {new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Nairobi',hour:'2-digit',minute:'2-digit'}).format(signal.expiresAt)} EAT</p>}
          <p className="text-muted-foreground">{signalStatus === 'ready' ? 'Review your stake, then tap Execute Signal when the entry condition is met.' : 'No signal trade can be placed until a valid link is loaded.'}</p>
        </div>
        {signalStatus === 'ready' && signal && (
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:min-w-52">
            <p className="text-xs text-muted-foreground">
              {!signalSettingsMatch ? 'Loading or reviewing signal settings…' :
                authState !== 'authenticated' || activeAccount?.account_type !== 'real' ? 'Sign in to a real account to execute.' :
                !signalEntryReady ? 'Waiting for entry digit ' + signal.entryDigit :
                !trading.proposal ? 'Waiting for live quote…' : 'Entry condition currently met.'}
            </p>
            <button type="button" disabled={!signalCanExecute} onClick={() => void checkedBuy()}
              className="rounded-lg bg-primary px-4 py-2.5 font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">
              {trading.isBuying ? 'Executing…' : 'Execute Signal ·  className="rounded border border-border px-3 py-2">Dismiss signal</button>
      </aside>
    )}
    <DigitsView
      authState={authState}
      accounts={accounts}
      activeAccount={activeAccount}
      onLogin={login}
      onSignUp={signUp}
      onLogout={logout}
      onSwitchAccount={switchAccount}
      logoSrc={logoSrc}
      appName={appName}
      showAppName={showAppName}
      isConnected={trading.isConnected}
      isLoading={trading.isLoading}
      error={trading.error}
      symbols={trading.symbols}
      activeSymbol={trading.activeSymbol}
      selectSymbol={trading.selectSymbol}
      currentTick={trading.currentTick}
      contractDigitResult={contractDigitResult}
      lastDigit={trading.lastDigit}
      digitStats={trading.digitStats}
      pipSize={trading.pipSize}
      tradeType={trading.tradeType}
      setTradeType={trading.setTradeType}
      contractMode={trading.contractMode}
      setContractMode={trading.setContractMode}
      selectedDigit={trading.selectedDigit}
      setSelectedDigit={trading.setSelectedDigit}
      stake={trading.stake}
      setStake={trading.setStake}
      duration={trading.duration}
      setDuration={trading.setDuration}
      durationLimits={trading.durationLimits}
      modeProposals={trading.modeProposals}
      proposal={trading.proposal}
      isProposalLoading={trading.isProposalLoading}
      buyContract={checkedBuy}
      isBuying={trading.isBuying}
      buyResult={trading.buyResult}
      buyError={trading.buyError}
      clearBuyResult={trading.clearBuyResult}
      appConfig={appConfig}
      editMode={editMode}
      onSelect={onSelect}
      selectedKey={selectedKey}
      rearrangeMode={rearrangeMode}
      onReorder={onReorder}
    />
    </>
  );
}
 + trading.stake}
            </button>
            {trading.proposal && signalSettingsMatch && (
              <p className="text-xs text-muted-foreground">
                Quoted cost: ${trading.proposal.askPrice.toFixed(2)} · Potential payout: ${trading.proposal.payout.toFixed(2)}
              </p>
            )}
          </div>
        )}
        <button type="button" onClick={dismissSignal} className="rounded border border-border px-3 py-2">Dismiss signal</button>
      </aside>
    )}
    <DigitsView
      authState={authState}
      accounts={accounts}
      activeAccount={activeAccount}
      onLogin={login}
      onSignUp={signUp}
      onLogout={logout}
      onSwitchAccount={switchAccount}
      logoSrc={logoSrc}
      appName={appName}
      showAppName={showAppName}
      isConnected={trading.isConnected}
      isLoading={trading.isLoading}
      error={trading.error}
      symbols={trading.symbols}
      activeSymbol={trading.activeSymbol}
      selectSymbol={trading.selectSymbol}
      currentTick={trading.currentTick}
      contractDigitResult={contractDigitResult}
      lastDigit={trading.lastDigit}
      digitStats={trading.digitStats}
      pipSize={trading.pipSize}
      tradeType={trading.tradeType}
      setTradeType={trading.setTradeType}
      contractMode={trading.contractMode}
      setContractMode={trading.setContractMode}
      selectedDigit={trading.selectedDigit}
      setSelectedDigit={trading.setSelectedDigit}
      stake={trading.stake}
      setStake={trading.setStake}
      duration={trading.duration}
      setDuration={trading.setDuration}
      durationLimits={trading.durationLimits}
      modeProposals={trading.modeProposals}
      proposal={trading.proposal}
      isProposalLoading={trading.isProposalLoading}
      buyContract={checkedBuy}
      isBuying={trading.isBuying}
      buyResult={trading.buyResult}
      buyError={trading.buyError}
      clearBuyResult={trading.clearBuyResult}
      appConfig={appConfig}
      editMode={editMode}
      onSelect={onSelect}
      selectedKey={selectedKey}
      rearrangeMode={rearrangeMode}
      onReorder={onReorder}
    />
    </>
  );
}
