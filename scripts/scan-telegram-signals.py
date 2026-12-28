"""Read-only Deriv scanner. No trade placement, no secret output."""
import asyncio
import datetime as dt
import base64
import decimal
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.request
import urllib.parse
import websockets

MARKETS = ("R_10", "R_25", "R_50", "R_75", "1HZ10V", "1HZ100V")
EAT = dt.timezone(dt.timedelta(hours=3))
def score(digits):
    hits = [int(b < 7) for a, b in zip(digits, digits[1:]) if a == 0]
    n = len(hits)
    if not n:
        return 0, 0, 0.0
    k = sum(hits)
    p, z = k/n, 2.64
    lower = (p+z*z/(2*n)-z*math.sqrt(p*(1-p)/n+z*z/(4*n*n)))/(1+z*z/n)
    return n, k, lower

async def scan_once():
    data = {s:{} for s in MARKETS}
    async with websockets.connect("wss://api.derivws.com/trading/v1/options/ws/public",open_timeout=15,close_timeout=2) as ws:
        for i,s in enumerate(MARKETS):
            requests = [{"ticks_history":s,"count":2000,"end":"latest","style":"ticks"},
                        {"ticks":s},{"proposal":1,"amount":1,"basis":"stake","contract_type":"DIGITUNDER","currency":"USD","duration":1,"duration_unit":"t","barrier":"7","underlying_symbol":s}]
            for j,req in enumerate(requests):
                req["req_id"]=i*3+j+1
                await ws.send(json.dumps(req))
        for _ in range(len(MARKETS)*3):
            r=json.loads(await asyncio.wait_for(ws.recv(),15),parse_float=decimal.Decimal)
            i=(r.get("req_id",0)-1)//3
            if i<0 or i>=len(MARKETS) or "error" in r:
                continue
            data[MARKETS[i]][r.get("msg_type")]=r
    candidates=[]
    valid_markets=0
    now=time.time()
    for s,v in data.items():
        if not {"history","tick","proposal"}<=v.keys():
            print(s, "missing data"); continue
        h,t,p=v["history"]["history"],v["tick"]["tick"],v["proposal"]["proposal"]
        times,prices=h["times"],h["prices"]
        precision=t.get("pip_size")
        if (len(times)!=2000 or len(prices)!=2000 or t.get("symbol")!=s or
            not isinstance(precision,int) or not 0<=precision<=8 or
            any(b<=a for a,b in zip(times,times[1:])) or
            any(abs(now-float(x))>30 for x in (times[-1],t.get("epoch",0),p.get("spot_time",0)))):
            print(s,"stale or invalid ticks"); continue
        q=decimal.Decimal(str(p["ask_price"])); payout=decimal.Decimal(str(p["payout"]))
        if q<=0 or payout<=q:
            continue
        ds=[int(format(decimal.Decimal(str(x)),f".{precision}f")[-1]) for x in prices]
        train,hold=score(ds[:1000]),score(ds[1000:])
        be=float(q/payout)
        valid_markets+=1
        print(s, "train", train[:2], "holdout", hold[:2], "break-even", round(be,4))
        if min(train[0],hold[0])>0:
            enough=min(train[0],hold[0])>=75
            tier=2 if enough and min(train[2],hold[2])>be else (
                 1 if enough and min(train[1]/train[0],hold[1]/hold[0])>be else 0)
            margin=min(train[1]/train[0],hold[1]/hold[0])-be
            candidates.append((tier,margin,min(train[2],hold[2])-be,s,train,hold,float(q),float(payout)))
    if valid_markets != len(MARKETS):
        raise RuntimeError(f'Live scan incomplete: {valid_markets}/{len(MARKETS)} markets validated')
    print(f'Live data verified for {valid_markets}/{len(MARKETS)} markets')
    if not candidates:
        raise RuntimeError('No valid trigger observations; cannot rank a setup')
    return max(candidates)

async def scan():
    # Retry only the read-only live scan, never an ambiguous Telegram publication.
    for attempt in range(1,4):
        try:
            print(f'Live scan attempt {attempt}/3',flush=True)
            return await asyncio.wait_for(scan_once(),timeout=35)
        except Exception as exc:
            print(f'Live scan attempt {attempt} failed: {type(exc).__name__}: {exc}',file=sys.stderr,flush=True)
            if attempt==3:
                raise RuntimeError('Live data unavailable after three attempts; no signal published') from None
            await asyncio.sleep((3,8)[attempt-1])

