const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
function fixture(){
 const html=fs.readFileSync('public/mt5-terminal/index.html','utf8');
 let script=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].at(-1)[1];
 script=script.replace("window.addEventListener('DOMContentLoaded', () => {",`refreshVisibleUI=()=>{};evaluateOrdersAndPositions=()=>{};window.api={state,initMarketData,connectDeriv,applyTick,freshQuote,getCandles,cleanCandles,formatPrice,validateOrderInput};
 window.addEventListener('DOMContentLoaded', () => {`);
 const elements=new Map();let socket;
 class WS{static OPEN=1;constructor(){socket=this;this.readyState=1;this.sent=[];}send(raw){this.sent.push(JSON.parse(raw));}close(){this.readyState=3;} }
 const context={window:{addEventListener(){}},document:{getElementById(id){if(!elements.has(id))elements.set(id,{textContent:'',style:{},classList:{toggle(){}}});return elements.get(id);}},localStorage:{getItem(){return null;}},WebSocket:WS,console,setTimeout(){return 1;},clearTimeout(){},setInterval(){}};
 vm.createContext(context);vm.runInContext(script,context);
 vm.runInContext('refreshVisibleUI=()=>{};evaluateOrdersAndPositions=()=>{};',context);
 const api=context.window.api;api.initMarketData();api.connectDeriv();socket.onopen();
 const emit=d=>socket.onmessage({data:JSON.stringify(d)});
 return {api,emit,socket};
}
test('starts without invented prices; binds only symbols returned by Deriv',()=>{
 const {api,emit,socket}=fixture();assert.equal(api.formatPrice('XAUUSD',api.state.market.XAUUSD.bid),'—');
 emit({active_symbols:[{underlying_symbol:'frxXAUUSD'}]});
 assert.equal(api.state.market.XAUUSD.available,true);assert.equal(api.state.market.BTCUSD.available,false);
 assert.deepEqual(socket.sent.filter(r=>r.ticks).map(r=>r.ticks),['frxXAUUSD']);
});
test('uses live ticks exactly, rejects older/invalid quotes and blocks stale orders',()=>{
 const {api,emit}=fixture();emit({active_symbols:[{symbol:'frxXAUUSD'}]});const epoch=Math.floor(Date.now()/1000);
 emit({tick:{symbol:'frxXAUUSD',quote:4250.23,epoch,pip_size:2}});
 assert.equal(api.state.market.XAUUSD.bid,4250.23);assert.equal(api.state.market.XAUUSD.ask,4250.23);assert.equal(api.freshQuote('XAUUSD'),true);
 emit({tick:{symbol:'frxXAUUSD',quote:4200,epoch:epoch-1}});assert.equal(api.state.market.XAUUSD.bid,4250.23);
 emit({tick:{symbol:'frxXAUUSD',quote:'invalid',epoch}});assert.equal(api.state.market.XAUUSD.bid,4250.23);
 api.state.market.XAUUSD.receivedAt=Date.now()-100000;assert.equal(api.freshQuote('XAUUSD'),false);
 assert.match(api.validateOrderInput({symbol:'XAUUSD',orderType:'Market Execution',price:'BUY',volume:1}),/current Deriv quote/);
});
test('real history plus newer tick produces chart without synthetic candles',()=>{
 const {api,emit,socket}=fixture();emit({active_symbols:[{symbol:'frxXAUUSD'}]});
 assert.equal(api.getCandles('XAUUSD','H1').length,0);
 const epoch=Math.floor(Date.now()/1000);emit({tick:{symbol:'frxXAUUSD',quote:4250,epoch}});
 const req=socket.sent.find(r=>r.ticks_history);
 emit({req_id:req.req_id,candles:[{epoch:epoch-7200,open:4200,high:4220,low:4190,close:4210}]});
 const candles=api.getCandles('XAUUSD','H1');assert.equal(candles[0].open,4200);assert.equal(candles.at(-1).close,4250);
 assert.equal(candles.length,2);
 socket.onclose();assert.equal(api.freshQuote('XAUUSD'),false);
});
