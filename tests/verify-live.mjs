import {chromium} from '@playwright/test';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const env=Object.fromEntries(readFileSync('.env','utf8').trim().split(/\r?\n/).map(line=>{const i=line.indexOf('=');return [line.slice(0,i),line.slice(i+1)];}));
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const page=await browser.newPage({viewport:{width:1280,height:960}});
await page.addInitScript(()=>{
  window.testPeers=[];
  const Original=window.RTCPeerConnection;
  window.RTCPeerConnection=class extends Original{constructor(...args){super(...args);window.testPeers.push(this);}};
});
page.on('pageerror',e=>console.log('Page error:',e.message));
page.on('console',msg=>{if(msg.type()==='error')console.log('Browser error:',msg.text());});
try{
  await page.goto(env.HOME_CAM_ORIGIN+'/home-cam/');
  if(await page.title()!=='Home Cam')throw Error('Unexpected viewer application');
  if(await page.evaluate(()=>!!navigator.serviceWorker?.controller))throw Error('Unexpected service worker controls the viewer');
  await page.locator('#password').fill('incorrect-password');
  await page.locator('#login button').click();
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('비밀번호를 확인'));
  await page.locator('#password').fill(env.HOME_CAM_VIEWER_PASSWORD);
  await page.locator('#login button').click();
  await page.waitForFunction(()=>document.querySelector('#video').videoWidth>0,{},{timeout:45000});
  const samples=[];
  for(let i=0;i<3;i++){
    samples.push(await page.evaluate(async()=>{
      const pc=window.testPeers.at(-1), stats=[...await pc.getStats()].map(([,value])=>value);
      const inbound=stats.find(s=>s.type==='inbound-rtp' && s.kind==='video');
      const pair=stats.find(s=>s.type==='candidate-pair' && s.nominated && s.state==='succeeded');
      const local=stats.find(s=>s.id===pair?.localCandidateId),remote=stats.find(s=>s.id===pair?.remoteCandidateId);
      return {state:pc.connectionState,width:document.querySelector('video').videoWidth,height:document.querySelector('video').videoHeight,
        framesDecoded:inbound?.framesDecoded,bytesReceived:inbound?.bytesReceived,fps:inbound?.framesPerSecond,
        localType:local?.candidateType,remoteType:remote?.candidateType,protocol:local?.protocol};
    }));
    await page.waitForTimeout(2000);
  }
  if(samples[2].framesDecoded<=samples[0].framesDecoded)throw Error('Frames not increasing');
  await page.screenshot({path:'artifacts/viewer-private.png'});
  await page.locator('#fullscreen').click();
  const fullscreen=await page.evaluate(()=>!!document.fullscreenElement);
  if(fullscreen)await page.evaluate(()=>document.exitFullscreen());
  await page.locator('#reconnect').click();
  await page.waitForFunction(()=>document.querySelector('#video').videoWidth>0,{},{timeout:30000});
  let lifecycle=null;
  if(process.env.HOME_CAM_ADB_SERIAL){
    const adb=(...args)=>execFileSync('adb',['-s',process.env.HOME_CAM_ADB_SERIAL,...args],{stdio:'pipe'});
    const tap=predicate=>{
      adb('shell','uiautomator','dump','/sdcard/homecam-ui.xml');
      const xml=adb('shell','cat','/sdcard/homecam-ui.xml').toString();
      const element=[...xml.matchAll(/<node\b[^>]*>/g)].map(m=>m[0]).find(predicate);
      if(!element)throw Error('Home Cam UI element unavailable');
      const b=/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(element).slice(1).map(Number);
      adb('shell','input','tap',String(Math.floor((b[0]+b[2])/2)),String(Math.floor((b[1]+b[3])/2)));
    };
    const start=()=>{
      tap(n=>n.includes('class="android.widget.EditText"') && n.includes('password="true"'));
      adb('shell','input','text',env.HOME_CAM_CAMERA_TOKEN);
      adb('shell','input','keyevent','111');
      tap(n=>n.includes('text="촬영 시작"'));
    };
    tap(n=>n.includes('text="촬영 중지"'));
    await page.waitForFunction(()=>document.querySelector('#video').srcObject===null);
    start();
    await page.waitForFunction(()=>document.querySelector('#video').videoWidth>0,{},{timeout:30000});
    adb('shell','input','keyevent','KEYCODE_HOME');
    await page.waitForFunction(()=>document.querySelector('#video').srcObject===null);
    adb('shell','am','start','-n','local.homecam/.MainActivity');
    start();
    await page.waitForFunction(()=>document.querySelector('#video').videoWidth>0,{},{timeout:30000});
    lifecycle={stopAndRestart:true,backgroundStopsCapture:true,returnAndRestart:true};
  }
  await page.locator('#logout').click();
  await page.waitForFunction(()=>document.querySelector('#video').srcObject===null && !document.querySelector('#login').hidden);
  const result={testedAt:new Date().toISOString(),samples,fullscreen,reconnect:true,logout:true,wrongPasswordRejected:true,lifecycle};
  writeFileSync('artifacts/live-result.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
}catch(error){
  console.log('Status:',await page.locator('#status').textContent());
  await page.screenshot({path:'artifacts/viewer-failure-private.png'});
  throw error;
}finally{await browser.close();}
