import { createPublicKey, verify } from 'node:crypto';

const ISSUER='https://token.actions.githubusercontent.com';
const AUDIENCE='https://www.circletool.pro/api/signals/publish';
const REPOSITORY='kenlorde/circletool';
const REPOSITORY_ID='1379300871';
const WORKFLOW=REPOSITORY+'/.github/workflows/telegram-signals.yml@refs/heads/main';
const MANUAL_REF='refs/heads/signal-on-demand';
const MANUAL_WORKFLOW=REPOSITORY+'/.github/workflows/telegram-signal-on-demand.yml@'+MANUAL_REF;
const OWNER_ID='149295819';
const SUBJECT='repo:kenlorde@'+OWNER_ID+'/circletool@'+REPOSITORY_ID+':ref:';
const JWKS=ISSUER+'/.well-known/jwks';

function object(value:unknown): value is Record<string,unknown> {
  return !!value && typeof value==='object' && !Array.isArray(value);
}

export function validClaims(c:unknown, now=Math.floor(Date.now()/1000)):boolean {
  if (!object(c)) return false;
  const {iat,nbf,exp}=c;
  return c.iss===ISSUER && c.aud===AUDIENCE &&
    c.repository===REPOSITORY && c.repository_id===REPOSITORY_ID &&
    ((c.ref==='refs/heads/main' && c.workflow_ref===WORKFLOW &&
      c.sub===SUBJECT+'refs/heads/main' && c.event_name==='schedule') ||
     (c.ref===MANUAL_REF && c.workflow_ref===MANUAL_WORKFLOW &&
      c.sub===SUBJECT+MANUAL_REF && c.event_name==='push' && c.actor_id===OWNER_ID)) &&
    typeof iat==='number' && Number.isInteger(iat) &&
    typeof nbf==='number' && Number.isInteger(nbf) &&
    typeof exp==='number' && Number.isInteger(exp) &&
    iat<=now+30 && nbf<=now+30 && exp>now && exp>iat && exp-iat<=600;
}

export async function verifyScheduledPublisher(auth:string):Promise<boolean> {
  try {
    if (auth.length>16000 || !auth.startsWith('Bearer ')) return false;
    const token=auth.slice(7), parts=token.split('.');
    if(parts.length!==3 || parts.some(p=>!p || !/^[A-Za-z0-9_-]+$/.test(p))) return false;
    const [h,p,s]=parts;
    const header:unknown=JSON.parse(Buffer.from(h,'base64url').toString('utf8'));
    const claims:unknown=JSON.parse(Buffer.from(p,'base64url').toString('utf8'));
    if(!object(header) || header.alg!=='RS256' || typeof header.kid!=='string' ||
       header.crit!==undefined || !validClaims(claims)) return false;
    const response=await fetch(JWKS,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!response.ok) return false;
    const body:unknown=await response.json();
    if(!object(body) || !Array.isArray(body.keys)) return false;
    const key=body.keys.find(k=>object(k) && k.kid===header.kid && k.kty==='RSA' &&
      (k.use===undefined || k.use==='sig') && (k.alg===undefined || k.alg==='RS256'));
    if(!object(key) || typeof key.n!=='string' || typeof key.e!=='string') return false;
    const publicKey=createPublicKey({key:{kty:'RSA',n:key.n,e:key.e},format:'jwk'});
    return verify('RSA-SHA256',Buffer.from(h+'.'+p),publicKey,Buffer.from(s,'base64url')) && validClaims(claims);
  } catch { return false; }
}
