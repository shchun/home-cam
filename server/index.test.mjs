import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createApp } from './index.mjs';
import { localCandidate, localSdp } from './policy.mjs';

test('only private LAN and mDNS host candidates are forwarded',()=>{
  for(const ip of ['192.168.0.10','10.0.0.5','172.16.1.1','172.31.255.2','browser-123.local'])
    assert.equal(localCandidate('candidate:1 1 udp 1 '+ip+' 5000 typ host'),true,ip);
  for(const ip of ['8.8.8.8','127.0.0.1','172.15.0.1','172.32.0.1','::1','2001:db8::1','192.168.999.1'])
    assert.equal(localCandidate('candidate:1 1 udp 1 '+ip+' 5000 typ host'),false,ip);
  assert.equal(localCandidate('candidate:1 1 udp 1 192.168.1.1 5000 typ srflx'),false);
  assert.equal(localSdp('v=0\r\na=candidate:1 1 udp 1 8.8.8.8 1 typ host\r\na=candidate:2 1 udp 1 10.1.1.1 2 typ host\r\n').includes('8.8.8.8'),false);
});

test('login, authenticated signaling, role checks, logout revocation',async t=>{
  const origin='http://localhost',secret='test-camera-secret-at-least-24-chars';
  const app=createApp({cameraToken:secret,viewerPassword:'test-viewer-password',origin,secure:false});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const base='http://127.0.0.1:'+app.address().port,wsbase=base.replace('http','ws');
  const sockets=[];
  t.after(()=>{for(const socket of sockets)socket.terminate();app.close();});
  const login=password=>fetch(base+'/home-cam/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({password})});
  assert.equal((await fetch(base+'/home-cam/api/login',{method:'POST',body:'{}'})).status,403);
  assert.equal((await login('wrong')).status,401);
  const auth=await login('test-viewer-password');assert.equal(auth.status,200);
  const cookie=auth.headers.get('set-cookie').split(';')[0];
  assert.match(auth.headers.get('set-cookie'),/HttpOnly/);
  const denied=new WebSocket(wsbase+'/home-cam/ws/viewer',{origin});denied.on('error',()=>{});
  const [denial]=await once(denied,'unexpected-response'); // request emitted first
  denied.terminate();
  const camera=new WebSocket(wsbase+'/home-cam/ws/camera',{headers:{Authorization:'Bearer '+secret}});sockets.push(camera);await once(camera,'open');
  const ready=once(camera,'message');
  const viewer=new WebSocket(wsbase+'/home-cam/ws/viewer',{origin,headers:{Cookie:cookie}});sockets.push(viewer);
  const online=once(viewer,'message');await once(viewer,'open');
  assert.equal(JSON.parse((await online)[0]).online,true);
  assert.equal(JSON.parse((await ready)[0]).type,'viewer-ready');
  const offer=once(viewer,'message');
  camera.send(JSON.stringify({type:'offer',sdp:'v=0'}));
  assert.equal(JSON.parse((await offer)[0]).type,'offer');
  const answer=once(camera,'message');
  viewer.send(JSON.stringify({type:'answer',sdp:'v=0'}));
  assert.equal(JSON.parse((await answer)[0]).type,'answer');
  const left=once(camera,'message'),closed=once(viewer,'close');
  assert.equal((await fetch(base+'/home-cam/api/logout',{method:'POST',headers:{Origin:origin,Cookie:cookie}})).status,200);
  await closed;assert.equal(JSON.parse((await left)[0]).type,'viewer-left');
  const again=new WebSocket(wsbase+'/home-cam/ws/viewer',{origin,headers:{Cookie:cookie}});
  again.on('error',()=>{});const [,response]=await once(again,'unexpected-response');assert.equal(response.statusCode,401);again.terminate();
});
