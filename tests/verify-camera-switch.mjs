import {chromium} from '@playwright/test';
import {createServer} from 'node:net';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {WebSocket} from 'ws';
import {createApp} from '../server/index.mjs';

const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
const origin='http://127.0.0.1:'+port;
const devices=[{id:'tablet',name:'갤럭시탭',token:'tablet-token-at-least-24-characters',color:'red'},
 {id:'fold5',name:'갤럭시 Z 폴드5',token:'fold-token-at-least-24-characters',color:'blue'}];
const app=createApp({origin,cameraToken:devices[0].token,viewerPassword:'test-password-123',secure:false,additionalCameras:[devices[1]]});
app.listen(port,'127.0.0.1');await once(app,'listening');
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:480,height:900}});
const sockets=[],timers=new Set(),starts={},stops={},paused=new Set();
try{
 for(const device of devices){
  const encoded=await page.evaluate(color=>{
   const canvas=document.createElement('canvas');canvas.width=16;canvas.height=16;
   const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,16,16);
   return canvas.toDataURL('image/jpeg').split(',')[1];
  },device.color);
  const frame=Buffer.concat([Buffer.from([0]),Buffer.from(encoded,'base64')]);
  const socket=new WebSocket(origin.replace('http','ws')+'/home-cam/ws/camera',{headers:{Authorization:'Bearer '+device.token}});
  sockets.push(socket);await once(socket,'open');let timer;
  socket.on('message',raw=>{
   const message=JSON.parse(raw.toString());
   if(message.type==='relay-start'){
    socket.send(JSON.stringify({type:'camera-state',capturing:true,facing:'back'}));
    starts[device.id]=(starts[device.id]||0)+1;
    timer=setInterval(()=>{if(socket.readyState===WebSocket.OPEN && !paused.has(device.id))socket.send(frame);},100);timers.add(timer);
   }
   if(message.type==='viewer-left'){stops[device.id]=(stops[device.id]||0)+1;clearInterval(timer);}
   if(message.type==='set-facing')socket.send(JSON.stringify({type:'camera-state',capturing:true,facing:message.facing}));
  });
 }
 await page.clock.install();
 await page.goto(origin+'/home-cam/');
 await page.locator('#password').fill('test-password-123');await page.locator('#login button').click();
 await page.waitForFunction(()=>{
  const c=document.querySelector('#relay');if(c.hidden)return false;
  const pixel=c.getContext('2d').getImageData(0,0,1,1).data;return pixel[0]>200 && pixel[2]<30;
 });
 assert.equal(await page.locator('#camera-select option').count(),2);
 await page.locator('#camera-select').selectOption('fold5');
 await page.waitForFunction(()=>{
  const c=document.querySelector('#relay');if(c.hidden)return false;
  const pixel=c.getContext('2d').getImageData(0,0,1,1).data;return pixel[2]>200 && pixel[0]<30;
 });
 assert.equal(stops.tablet,1);assert.equal(starts.fold5,1);
 await page.locator('#facing-select').selectOption('front');
 await page.waitForFunction(()=>!document.querySelector('#facing-select').disabled && document.querySelector('#facing-select').value==='front');
 assert.match(await page.locator('#frame-time').innerText(),/마지막 수신/);
 paused.add('fold5');
 await new Promise(resolve=>setTimeout(resolve,200));
 await page.clock.fastForward(7000);
 await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('영상 갱신 지연'));
 assert.equal(await page.locator('#placeholder').isVisible(),true);
 await page.clock.fastForward(15000);
 await page.clock.fastForward(1500);
 for(let i=0;i<50 && (starts.fold5||0)<2;i++)await new Promise(resolve=>setTimeout(resolve,100));
 assert.ok(starts.fold5>=2,'stalled video should restart its connection');
 paused.delete('fold5');
 await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('실시간 연결됨'));
 const stopsBeforeLogout=stops.fold5||0,startsBeforeLogout=starts.fold5;
 await page.locator('#logout').click();
 await page.waitForFunction(()=>document.querySelector('#relay').hidden);
 await new Promise(resolve=>setTimeout(resolve,100));
 assert.equal(stops.fold5,stopsBeforeLogout+1);
 await page.evaluate(()=>window.dispatchEvent(new Event('online')));
 await new Promise(resolve=>setTimeout(resolve,100));
 assert.equal(starts.fold5,startsBeforeLogout,'network recovery must not undo an explicit stop');
 console.log(JSON.stringify({cameraSelector:true,tabletFrame:true,foldFrame:true,switchStopsPrevious:true,staleVideoDetected:true,stalledStreamReconnects:true,logoutStopsSelected:true,noRestartAfterExplicitStop:true}));
}finally{
 for(const timer of timers)clearInterval(timer);
 for(const socket of sockets)socket.terminate();
 await browser.close();app.close();
}
