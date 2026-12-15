#property copyright "Circletool"
#property version "1.00"
#property description "Circletool gold signal bridge for Deriv MT5. Trading is OFF by default."
#include <Trade/Trade.mqh>

input string BridgeToken = "";                  // Private Circletool bridge token
input string SignalTimeframe = "1H";            // 15M, 1H, 4H, 1D
input double Lots = 0.01;                        // Broker lots
input int TakeProfitLevel = 1;                  // 1, 2 or 3
input bool EnableOrders = false;                 // Master switch
input bool AllowRealAccount = false;             // Explicit live-account opt-in
input double MaxRiskPercent = 1.0;              // Estimated equity risk per order
input int MaxTradesPerDay = 3;                   // This EA, this symbol
input int MaxSpreadPoints = 100;                // Broker points
input double MaxQuoteDifference = 3.0;          // Gold price units
input int DeviationPoints = 20;
input ulong MagicNumber = 73519021;

CTrade trade;
string symbol_name, bar_key;
string endpoint = "https://www.circletool.pro/api/mt5/gold-signal";

int TfSeconds()
{
   if(SignalTimeframe=="15M") return 900;
   if(SignalTimeframe=="1H") return 3600;
   if(SignalTimeframe=="4H") return 14400;
   if(SignalTimeframe=="1D") return 86400;
   return 0;
}
bool GoldSymbol(string name)
{
   StringToUpper(name);
   return StringFind(name,"XAU")>=0 || StringFind(name,"GOLD")>=0;
}
void Status(string message)
{
   Comment("Circletool Gold EA\n",message,"\nLots: ",DoubleToString(Lots,4),
           "\nOrders: ",EnableOrders ? "enabled" : "OFF",
           " | Real: ",AllowRealAccount ? "enabled" : "OFF");
}
bool AccountAllowed()
{
   ENUM_ACCOUNT_TRADE_MODE mode=(ENUM_ACCOUNT_TRADE_MODE)AccountInfoInteger(ACCOUNT_TRADE_MODE);
   if(mode==ACCOUNT_TRADE_MODE_DEMO) return true;
   return mode==ACCOUNT_TRADE_MODE_REAL && AllowRealAccount;
}
bool SymbolHasExposure()
{
   for(int i=PositionsTotal()-1;i>=0;i--)
      if(PositionGetTicket(i)!=0 && PositionGetString(POSITION_SYMBOL)==symbol_name) return true;
   for(int i=OrdersTotal()-1;i>=0;i--)
      if(OrderGetTicket(i)!=0 && OrderGetString(ORDER_SYMBOL)==symbol_name) return true;
   return false;
}
int TradesToday()
{
   MqlDateTime dt;
   TimeToStruct(TimeCurrent(),dt);
   dt.hour=0; dt.min=0; dt.sec=0;
   if(!HistorySelect(StructToTime(dt),TimeCurrent())) return -1;
   ulong seen[];
   int count=0;
   for(int i=0;i<HistoryDealsTotal();i++)
   {
      ulong deal=HistoryDealGetTicket(i);
      if(deal==0 || HistoryDealGetString(deal,DEAL_SYMBOL)!=symbol_name ||
         (ulong)HistoryDealGetInteger(deal,DEAL_MAGIC)!=MagicNumber) continue;
      ENUM_DEAL_ENTRY entry=(ENUM_DEAL_ENTRY)HistoryDealGetInteger(deal,DEAL_ENTRY);
      if(entry!=DEAL_ENTRY_IN && entry!=DEAL_ENTRY_INOUT) continue;
      ulong order=(ulong)HistoryDealGetInteger(deal,DEAL_ORDER);
      bool duplicate=false;
      for(int j=0;j<count;j++) if(seen[j]==order) { duplicate=true; break; }
      if(!duplicate) { ArrayResize(seen,count+1); seen[count++]=order; }
   }
   return count;
}
bool ValidLots()
{
   double lo=SymbolInfoDouble(symbol_name,SYMBOL_VOLUME_MIN);
   double hi=SymbolInfoDouble(symbol_name,SYMBOL_VOLUME_MAX);
   double step=SymbolInfoDouble(symbol_name,SYMBOL_VOLUME_STEP);
   return MathIsValidNumber(Lots) && step>0 && Lots>=lo && Lots<=hi &&
          MathAbs(Lots/step-MathRound(Lots/step))<0.000001;
}
double PriceOnTick(double price,bool round_up)
{
   double tick=SymbolInfoDouble(symbol_name,SYMBOL_TRADE_TICK_SIZE);
   if(tick<=0) return 0;
   double units=price/tick;
   double rounded=round_up ? MathCeil(units-1e-8) : MathFloor(units+1e-8);
   return NormalizeDouble(rounded*tick,(int)SymbolInfoInteger(symbol_name,SYMBOL_DIGITS));
}
bool FetchSignal(string &parts[])
{
   char data[], result[];
   string response_headers;
   string url=endpoint+"?tf="+SignalTimeframe;
   string headers="Authorization: Bearer "+BridgeToken+"\r\n";
   ResetLastError();
   int code=WebRequest("GET",url,headers,22000,data,result,response_headers);
   if(code!=200)
   {
      Status(code==-1 ? "Bridge request failed. Check WebRequest allowlist and connection." :
                         "Bridge unavailable (HTTP "+IntegerToString(code)+").");
      return false;
   }
   string body=CharArrayToString(result,0,WHOLE_ARRAY,CP_UTF8);
   StringTrimLeft(body); StringTrimRight(body);
   return StringSplit(body,StringGetCharacter("|",0),parts)==11 && parts[0]=="CT1" && parts[1]==SignalTimeframe;
}
void ProcessSignal()
{
   if(!EnableOrders) { Status("Orders disabled. EnableOrders is OFF."); return; }
   if(!AccountAllowed()) { Status("Real-account trading is disabled."); return; }
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED) ||
      !AccountInfoInteger(ACCOUNT_TRADE_ALLOWED) || !AccountInfoInteger(ACCOUNT_TRADE_EXPERT))
   { Status("Algo trading is not allowed by terminal or broker."); return; }
   if(!ValidLots()) { Status("Lots do not match the broker's volume limits."); return; }
   if(SymbolHasExposure()) { Status("An order or position already exists on this symbol."); return; }
   int today=TradesToday();
   if(today<0 || today>=MaxTradesPerDay) { Status("Daily trade limit reached or history unavailable."); return; }

   string p[];
   if(!FetchSignal(p)) { Status("No valid bridge response. Check configuration."); return; }
   if(p[2]!="BUY" && p[2]!="SELL") { Status("Circletool has no confirmed signal."); return; }
   bool buy=p[2]=="BUY";
   long quote_time=StringToInteger(p[3]), bar_time=StringToInteger(p[4]);
   long now=(long)TimeGMT();
   if(quote_time<=0 || now-quote_time>90 || quote_time>now+30 || bar_time<=0 ||
      bar_time+TfSeconds()>now+30 || now-(bar_time+TfSeconds())>TfSeconds()+120)
   { Status("Signal is stale."); return; }
   int score=(int)StringToInteger(p[10]);
   if((buy && score<20) || (!buy && score> -20)) { Status("Signal score is too low."); return; }

   double entry=StringToDouble(p[5]), sl=StringToDouble(p[6]);
   double tp=StringToDouble(p[6+TakeProfitLevel]);
   if(!MathIsValidNumber(entry) || !MathIsValidNumber(sl) || !MathIsValidNumber(tp) ||
      entry<=0 || sl<=0 || tp<=0 || (buy && !(sl<entry && tp>entry)) ||
      (!buy && !(sl>entry && tp<entry))) { Status("Invalid signal prices."); return; }
   MqlTick tick;
   if(!SymbolInfoTick(symbol_name,tick) || tick.bid<=0 || tick.ask<tick.bid)
   { Status("Broker quote unavailable."); return; }
   if(TimeTradeServer()>0 && TimeTradeServer()-tick.time>30) { Status("Broker quote is stale."); return; }
   double point=SymbolInfoDouble(symbol_name,SYMBOL_POINT);
   if(point<=0 || (tick.ask-tick.bid)/point>MaxSpreadPoints ||
      MathAbs((tick.ask+tick.bid)/2-entry)>MaxQuoteDifference)
   { Status("Spread or broker price difference exceeds limit."); return; }
   double price=buy ? tick.ask : tick.bid;
   sl=PriceOnTick(sl,!buy);
   tp=PriceOnTick(tp,buy);
   double minstop=SymbolInfoInteger(symbol_name,SYMBOL_TRADE_STOPS_LEVEL)*point;
   if(sl<=0 || tp<=0 || (buy && (sl>=tick.bid || tp<=tick.ask ||
      tick.bid-sl<minstop || tp-tick.bid<minstop)) ||
      (!buy && (sl<=tick.ask || tp>=tick.bid || sl-tick.ask<minstop || tick.ask-tp<minstop)))
   { Status("Broker stop-distance rules are not met."); return; }
   ENUM_ORDER_TYPE side=buy ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
   double loss=0, margin=0, equity=AccountInfoDouble(ACCOUNT_EQUITY);
   if(equity<=0 || !OrderCalcProfit(side,symbol_name,Lots,price,sl,loss) ||
      loss>=0 || -loss>equity*MaxRiskPercent/100.0 ||
      !OrderCalcMargin(side,symbol_name,Lots,price,margin) ||
      margin>AccountInfoDouble(ACCOUNT_MARGIN_FREE))
   { Status("Risk or margin check failed."); return; }

   // Reserve the closed candle before sending. A failed order is not retried
   // on this candle. This lock is shared within one MT5 terminal.
   if(SymbolHasExposure()) { Status("Exposure appeared before order submission."); return; }
   double previous=GlobalVariableGet(bar_key);
   if(previous>=(double)bar_time ||
      !GlobalVariableSetOnCondition(bar_key,(double)bar_time,previous))
   { Status("This candle was already processed."); return; }
   GlobalVariablesFlush();
   string tag="CTG:"+SignalTimeframe+":"+IntegerToString(bar_time);
   bool sent=buy ? trade.Buy(Lots,symbol_name,0,sl,tp,tag) : trade.Sell(Lots,symbol_name,0,sl,tp,tag);
   uint rc=trade.ResultRetcode();
   if(sent && (rc==TRADE_RETCODE_DONE || rc==TRADE_RETCODE_DONE_PARTIAL || rc==TRADE_RETCODE_PLACED))
      Status("Order accepted by broker.");
   else Status("Order rejected. Code "+IntegerToString((int)rc)+". No retry on this candle.");
}
int OnInit()
{
   symbol_name=_Symbol;
   if(!GoldSymbol(symbol_name) || TfSeconds()==0 || TakeProfitLevel<1 || TakeProfitLevel>3 ||
      Lots<=0 || MaxRiskPercent<=0 || MaxRiskPercent>100 || MaxTradesPerDay<1 ||
      MaxSpreadPoints<1 || MaxQuoteDifference<=0 || DeviationPoints<0 || StringLen(BridgeToken)<32)
      return INIT_PARAMETERS_INCORRECT;
   bar_key="CTG_"+IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN))+"_"+symbol_name+"_"+SignalTimeframe;
   if(StringLen(bar_key)>63) return INIT_PARAMETERS_INCORRECT;
   if(!GlobalVariableCheck(bar_key)) GlobalVariableSet(bar_key,0);
   trade.SetExpertMagicNumber(MagicNumber);
   trade.SetDeviationInPoints(DeviationPoints);
   trade.SetTypeFillingBySymbol(symbol_name);
   trade.SetAsyncMode(false);
   EventSetTimer(60);
   Status("Ready. Checking every 60 seconds.");
   return INIT_SUCCEEDED;
}
void OnTimer() { ProcessSignal(); }
void OnDeinit(const int reason) { EventKillTimer(); Comment(""); }
