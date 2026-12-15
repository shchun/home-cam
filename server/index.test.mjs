import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createApp } from './index.mjs';
import { localCandidate, localSdp, clientAddress } from './policy.mjs';

test('only private LAN and mDNS host candidates are forwarded',()=>{
  for(const ip of ['192.168.0.10','10.0.0.5','172.16.1.1','172.31.255.2','browser-123.local'])
    assert.equal(localCandidate('candidate:1 1 udp 1 '+ip+' 5000 typ host'),true,ip);
  for(const ip of ['8.8.8.8','127.0.0.1','172.15.0.1','172.32.0.1','::1','2001:db8::1','192.168.999.1'])
    assert.equal(localCandidate('candidate:1 1 udp 1 '+ip+' 5000 typ host'),false,ip);
  assert.equal(localCandidate('candidate:1 1 udp 1 192.168.1.1 5000 typ srflx'),false);
  assert.equal(localSdp('v=0\r\na=candidate:1 1 udp 1 8.8.8.8 1 typ host\r\na=candidate:2 1 udp 1 10.1.1.1 2 typ host\r\n').includes('8.8.8.8'),false);
});

test('client address trusts only a loopback proxy with one validated forwarded address',()=>{
  const request=(remote,forwarded)=>({socket:{remoteAddress:remote},headers:{'x-forwarded-for':forwarded}});
  assert.equal(clientAddress(request('127.0.0.1','198.51.100.1'),true),'198.51.100.1');
  assert.equal(clientAddress(request('127.0.0.1','198.51.100.1, 198.51.100.2'),true),null);
  assert.equal(clientAddress(request('127.0.0.1',undefined),true),null);
  assert.equal(clientAddress(request('198.51.100.2','198.51.100.1'),true),'198.51.100.2');
  assert.equal(clientAddress(request('127.0.0.1','198.51.100.1'),false),'127.0.0.1');
});

async function relayPair(t,viewerAddress='198.51.100.1'){
  const origin='http://viewer.example',secret='camera-secret-at-least-24-characters';
  const app=createApp({cameraToken:secret,viewerPassword:'viewer-password-12',origin,secure:false,trustProxy:true});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const base='http://127.0.0.1:'+app.address().port,wsbase=base.replace('http','ws');
  const sockets=[];t.after(()=>{for(const s of sockets)s.terminate();app.close();});
  const auth=await fetch(base+'/home-cam/api/login',{method:'POST',headers:{Origin:origin},body:JSON.stringify({password:'viewer-password-12'})});
  const cookie=auth.headers.get('set-cookie').split(';')[0];
  const camera=new WebSocket(wsbase+'/home-cam/ws/camera',{headers:{Authorization:'Bearer '+secret,'X-Forwarded-For':'198.51.100.1'}});
  sockets.push(camera);await once(camera,'open');
  const ready=once(camera,'message');
  const viewer=new WebSocket(wsbase+'/home-cam/ws/viewer',{origin,headers:{Cookie:cookie,'X-Forwarded-For':viewerAddress}});
  sockets.push(viewer);const online=once(viewer,'message');await once(viewer,'open');await online;await ready;
  return {app,base,camera,viewer,cookie,origin};
}

test('relay sends camera frames only after viewer selection, and logout stops it',async t=>{
  const {base,camera,viewer,cookie,origin}=await relayPair(t);
  const frame=Buffer.from([1,255,216,255,217]);
  const before=once(viewer,'message');
  camera.send(frame);camera.send(JSON.stringify({type:'offer',sdp:'v=0'}));
  assert.equal(JSON.parse((await before)[0]).type,'offer');
  const enabled=once(viewer,'message'),start=once(camera,'message');
  viewer.send(JSON.stringify({type:'relay-start'}));
  assert.equal(JSON.parse((await enabled)[0]).active,true);
  assert.equal(JSON.parse((await start)[0]).type,'relay-start');
  const received=once(viewer,'message');camera.send(frame);
  const [data,isBinary]=await received;assert.equal(isBinary,true);assert.deepEqual(data,frame);
  const closed=once(viewer,'close'),left=once(camera,'message');
  await fetch(base+'/home-cam/api/logout',{method:'POST',headers:{Origin:origin,Cookie:cookie}});
  await closed;assert.equal(JSON.parse((await left)[0]).type,'viewer-left');
});

test('authenticated remote viewers can activate relay from a different network',async t=>{
  const {viewer,camera,base,cookie}=await relayPair(t,'198.51.100.2');
  const start=once(camera,'message');
  const response=once(viewer,'message');viewer.send(JSON.stringify({type:'relay-start'}));
  const result=JSON.parse((await response)[0]);assert.equal(result.active,true);
  assert.equal(JSON.parse((await start)[0]).type,'relay-start');
  const frame=Buffer.from([0,255,216,255,217]),received=once(viewer,'message');
  camera.send(frame);assert.deepEqual((await received)[0],frame);
  const state=once(viewer,'message');camera.send(JSON.stringify({type:'camera-state',capturing:true}));
  assert.equal(JSON.parse((await state)[0]).capturing,true);
  const diagnostics=await (await fetch(base+'/home-cam/api/diagnostics',{headers:{Cookie:cookie}})).json();
  assert.equal(diagnostics.cameraCapturing,true);
});

