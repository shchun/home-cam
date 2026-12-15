import {chromium} from '@playwright/test';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

const serial=process.env.HOME_CAM_ADB_SERIAL;
if(!serial)throw Error('Set HOME_CAM_ADB_SERIAL to the authorized tablet');
const env=Object.fromEntries(readFileSync('.env','utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>{const i=line.indexOf('=');return[line.slice(0,i),line.slice(i+1)];}));
const adb=(...args)=>execFileSync('adb',['-s',serial,...args],{encoding:'utf8',maxBuffer:3*1024*1024});
const appOps=()=>adb('shell','cmd','appops','get','local.homecam','CAMERA');
const browser=await chromium.launch({channel:'chrome',headless:true});
let cookie;
async function diagnostics(){
  if(!cookie){
    const response=await fetch(env.HOME_CAM_ORIGIN+'/home-cam/api/login',{method:'POST',headers:{Origin:env.HOME_CAM_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({password:env.HOME_CAM_VIEWER_PASSWORD})});
    cookie=response.headers.get('set-cookie').split(';')[0];
  }
  return await (await fetch(env.HOME_CAM_ORIGIN+'/home-cam/api/diagnostics',{headers:{Cookie:cookie}})).json();
}
async function until(predicate,label){
  const end=Date.now()+20000;
  while(Date.now()<end){if(await predicate())return;await new Promise(r=>setTimeout(r,500));}
  throw Error('Timed out: '+label);
}
const result={testedAt:new Date().toISOString(),cycles:[]};
try{
  await until(async()=>{const d=await diagnostics();return d.cameraOnline && !d.cameraCapturing && !d.viewerOnline;},'armed with no camera open');
  if(/running/i.test(appOps()))throw Error('Camera already running while idle');
  result.idleCameraOff=true;
  for(const screenOff of [false,true]){
    adb('shell','input','keyevent',screenOff?'KEYCODE_SLEEP':'KEYCODE_HOME');
    const context=await browser.newContext({viewport:{width:480,height:900},isMobile:true});
    const page=await context.newPage();
    await page.goto(env.HOME_CAM_ORIGIN+'/home-cam/');
    await page.locator('#password').fill(env.HOME_CAM_VIEWER_PASSWORD);
    await page.locator('#login button').click();
    await page.waitForFunction(()=>!document.querySelector('#relay').hidden && document.querySelector('#status').textContent.includes('실시간 연결됨'),{},{timeout:30000});
    await until(async()=>(await diagnostics()).cameraCapturing,'capture begins');
    if(!/running/i.test(appOps()))throw Error('No active CAMERA app-op while viewing');
    const size=await page.locator('#relay').evaluate(c=>({width:c.width,height:c.height}));
    const power=adb('shell','dumpsys','power');
    if(screenOff && /mWakefulness=Awake\b/.test(power))throw Error('Device unexpectedly woke during remote capture');
    await page.locator('#logout').click();
    await until(async()=>{const d=await diagnostics();return !d.viewerOnline && !d.cameraCapturing;},'capture stops on logout');
    if(/running/i.test(appOps()))throw Error('Camera remains active after logout');
    await context.close();
    result.cycles.push({screenOff,remoteStarts:true,logoutStops:true,...size});
  }
  const context=await browser.newContext(),page=await context.newPage();
  await page.goto(env.HOME_CAM_ORIGIN+'/home-cam/');
  await page.locator('#password').fill(env.HOME_CAM_VIEWER_PASSWORD);await page.locator('#login button').click();
  await page.waitForFunction(()=>!document.querySelector('#relay').hidden,{},{timeout:30000});
  await context.close();
  await until(async()=>!(await diagnostics()).cameraCapturing,'camera stops on tab close');
  result.tabCloseStops=true;
  writeFileSync('artifacts/standby-result.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
}catch(error){
  console.log('Authenticated diagnostics:',JSON.stringify(await diagnostics()));
  const pid=adb('shell','pidof','local.homecam').trim();
  if(pid)console.log(adb('logcat','-d','--pid='+pid,'-t','250').split('\n').filter(line=>/Exception|Error|denied|foreground|Camera2Session|CameraDevice/i.test(line)).slice(-25).join('\n'));
  throw error;
}finally{await browser.close();}
