# Circletool Gold EA for Deriv MT5

This integration is a new, independently operated Expert Advisor (EA). It is
not a Deriv or MetaQuotes product. It uses the Circletool gold scoring formulas
with the default parameters, scoring the last completed candle. It requests
a fresh Deriv public gold quote for entry/SL/TP levels. Chart overrides, custom
indicators, and the browser's lot setting do not change the EA. The EA's Lots
input controls actual order size. MT5 uses one take-profit per position, selected
with TakeProfitLevel (1, 2 or 3).

## Before enabling orders

1. In the Circletool Vercel project, add a production environment variable
   named CIRCLETOOL_MT5_BRIDGE_TOKEN containing a private random value of at
   least 32 characters. Redeploy after setting it. Keep it out of GitHub and
   messages. Generate it with a password manager or a cryptographically secure
   random generator. Anyone with the token can read this signal endpoint.
2. On a Windows computer or Windows VPS, install official MT5 for your Deriv
   account. Open MetaEditor. Copy downloads/CircletoolGoldEA.mq5 into
   MQL5/Experts in the terminal's data folder, open it in MetaEditor and compile
   with F7. Resolve any compiler errors before proceeding.
3. In MT5, open Tools > Options > Expert Advisors. Allow WebRequest for
   https://www.circletool.pro. Attach the compiled EA to the Deriv gold chart
   (the symbol must contain XAU or GOLD). Enter the private BridgeToken in its
   inputs. Choose SignalTimeframe, Lots and TakeProfitLevel. Verify the broker's
   symbol specifications and lot increments.
4. Test on a demo account first. EnableOrders defaults to false. On demo,
   set EnableOrders=true and check the chart status and Experts/Journal logs.
   Confirm the endpoint responds, signals match expectations and the broker
   accepts SL/TP. WebRequest is unavailable in the MT5 Strategy Tester.
5. To trade a real account after testing, deliberately set BOTH EnableOrders
   and AllowRealAccount to true, and enable algorithmic trading in MT5.
   Review MaxRiskPercent, MaxTradesPerDay, MaxSpreadPoints,
   MaxQuoteDifference and DeviationPoints before doing so. These checks are
   estimates, and slippage, gaps and fees can increase losses. Disable
   EnableOrders or remove the EA to stop new trades. Existing positions remain
   open and must be managed separately.

## Phone and hosting

The phone MT5 app can display trades. Run the EA in desktop MT5 on a Windows
VPS or computer. A phone can access a Windows VPS with Remote Desktop. Use one
running instance per account and symbol to avoid duplicate trading. The
per-candle lock is local to a single MT5 terminal and cannot coordinate separate
VPS instances. One trade attempt is allowed per completed signal candle, and
existing orders or positions on the symbol block new orders. There is no automatic
retry after a rejected order on that candle.

MetaTrader's managed virtual hosting may also run an MQL5 EA after migration
from a desktop terminal. Verify WebRequest access and migration settings first.
Neither hosting nor a broker account is provisioned by this project.

## Operational notes

The signal API is GET /api/mt5/gold-signal?tf=1H with an Authorization: Bearer
header. Supported timeframes are 15M, 1H, 4H and 1D. It returns a versioned
pipe-delimited record. Stale quotes, missing history and upstream failures
produce no tradable signal. Broker prices and chart prices may differ. The EA
rejects excessive differences and applies the selected SL/TP only when
broker stop rules permit. A signal is an estimate and does not guarantee profit.
