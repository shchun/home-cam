import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import {createApp} from './index.mjs';

test('two camera devices have isolated control, video, and capture state',{timeout:10000},async t=>{
  const tabletToken='tablet-token-at-least-24-characters',foldToken='fold-token-at-least-24-characters',origin='http://viewer.example';
  const app=createApp({cameraToken:tabletToken,viewerPassword:'viewer-password-12',origin,secure:false,
    additionalCameras:[{id:'fold5',name:'갤럭시 Z 폴드5',token:foldToken}]});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const base='http://127.0.0.1:'+app.address().port,wsbase=base.replace('http','ws'),sockets=[];
  t.after(()=>{for(const socket of sockets)socket.terminate();app.close();});
  assert.equal((await fetch(base+'/home-cam/api/cameras')).status,401);
  const login=await fetch(base+'/home-cam/api/login',{method:'POST',headers:{Origin:origin},body:JSON.stringify({password:'viewer-password-12'})});
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const list=async()=>await(await fetch(base+'/home-cam/api/cameras',{headers:{Cookie:cookie}})).json();
  async function camera(token){
    const ws=new WebSocket(wsbase+'/home-cam/ws/camera',{headers:{Authorization:'Bearer '+token}});sockets.push(ws);await once(ws,'open');return ws;
  }
  const tablet=await camera(tabletToken),fold=await camera(foldToken);
  const listing=await list();assert.deepEqual(listing.cameras.map(c=>[c.id,c.online]),[['tablet',true],['fold5',true]]);
  assert.equal(JSON.stringify(listing).includes(tabletToken),false);assert.equal(JSON.stringify(listing).includes(foldToken),false);
  async function viewer(id,device){
    const ready=once(device,'message');
    const ws=new WebSocket(wsbase+'/home-cam/ws/viewer?camera='+id,{origin,headers:{Cookie:cookie}});
    sockets.push(ws);const online=once(ws,'message');await once(ws,'open');
    assert.equal(JSON.parse((await online)[0]).id,id);assert.equal(JSON.parse((await ready)[0]).type,'viewer-ready');
    const ack=once(ws,'message'),start=once(device,'message');
    ws.send(JSON.stringify({type:'relay-start'}));
    assert.equal(JSON.parse((await ack)[0]).active,true);assert.equal(JSON.parse((await start)[0]).type,'relay-start');
    return ws;
  }
  const tabletViewer=await viewer('tablet',tablet),foldViewer=await viewer('fold5',fold);
  const switchCommand=once(fold,'message');
  foldViewer.send(JSON.stringify({type:'set-facing',facing:'front'}));
  assert.deepEqual(JSON.parse((await switchCommand)[0]),{type:'set-facing',facing:'front'});
  const facingState=once(foldViewer,'message');
  fold.send(JSON.stringify({type:'camera-state',capturing:true,facing:'front'}));
  assert.equal(JSON.parse((await facingState)[0]).facing,'front');
  const tabletFrame=Buffer.from([0,255,216,1,255,217]),foldFrame=Buffer.from([1,255,216,2,255,217]);
  const tabletImage=once(tabletViewer,'message'),foldImage=once(foldViewer,'message');
  tablet.send(tabletFrame);fold.send(foldFrame);
  assert.deepEqual((await tabletImage)[0],tabletFrame);assert.deepEqual((await foldImage)[0],foldFrame);
  const state=once(foldViewer,'message');fold.send(JSON.stringify({type:'camera-state',capturing:true}));await state;
  const states=(await list()).cameras;assert.equal(states.find(c=>c.id==='fold5').capturing,true);assert.equal(states.find(c=>c.id==='tablet').capturing,false);
  const left=once(fold,'message');foldViewer.close();assert.equal(JSON.parse((await left)[0]).type,'viewer-left');
  const stillTablet=once(tabletViewer,'message');tablet.send(tabletFrame);assert.deepEqual((await stillTablet)[0],tabletFrame);
  const sessionClosed=once(tabletViewer,'close'),tabletLeft=once(tablet,'message');
  await fetch(base+'/home-cam/api/logout',{method:'POST',headers:{Origin:origin,Cookie:cookie}});
  await sessionClosed;assert.equal(JSON.parse((await tabletLeft)[0]).type,'viewer-left');
});

test('camera device configuration rejects duplicate credentials or IDs',()=>{
  const config={cameraToken:'tablet-token-at-least-24-characters',viewerPassword:'viewer-password-12',origin:'http://viewer.example'};
  assert.throws(()=>createApp({...config,additionalCameras:[{id:'tablet',name:'duplicate',token:'different-token-at-least-24-chars'}]}),/unique/);
  assert.throws(()=>createApp({...config,additionalCameras:[{id:'fold5',name:'duplicate',token:config.cameraToken}]}),/unique/);
  assert.throws(()=>createApp({...config,additionalCameras:[{name:'missing id',token:'different-token-at-least-24-chars'}]}),/valid/);
});
