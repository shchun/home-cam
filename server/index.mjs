import http from 'node:http';
import { localCandidate, localSdp, clientAddress } from './policy.mjs';
import { readFile } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { pathToFileURL } from 'node:url';
import { googleVerifier, allowedGoogleAccount } from './google-auth.mjs';

const equal = (a,b) => typeof a==='string' && typeof b==='string' && Buffer.byteLength(a)===Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function createApp({cameraToken, viewerPassword, origin, secure=true, trustProxy=false,
  googleClientId='',googleAllowedEmails=[],passwordEnabled=true,verifyGoogleToken,additionalCameras=[]}) {
  const allowedEmails=new Set(googleAllowedEmails.map(email=>email.trim().toLowerCase()).filter(Boolean));
  const googleEnabled=!!googleClientId;
  if(googleEnabled && (!googleClientId.endsWith('.apps.googleusercontent.com') || !allowedEmails.size))throw Error('Google client ID and allowed accounts required');
  if (!cameraToken || cameraToken.length<24 || !origin || (passwordEnabled && (!viewerPassword || viewerPassword.length<12)) || (!passwordEnabled && !googleEnabled)) throw Error('Camera token, origin and a configured login method required');
  const verifyGoogle=googleEnabled?(verifyGoogleToken||googleVerifier(googleClientId)):null;
  const sessions=new Map(), failures=new Map();
  const challenges=new Map();
  if(!Array.isArray(additionalCameras) || additionalCameras.length>7)throw Error('Invalid camera configuration');
  const devices=[{id:'tablet',name:'갤럭시탭',token:cameraToken},...additionalCameras];
  const ids=new Set(),tokens=new Set();
  for(const device of devices){
    if(!device || typeof device.id!=='string' || !/^[a-z0-9-]{1,32}$/.test(device.id) || typeof device.name!=='string' || !device.name.trim() || device.name.length>48 || typeof device.token!=='string' || device.token.length<24 || ids.has(device.id) || tokens.has(device.token))
      throw Error('Camera IDs and tokens must be valid and unique');
    ids.add(device.id);tokens.add(device.token);
  }
  const rooms=new Map(devices.map(device=>[device.id,makeRoom(device)]));
  const defaultRoom=rooms.get('tablet');
  const send=(socket,value) => { if(socket?.readyState===WebSocket.OPEN) socket.send(JSON.stringify(value)); };
  const authenticated=req => {
    const token=/\bhc_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
    const expires=sessions.get(token);
    if(!expires || expires<Date.now()){sessions.delete(token);return false;} return true;
  };
  const issueSession=()=>{
    const now=Date.now();for(const [token,expiry] of sessions)if(expiry<now)sessions.delete(token);
    if(sessions.size>=100)sessions.delete(sessions.keys().next().value);
    const token=randomBytes(32).toString('hex');sessions.set(token,now+8*3600000);
    return 'hc_session='+token+'; HttpOnly; SameSite=Strict; Path=/home-cam/; Max-Age=28800'+(secure?'; Secure':'');
  };
  const server=http.createServer(async(req,res)=>{
    try {
    const reply=(code,body,type='text/plain; charset=utf-8',extra={})=>{
      const googlePolicy=googleEnabled?"script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data: https://lh3.googleusercontent.com; frame-src https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/ https://accounts.google.com/o/fedcm/;":"script-src 'self'; style-src 'self'; connect-src 'self';";
      res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin','Content-Security-Policy':"default-src 'self'; "+googlePolicy+" media-src 'self' blob:; frame-ancestors 'none'",...(googleEnabled?{'Cross-Origin-Opener-Policy':'same-origin-allow-popups'}:{}),...extra});res.end(body);
    };
    if(req.url==='/health' && req.method==='GET') return reply(200,'ok');
    if(req.url==='/home-cam/api/auth-config' && req.method==='GET')
      return reply(200,JSON.stringify({googleEnabled,googleClientId:googleEnabled?googleClientId:null,passwordEnabled}),'application/json');
    if(req.url==='/home-cam/api/google-challenge' && req.method==='GET'){
      if(!googleEnabled)return reply(404,'Not configured');
      const now=Date.now();for(const [nonce,expiry] of challenges)if(expiry<now)challenges.delete(nonce);
      if(challenges.size>=100)challenges.delete(challenges.keys().next().value);
      const nonce=randomBytes(32).toString('hex');challenges.set(nonce,now+600000);
      return reply(200,JSON.stringify({nonce}),'application/json',{'Set-Cookie':'hc_google_nonce='+nonce+'; HttpOnly; SameSite=Strict; Path=/home-cam/api/google-login; Max-Age=600'+(secure?'; Secure':'')});
    }
    if(req.url==='/home-cam/api/google-login' && req.method==='POST'){
      if(!googleEnabled)return reply(404,'Not configured');
      if(req.headers.origin!==origin)return reply(403,'Forbidden');
      const now=Date.now(),attempt=failures.get('google');
      if(attempt?.until>now && attempt.count>=10)return reply(429,'잠시 후 다시 시도하세요.');
      let body='';for await(const chunk of req){body+=chunk;if(body.length>16384)return reply(413,'Too large');}
      let credential;try{credential=JSON.parse(body).credential;}catch{return reply(400,'Bad JSON');}
      const nonce=/\bhc_google_nonce=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
      if(!nonce || !(challenges.get(nonce)>now))return reply(401,'로그인 화면을 새로고침한 뒤 다시 시도하세요.');
      let payload;
      try{if(typeof credential!=='string' || credential.length>16000)throw Error('invalid');payload=await verifyGoogle(credential);}
      catch{failures.set('google',{count:attempt?.until>now?attempt.count+1:1,until:attempt?.until>now?attempt.until:now+60000});return reply(401,'Google 로그인을 확인할 수 없습니다.');}
      if(!equal(payload?.nonce,nonce) || !(challenges.get(nonce)>Date.now()))return reply(401,'로그인 요청이 만료되었습니다. 새로고침해 주세요.');
      if(!allowedGoogleAccount(payload,googleClientId,allowedEmails)){
        failures.set('google',{count:attempt?.until>now?attempt.count+1:1,until:attempt?.until>now?attempt.until:now+60000});
        return reply(403,'시청이 허용되지 않은 Google 계정입니다.');
      }
      challenges.delete(nonce);failures.delete('google');
      return reply(200,'ok','text/plain',{'Set-Cookie':[issueSession(),'hc_google_nonce=; HttpOnly; SameSite=Strict; Path=/home-cam/api/google-login; Max-Age=0'+(secure?'; Secure':'')]});
    }
    if(req.url==='/home-cam/api/session' && req.method==='GET'){
      if(!authenticated(req))return reply(401,'Unauthorized');
      return reply(200,JSON.stringify({authenticated:true,cameraOnline:defaultRoom.summary().online}),'application/json');
    }
    if(req.url==='/home-cam/api/cameras' && req.method==='GET'){
      if(!authenticated(req))return reply(401,'Unauthorized');
      return reply(200,JSON.stringify({cameras:[...rooms.values()].map(room=>room.summary())}),'application/json');
    }
    if(req.url==='/home-cam/api/diagnostics' && req.method==='GET'){
      if(!authenticated(req))return reply(401,'Unauthorized');
      return reply(200,JSON.stringify({...defaultRoom.snapshot(),cameras:[...rooms.values()].map(room=>room.summary())}),'application/json');
    }
    if(req.url==='/home-cam/api/login' && req.method==='POST'){
      if(!passwordEnabled)return reply(403,'Google 계정으로 로그인해 주세요.');
      if(req.headers.origin!==origin) return reply(403,'Forbidden');
      // Deliberately global: client-supplied forwarding headers are not trusted.
      const key='login', now=Date.now();
      const attempt=failures.get(key);
      if(attempt && attempt.until>now && attempt.count>=10) return reply(429,'잠시 후 다시 시도하세요.');
      let body='';let tooLarge=false;
      for await(const chunk of req){body+=chunk;if(body.length>1024){tooLarge=true;break;}}
      if(tooLarge) return reply(413,'Too large');
      let password;try{password=JSON.parse(body).password;}catch{return reply(400,'Bad JSON');}
      if(!equal(password,viewerPassword)){
        failures.set(key,{count:attempt?.until>now?attempt.count+1:1,until:attempt?.until>now?attempt.until:now+60000});
        return reply(401,'비밀번호를 확인하세요.');
      }
      failures.delete(key);
      return reply(200,'ok','text/plain',{'Set-Cookie':issueSession()});
    }
    if(req.url==='/home-cam/api/logout' && req.method==='POST'){
      if(req.headers.origin!==origin)return reply(403,'Forbidden');
      const token=/\bhc_session=([a-f0-9]{64})/.exec(req.headers.cookie||'')?.[1];sessions.delete(token);
      for(const room of rooms.values())room.logout(token);
      return reply(200,'ok','text/plain',{'Set-Cookie':'hc_session=; HttpOnly; SameSite=Strict; Secure; Path=/home-cam/; Max-Age=0'});
    }
    if(req.method!=='GET')return reply(405,'Method not allowed');
    const assets={'/home-cam/':'index.html','/home-cam/app.js':'app.js','/home-cam/style.css':'style.css'};
    if(req.url==='/home-cam') {res.writeHead(302,{Location:'/home-cam/'});return res.end();}
    const file=assets[req.url];if(!file)return reply(404,'Not found');
    try{reply(200,await readFile(new URL('../web/'+file,import.meta.url)),file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html; charset=utf-8');}
    catch{reply(500,'Asset unavailable');}
    } catch {
      if(!res.headersSent)res.writeHead(400,{'Connection':'close'});
      res.end();
    }
  });
  server.requestTimeout=15000;
  server.headersTimeout=10000;
  const wss=new WebSocketServer({noServer:true,maxPayload:262144});
  function makeRoom(device){
    let camera=null,viewer=null,relayViewer=null,cameraCapturing=false,diagnostics={};
    return {
      device,
      summary(){return {id:device.id,name:device.name,online:!!camera,capturing:cameraCapturing};},
      snapshot(){return {cameraOnline:!!camera,viewerOnline:!!viewer,cameraCapturing,...diagnostics};},
      logout(token){if(viewer?.sessionToken===token)viewer.close(1000,'logout');},
      accept(req,socket,head,role){
    if((role==='camera' && camera)||(role==='viewer' && viewer)){socket.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n');return;}
    wss.handleUpgrade(req,socket,head,ws=>{
      ws.alive=true;ws.on('pong',()=>ws.alive=true);
      ws.clientAddress=clientAddress(req,trustProxy);
      if(role==='camera'){camera=ws;cameraCapturing=false;}
      else {
        viewer=ws;
        diagnostics={startedAt:new Date().toISOString(),userAgent:req.headers['user-agent'],cameraCandidates:[],viewerCandidates:[],offer:false,answer:false};
        ws.sessionToken=/\bhc_session=([a-f0-9]{64})/.exec(req.headers.cookie||'')?.[1];
        ws.expiryTimer=setTimeout(()=>ws.close(1008,'session expired'),sessions.get(ws.sessionToken)-Date.now());
      }
      send(viewer,{type:'camera',online:!!camera,id:device.id});
      if(camera && viewer)send(camera,{type:'viewer-ready'});
      let count=0,windowStart=Date.now();
      ws.on('message',(raw,isBinary)=>{
        if(Date.now()-windowStart>10000){count=0;windowStart=Date.now();}
        if(++count>200)return ws.close(1008,'rate limit');
        if(isBinary){
          if(role!=='camera')return ws.close(1008,'camera frames only');
          if(relayViewer!==viewer || !viewer)return;
          if(raw.length<5 || raw[0]>3 || raw[1]!==255 || raw[2]!==216)return ws.close(1008,'bad frame');
          if(viewer.readyState===WebSocket.OPEN && viewer.bufferedAmount<262144){
            viewer.send(raw,{binary:true});diagnostics.relayFrames=(diagnostics.relayFrames||0)+1;
          }
          return;
        }
        if(raw.length>65536)return ws.close(1008,'signal too large');
        let data;try{data=JSON.parse(raw.toString());}catch{return ws.close(1008,'bad JSON');}
        if(!data || typeof data!=='object')return ws.close(1008,'bad message');
        if(role==='viewer' && data.type==='relay-start'){
          if(!camera){send(ws,{type:'relay',active:false,error:'카메라가 오프라인입니다.'});return;}
          relayViewer=ws;diagnostics.mode='relay';diagnostics.relayFrames=0;
          send(ws,{type:'relay',active:true});send(camera,{type:'relay-start'});return;
        }
        if(role==='viewer' && data.type==='set-facing'){
          if(!['front','back'].includes(data.facing))return ws.close(1008,'invalid facing');
          if(relayViewer===ws && camera)send(camera,{type:'set-facing',facing:data.facing});
          return;
        }
        if(role==='camera' && data.type==='camera-error'){
          send(viewer,{type:'camera-error',error:'카메라를 시작할 수 없습니다. 탭의 원격 대기 상태를 확인하세요.'});return;
        }
        if(role==='camera' && data.type==='camera-state' && typeof data.capturing==='boolean'){
          cameraCapturing=data.capturing;send(viewer,{type:'camera-state',capturing:cameraCapturing,...(['front','back'].includes(data.facing)?{facing:data.facing}:{})});return;
        }
        if(role==='viewer' && data.type==='diagnostic'){
          const allowed=['connectionState','iceConnectionState','iceGatheringState','signalingState','localCandidates','remoteCandidates','candidatePairs','framesDecoded','error','localNetworkPermission'];
          diagnostics.browser=Object.fromEntries(allowed.filter(key=>key in data).map(key=>[key,JSON.stringify(data[key]).slice(0,1500)]));
          return;
        }
        if((role==='camera' && data.type==='offer' && typeof data.sdp==='string') ||
           (role==='viewer' && data.type==='answer' && typeof data.sdp==='string') ||
           (data.type==='ice' && typeof data.candidate==='string' && typeof data.sdpMLineIndex==='number')){
          if(data.type==='offer' || data.type==='answer'){
            diagnostics[data.type]=true;
            diagnostics[role+'SdpCandidates']=data.sdp.split(/\r?\n/).filter(line=>line.startsWith('a=candidate:')).map(line=>{
              const parts=line.slice(2).split(/\s+/);return {address:parts[4],protocol:parts[2],type:parts[7],forwarded:localCandidate(line.slice(2))};
            }).slice(0,30);
          }
          if(data.type==='ice'){
            const parts=data.candidate.trim().split(/\s+/);
            const list=diagnostics[role+'Candidates'];
            if(list && list.length<30)list.push({address:parts[4],protocol:parts[2],type:parts[7],forwarded:localCandidate(data.candidate)});
            if(!localCandidate(data.candidate))return;
          }
          if(data.sdp)data.sdp=localSdp(data.sdp);
          send(role==='camera'?viewer:camera,data);
        } else ws.close(1008,'invalid signal');
      });
      ws.on('error',()=>{});
      ws.on('close',()=>{
        clearTimeout(ws.expiryTimer);
        if(role==='camera' && camera===ws){camera=null;cameraCapturing=false;relayViewer=null;send(viewer,{type:'camera',online:false});}
        if(role==='viewer' && viewer===ws){relayViewer=null;viewer=null;send(camera,{type:'viewer-left'});}
      });
    });
      }
    };
  }
  server.on('upgrade',(req,socket,head)=>{
    const url=new URL(req.url,'http://localhost');
    const role=url.pathname==='/home-cam/ws/camera'?'camera':url.pathname==='/home-cam/ws/viewer'?'viewer':null;
    const cameraRoom=role==='camera'?[...rooms.values()].find(room=>equal(req.headers.authorization,'Bearer '+room.device.token)):null;
    const allowed=role==='camera'?!!cameraRoom:role==='viewer' && req.headers.origin===origin && authenticated(req);
    if(!allowed){socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');return;}
    const room=role==='camera'?cameraRoom:rooms.get(url.searchParams.get('camera')||'tablet');
    if(!room){socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');return;}
    room.accept(req,socket,head,role);
  });
  const heartbeat=setInterval(()=>{for(const ws of wss.clients){if(!ws.alive){ws.terminate();continue;}ws.alive=false;ws.ping();}},30000);
  server.on('close',()=>{clearInterval(heartbeat);for(const ws of wss.clients)ws.terminate();wss.close();});
  return server;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const app=createApp({cameraToken:process.env.HOME_CAM_CAMERA_TOKEN,viewerPassword:process.env.HOME_CAM_VIEWER_PASSWORD,origin:process.env.HOME_CAM_ORIGIN,secure:process.env.HOME_CAM_DEV!=='1',trustProxy:process.env.HOME_CAM_TRUST_PROXY==='1',
    googleClientId:process.env.HOME_CAM_GOOGLE_CLIENT_ID||'',googleAllowedEmails:(process.env.HOME_CAM_GOOGLE_ALLOWED_EMAILS||'').split(','),passwordEnabled:process.env.HOME_CAM_PASSWORD_LOGIN_ENABLED!=='false',additionalCameras:JSON.parse(process.env.HOME_CAM_ADDITIONAL_CAMERAS||'[]')});
  app.listen(Number(process.env.PORT||8660),'127.0.0.1',()=>console.log('Home Cam on loopback :'+(process.env.PORT||8660)));
}