async def main():
    event=os.environ.get('GITHUB_EVENT_NAME')
    manual=event=='push' and os.environ.get('GITHUB_REF')=='refs/heads/signal-on-demand' and os.environ.get('GITHUB_ACTOR_ID')=='149295819' and os.environ.get('DERIV_MANUAL_SCAN')=='true'
    dry=event!='schedule' and not manual
    request_id=None
    if manual:
        with open('signal-requests/current.json',encoding='utf-8') as f:
            request=json.load(f)
        request_id=request.get('id')
        if request.get("diagnostic") is True:
            for host in ("https://www.circletool.pro", "https://circletool-production.kenotis515.chatgpt.site"):
                url=host+"/api/signals/resolve?token=invalid"
                try:
                    with urllib.request.urlopen(url,timeout=12) as response:
                        print("Publisher diagnostic",host,response.status,response.headers.get("Content-Type"),flush=True)
                except urllib.error.HTTPError as exc:
                    raw=exc.read(600).decode("utf-8",errors="replace")
                    print("Publisher diagnostic",host,exc.code,exc.headers.get("Content-Type"),"server",exc.headers.get("Server"),"body",raw[:500],flush=True)
            token_url=os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"]
            query=urllib.parse.urlencode({"audience":"https://www.circletool.pro/api/signals/publish"})
            token_request=urllib.request.Request(token_url+("&" if "?" in token_url else "?")+query,headers={"Authorization":"Bearer "+os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]})
            with urllib.request.urlopen(token_request,timeout=10) as response:
                oidc=json.load(response)["value"]
            url="https://www.circletool.pro/api/signals/publish"
            for label,headers in (("no-auth",{}),("invalid-auth",{"Authorization":"Bearer deliberately-invalid"}),("github-oidc",{"Authorization":"Bearer "+oidc})):
                request=urllib.request.Request(url,data=b"{}",headers={"Content-Type":"application/json",**headers},method="POST")
                try:
                    with urllib.request.urlopen(request,timeout=12) as response:
                        print("POST diagnostic",label,response.status,response.headers.get("Content-Type"),flush=True)
                except urllib.error.HTTPError as exc:
                    raw=exc.read(500).decode("utf-8",errors="replace").replace(oidc,"[redacted]")
                    print("POST diagnostic",label,exc.code,exc.headers.get("Content-Type"),"server",exc.headers.get("Server"),"body",raw[:300],flush=True)
            print("Diagnostic only: no signal posted.")
            return
        age=time.time()-float(request.get('requested_at',0))
        if not isinstance(request_id,str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,32}',request_id) or not -30<=age<=300:
            raise RuntimeError('Manual request is absent, invalid or stale; no post.')
    if not dry:
        now=dt.datetime.now(EAT)
        if not manual and (now.hour not in (10,14,18) or now.minute>=7):
            print('Scheduled runner started too late; no post.'); return
        if os.environ.get('GITHUB_RUN_ATTEMPT','1')!='1':
            print('Retry workflow skipped to prevent duplicate publication.'); return
    result=await scan()
    tier,_,_,s,train,hold,ask,payout=result
    confidence=('watch-only','low-confidence','validated')[tier]
    print('Ranked candidate:',s,confidence,'training',train[:2],'holdout',hold[:2], 'break-even',round(ask/payout,4))
    now=dt.datetime.now(EAT)
    window=now.replace(minute=0,second=0,microsecond=0)
    end=(now if manual else window)+dt.timedelta(minutes=10)
    if dry:
        print('Dry run: ranked signal candidate available; no post.'); return
    if not manual and (window.hour not in (10,14,18) or end-now<dt.timedelta(minutes=3)):
        print("Outside timely publication window; no post."); return
    if os.environ.get("GITHUB_RUN_ATTEMPT","1")!="1":
        print("Retry run skipped to prevent duplicate publication."); return
    token_url=os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"]
    query=urllib.parse.urlencode({"audience":"https://www.circletool.pro/api/signals/publish"})
    token_request=urllib.request.Request(token_url+("&" if "?" in token_url else "?")+query,
        headers={"Authorization":"Bearer "+os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]})
    with urllib.request.urlopen(token_request,timeout=10) as response:
        key=json.load(response)["value"]
    claims_part=key.split(".")[1]
    claims=json.loads(base64.urlsafe_b64decode(claims_part+"="*(-len(claims_part)%4)))
    print("Publisher identity:",json.dumps({k:claims.get(k) for k in ("iss","aud","sub","repository","repository_id","ref","workflow_ref","actor_id","event_name","iat","nbf","exp")}),flush=True)
    if dt.datetime.now(EAT)>=end-dt.timedelta(minutes=2):
        print('Publishing authorization arrived too late; no post.'); return
    body={"id":("DC-MANUAL-"+request_id) if manual else "DC-"+window.strftime("%Y%m%d-%H%M"),"market":s,"mode":"DIGITUNDER","barrier":7,
          "entryDigit":0,"duration":1,"issuedAt":int(now.timestamp()*1000),"expiresAt":int(end.timestamp()*1000),
          "sample":hold[0],"hits":hold[1],"trainingSample":train[0],"trainingHits":train[1],
          "confidence":confidence,"ask":ask,"payout":payout}
    request=urllib.request.Request("https://circletool-production.kenotis515.chatgpt.site/api/signals/publish",data=json.dumps(body).encode(),
                                  headers={"Content-Type":"application/json","Authorization":"Bearer "+key},method="POST")
    try:
        with urllib.request.urlopen(request,timeout=20) as response:
            data=json.load(response)
        if not data.get("messageId"):
            raise RuntimeError("No confirmed Telegram message ID")
        print("Telegram accepted signal",body["id"])
    except urllib.error.HTTPError as exc:
        print('Publisher HTTP status:',exc.code,'host:',urllib.parse.urlsplit(exc.geturl()).hostname,file=sys.stderr)
        sys.exit(1)
    except Exception as exc:
        print('Publisher error type:',type(exc).__name__,file=sys.stderr)
        print("Publication status unknown or failed. Check Telegram before retrying.",file=sys.stderr)
        sys.exit(1)

if __name__=="__main__":
    asyncio.run(main())
