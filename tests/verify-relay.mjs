import {chromium} from '@playwright/test';
import {readFileSync,writeFileSync} from 'node:fs';
const env=Object.fromEntries(readFileSync('.env','utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>{const i=line.indexOf('=');return[line.slice(0,i),line.slice(i+1)];}));
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:480,height:900},isMobile:true});
await page.addInitScript(()=>{
  window.relayBinaryFrames=0;
  const Original=window.WebSocket;
  window.WebSocket=class extends Original{
    constructor(...args){super(...args);this.addEventListener('message',e=>{if(e.data instanceof ArrayBuffer)window.relayBinaryFrames++;});}
  };
});
try{
  await page.goto(env.HOME_CAM_ORIGIN+'/home-cam/');
  await page.locator('#password').fill(env.HOME_CAM_VIEWER_PASSWORD);
  await page.locator('#login button').click();
  await page.waitForFunction(()=>document.querySelector('#login').hidden);
  await page.locator('#compatible').click();
  await page.waitForFunction(()=>!document.querySelector('#relay').hidden && document.querySelector('#status').textContent.includes('호환 모드 · 실시간'),{},{timeout:20000});
  const samples=[];
  for(let i=0;i<3;i++){
    samples.push(await page.evaluate(()=>({frames:window.relayBinaryFrames,width:document.querySelector('#relay').width,height:document.querySelector('#relay').height,status:document.querySelector('#status').textContent})));
    await page.waitForTimeout(2000);
  }
  if(samples[2].frames<=samples[0].frames+2)throw Error('Relay frames not increasing');
  await page.screenshot({path:'artifacts/relay-private.png'});
  await page.locator('#logout').click();
  await page.waitForFunction(()=>document.querySelector('#relay').hidden && !document.querySelector('#login').hidden);
  const result={testedAt:new Date().toISOString(),samples,logout:true};
  writeFileSync('artifacts/relay-result.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}catch(error){console.log('Status:',await page.locator('#status').textContent());throw error;}
finally{await browser.close();}
