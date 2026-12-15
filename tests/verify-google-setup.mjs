import {chromium} from '@playwright/test';
import {readFileSync,writeFileSync} from 'node:fs';
const env=Object.fromEntries(readFileSync('.env','utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>{const i=line.indexOf('=');return[line.slice(0,i),line.slice(i+1)];}));
const config=await(await fetch(env.HOME_CAM_ORIGIN+'/home-cam/api/auth-config')).json();
if(!config.googleEnabled || config.googleClientId!==env.HOME_CAM_GOOGLE_CLIENT_ID)throw Error('Google configuration not active');
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:480,height:900}});
const errors=[];
page.on('pageerror',error=>errors.push(error.message));
page.on('console',msg=>{if(msg.type()==='error' && /Content Security Policy|not allowed|invalid_client|origin_mismatch/i.test(msg.text()))errors.push(msg.text());});
try{
  await page.goto(env.HOME_CAM_ORIGIN+'/home-cam/');
  const frame=page.frameLocator('iframe[src*="accounts.google.com/gsi/button"]');
  await frame.getByRole('button').first().waitFor({state:'visible',timeout:30000});
  const passwordFormHidden=await page.locator('#login').isHidden();
  if(!config.passwordEnabled && !passwordFormHidden)throw Error('Password form is visible despite being disabled');
  await page.screenshot({path:'artifacts/google-login-page.png'});
  const result={googleEnabled:config.googleEnabled,passwordEnabled:config.passwordEnabled,passwordFormHidden,buttonVisible:true,
    actualAccountLogin:'requires owner interaction',errors};
  writeFileSync('artifacts/google-setup-result.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
  if(errors.length)throw Error('Google setup check failed');
}finally{await browser.close();}