test('login, authenticated signaling, role checks, logout revocation',async t=>{
  const origin='http://localhost',secret='test-camera-secret-at-least-24-chars';
  const app=createApp({cameraToken:secret,viewerPassword:'test-viewer-password',origin,secure:false});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const base='http://127.0.0.1:'+app.address().port,wsbase=base.replace('http','ws');
  assert.equal((await fetch(base+'/home-cam/api/diagnostics')).status,401);
  assert.equal((await fetch(base+'/home-cam/api/session')).status,401);
  const sockets=[];
  t.after(()=>{for(const socket of sockets)socket.terminate();app.close();});
  const login=password=>fetch(base+'/home-cam/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({password})});
  assert.equal((await fetch(base+'/home-cam/api/login',{method:'POST',body:'{}'})).status,403);
  assert.equal((await login('wrong')).status,401);
  const auth=await login('test-viewer-password');assert.equal(auth.status,200);
  const cookie=auth.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(base+'/home-cam/api/diagnostics',{headers:{Cookie:cookie}})).status,200);
  assert.equal((await fetch(base+'/home-cam/api/session',{headers:{Cookie:cookie}})).status,200);
  assert.match(auth.headers.get('set-cookie'),/HttpOnly/);
  const denied=new WebSocket(wsbase+'/home-cam/ws/viewer',{origin});denied.on('error',()=>{});
  const [,denial]=await once(denied,'unexpected-response');
  assert.equal(denial.statusCode,401);
  denied.terminate();
  const camera=new WebSocket(wsbase+'/home-cam/ws/camera',{headers:{Authorization:'Bearer '+secret}});sockets.push(camera);await once(camera,'open');
  const ready=once(camera,'message');
  const viewer=new WebSocket(wsbase+'/home-cam/ws/viewer',{origin,headers:{Cookie:cookie}});sockets.push(viewer);
  const online=once(viewer,'message');await once(viewer,'open');
  assert.equal(JSON.parse((await online)[0]).online,true);
  assert.equal(JSON.parse((await ready)[0]).type,'viewer-ready');
  const offer=once(viewer,'message');
  camera.send(JSON.stringify({type:'offer',sdp:'v=0\r\na=candidate:1 1 udp 1 192.168.1.20 5000 typ host\r\na=candidate:2 1 udp 1 8.8.8.8 5001 typ host\r\n'}));
  const forwardedOffer=JSON.parse((await offer)[0]);
  assert.equal(forwardedOffer.type,'offer');
  assert.match(forwardedOffer.sdp,/192\.168\.1\.20/);
  assert.equal(forwardedOffer.sdp.includes('8.8.8.8'),false);
  const answer=once(camera,'message');
  viewer.send(JSON.stringify({type:'answer',sdp:'v=0'}));
  assert.equal(JSON.parse((await answer)[0]).type,'answer');
  const duplicate=new WebSocket(wsbase+'/home-cam/ws/camera',{headers:{Authorization:'Bearer '+secret}});
  duplicate.on('error',()=>{});
  const [,conflict]=await once(duplicate,'unexpected-response');assert.equal(conflict.statusCode,409);duplicate.terminate();
  const left=once(camera,'message'),closed=once(viewer,'close');
  assert.equal((await fetch(base+'/home-cam/api/logout',{method:'POST',headers:{Origin:origin,Cookie:cookie}})).status,200);
  await closed;assert.equal(JSON.parse((await left)[0]).type,'viewer-left');
  const again=new WebSocket(wsbase+'/home-cam/ws/viewer',{origin,headers:{Cookie:cookie}});
  again.on('error',()=>{});const [,response]=await once(again,'unexpected-response');assert.equal(response.statusCode,401);again.terminate();
});

test('password throttling and exact Origin enforcement',async t=>{
  const app=createApp({cameraToken:'camera-secret-at-least-24-characters',viewerPassword:'viewer-password-12',origin:'https://viewer.example'});
  app.listen(0,'127.0.0.1');await once(app,'listening');t.after(()=>app.close());
  const base='http://127.0.0.1:'+app.address().port;
  const login=(password,origin='https://viewer.example')=>fetch(base+'/home-cam/api/login',{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({password})});
  assert.equal((await login('viewer-password-12','https://attacker.example')).status,403);
  for(let i=0;i<10;i++)assert.equal((await login('wrong-password')).status,401);
  assert.equal((await login('viewer-password-12')).status,429);
  const html=await fetch(base+'/home-cam/');assert.equal(html.status,200);
  assert.match(html.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal((await html.text()).includes('camera-secret-at-least-24-characters'),false);
});

test('viewer cannot impersonate the camera with an SDP offer',async t=>{
  const origin='http://viewer.example';
  const app=createApp({cameraToken:'camera-secret-at-least-24-characters',viewerPassword:'viewer-password-12',origin,secure:false});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const base='http://127.0.0.1:'+app.address().port;
  const response=await fetch(base+'/home-cam/api/login',{method:'POST',headers:{Origin:origin},body:JSON.stringify({password:'viewer-password-12'})});
  const socket=new WebSocket(base.replace('http','ws')+'/home-cam/ws/viewer',{origin,headers:{Cookie:response.headers.get('set-cookie').split(';')[0]}});
  t.after(()=>{socket.terminate();app.close();});
  await once(socket,'open');const closed=once(socket,'close');
  socket.send(JSON.stringify({type:'offer',sdp:'v=0'}));
  assert.equal((await closed)[0],1008);
});
