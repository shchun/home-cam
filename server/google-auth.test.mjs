import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from './index.mjs';
import { allowedGoogleAccount } from './google-auth.mjs';

const clientId='123-test.apps.googleusercontent.com',origin='https://viewer.example';
const owner='owner@gmail.com';
const claims=nonce=>({sub:'google-subject-123',iss:'https://accounts.google.com',aud:clientId,
  exp:Math.floor(Date.now()/1000)+3600,email:owner,email_verified:true,nonce});

test('Google access requires a verified, unexpired, allowed Google identity',()=>{
  const allowed=new Set([owner]),valid=claims('nonce');
  assert.equal(allowedGoogleAccount(valid,clientId,allowed),true);
  for(const change of [{aud:'another-client'},{iss:'https://attacker.example'},{exp:1},{sub:''},
    {email_verified:false},{email:'stranger@gmail.com'},{email:'owner@example.com'}])
    assert.equal(allowedGoogleAccount({...valid,...change},clientId,allowed),false,JSON.stringify(change));
  assert.equal(allowedGoogleAccount({...valid,email:'owner@example.com',hd:'example.com'},clientId,new Set(['owner@example.com'])),true);
});

async function fixture(t,{allowedEmails=[owner],verify}={}){
  let payload;
  const app=createApp({cameraToken:'test-camera-secret-at-least-24-chars',origin,secure:true,
    googleClientId:clientId,googleAllowedEmails:allowedEmails,passwordEnabled:false,
    verifyGoogleToken:async credential=>{
      if(verify)return verify(credential,payload);
      if(credential!=='verified-google-token')throw Error('invalid signature');
      return payload;
    }});
  app.listen(0,'127.0.0.1');await once(app,'listening');t.after(()=>app.close());
  const base='http://127.0.0.1:'+app.address().port;
  const challenge=await fetch(base+'/home-cam/api/google-challenge');
  const nonce=(await challenge.json()).nonce,cookie=challenge.headers.get('set-cookie').split(';')[0];
  payload=claims(nonce);
  const login=(credential='verified-google-token',options={})=>fetch(base+'/home-cam/api/google-login',{
    method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json',...options.headers},
    body:JSON.stringify({credential})});
  return {base,cookie,nonce,login,setPayload:value=>{payload=value;}};
}

test('verified Google login issues the same protected viewer session and rejects replay',async t=>{
  const f=await fixture(t);
  const config=await (await fetch(f.base+'/home-cam/api/auth-config')).json();
  assert.deepEqual(config,{googleEnabled:true,googleClientId:clientId,passwordEnabled:false});
  assert.equal(JSON.stringify(config).includes(owner),false);
  const auth=await f.login();assert.equal(auth.status,200);
  const cookie=auth.headers.getSetCookie().find(value=>value.startsWith('hc_session='));
  assert.match(cookie,/HttpOnly/);assert.match(cookie,/Secure/);assert.match(cookie,/SameSite=Strict/);
  assert.equal((await fetch(f.base+'/home-cam/api/session',{headers:{Cookie:cookie.split(';')[0]}})).status,200);
  assert.equal((await f.login()).status,401);
  assert.equal((await fetch(f.base+'/home-cam/api/login',{method:'POST',headers:{Origin:origin},body:'{}'})).status,403);
});

test('Google login rejects forged tokens, missing nonce, incorrect Origin and unauthorized accounts',async t=>{
  const f=await fixture(t);
  assert.equal((await f.login('forged-token')).status,401);
  assert.equal((await f.login(undefined,{headers:{Cookie:''}})).status,401);
  assert.equal((await f.login(undefined,{headers:{Origin:'https://attacker.example'}})).status,403);
  f.setPayload({...claims(f.nonce),nonce:'wrong-nonce'});assert.equal((await f.login()).status,401);
  f.setPayload({...claims(f.nonce),email:'stranger@gmail.com'});assert.equal((await f.login()).status,403);
  f.setPayload({...claims(f.nonce),exp:1});assert.equal((await f.login()).status,403);
});

test('a Google challenge can create only one session under concurrent token replay',async t=>{
  const f=await fixture(t);
  const responses=await Promise.all([f.login(),f.login()]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,401]);
});

test('misconfigured Google access cannot start with an empty allowed-account list',()=>{
  assert.throws(()=>createApp({cameraToken:'camera-secret-at-least-24-chars',origin,googleClientId:clientId,
    googleAllowedEmails:[],passwordEnabled:false}),/allowed accounts/);
  assert.throws(()=>createApp({cameraToken:'camera-secret-at-least-24-chars',origin,passwordEnabled:false}),/login method/);
});
