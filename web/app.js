const $=id=>document.getElementById(id);
let socket,generation=0,retryTimer,retryAttempt=0,relayMode=false,rendering=false,frames=0;
let authConfig={googleEnabled:false,passwordEnabled:false};
let selectedCamera=localStorage.getItem('hc_camera')||'tablet';
const status=text=>$('status').textContent=text;
function showLogin(){ $('login').hidden=!authConfig.passwordEnabled;$('google-login').hidden=!authConfig.googleEnabled;$('camera-controls').hidden=true; }
function hideLogin(){ $('login').hidden=true;$('google-login').hidden=true; }
function clearImage(){relayMode=false;frames=0;$('relay').hidden=true;$('placeholder').hidden=false;}
function close(){
  generation++;clearTimeout(retryTimer);
  const old=socket;socket=null;old?.close();clearImage();
}
function retry(current){
  if(current!==generation)return;
  status('서버 연결 끊김 · 자동으로 다시 연결합니다.');
  retryTimer=setTimeout(connect,Math.min(30000,1000*2**Math.min(retryAttempt++,5)));
}
async function connect(){
  close();const current=generation;status('연결 확인 중');
  try{
    const response=await fetch('./api/session');
    if(current!==generation)return;
    if(response.status===401){showLogin();status('로그인 필요');return;}
    if(!response.ok){retry(current);return;}
  }catch{retry(current);return;}
  if(current!==generation)return;
  try{
    const response=await fetch('./api/cameras');
    if(!response.ok){showLogin();status('로그인 상태를 확인해 주세요.');return;}
    const {cameras}=await response.json();
    if(current!==generation)return;
    if(!cameras.some(camera=>camera.id===selectedCamera))selectedCamera=cameras[0]?.id;
    const select=$('camera-select');select.replaceChildren();
    for(const camera of cameras){const option=document.createElement('option');option.value=camera.id;option.textContent=camera.name+(camera.online?' · 대기 중':' · 오프라인');select.append(option);}
    select.value=selectedCamera;$('camera-controls').hidden=false;
  }catch{retry(current);return;}
  socket=new WebSocket(location.origin.replace(/^http/,'ws')+'/home-cam/ws/viewer?camera='+encodeURIComponent(selectedCamera));
  const ws=socket;ws.binaryType='arraybuffer';
  ws.onopen=()=>{if(current!==generation)return;retryAttempt=0;hideLogin();status('카메라 원격 대기 확인 중');};
  ws.onclose=e=>{
    if(current!==generation)return;
    clearImage();
    if(e.code===1008){showLogin();status('로그인이 만료되었습니다. 다시 로그인하세요.');}
    else retry(current);
  };
  ws.onmessage=event=>{
    if(current!==generation)return;
    if(event.data instanceof ArrayBuffer){render(event.data,current);return;}
    let data;try{data=JSON.parse(event.data);}catch{return;}
    if(data.type==='camera'){
      if(data.online){status('원격 카메라 시작 중');ws.send(JSON.stringify({type:'relay-start'}));}
      else{clearImage();status('카메라 오프라인 · 탭의 원격 대기를 확인하세요.');}
    }
    if(data.type==='relay'){
      if(!data.active){status(data.error||'서버 중계 연결 실패');return;}
      relayMode=true;status('원격 카메라 시작 중');
    }
    if(data.type==='camera-error'){clearImage();status(data.error);}
  };
}
async function render(packet,current){
  if(!relayMode || rendering || current!==generation)return;
  rendering=true;let image;
  try{
    const bytes=new Uint8Array(packet);
    image=await createImageBitmap(new Blob([bytes.subarray(1)],{type:'image/jpeg'}));
    if(current!==generation || !relayMode)return;
    const rotation=bytes[0],canvas=$('relay');
    canvas.width=rotation%2?image.height:image.width;canvas.height=rotation%2?image.width:image.height;
    const ctx=canvas.getContext('2d');ctx.translate(canvas.width/2,canvas.height/2);ctx.rotate(rotation*Math.PI/2);
    ctx.drawImage(image,-image.width/2,-image.height/2);ctx.resetTransform();
    canvas.hidden=false;$('placeholder').hidden=true;frames++;
    status('서버 중계 모드 · 실시간 연결됨');
    if(frames%15===0 && socket?.readyState===WebSocket.OPEN)
      socket.send(JSON.stringify({type:'diagnostic',connectionState:'relay',framesDecoded:frames}));
  }catch{status('영상 처리 실패 · 다시 연결해 주세요.');}
  finally{image?.close();rendering=false;}
}
$('login').onsubmit=async e=>{
  e.preventDefault();status('인증 중');
  try{
    const response=await fetch('./api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:$('password').value})});
    $('password').value='';
    if(!response.ok){status(await response.text());return;}connect();
  }catch{status('서버 연결 실패');}
};
$('logout').onclick=async()=>{
  close();
  try{await fetch('./api/logout',{method:'POST'});status('시청 종료 · 카메라 꺼짐');}
  catch{status('시청 연결 종료 · 다시 접속하면 로그인 상태를 확인합니다.');}
  window.google?.accounts?.id?.disableAutoSelect();
  if(authConfig.googleEnabled){location.reload();return;}
  showLogin();
};
$('reconnect').onclick=()=>connect();
$('camera-select').onchange=()=>{selectedCamera=$('camera-select').value;localStorage.setItem('hc_camera',selectedCamera);connect();};
$('fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await $('screen').requestFullscreen();}catch{status('이 브라우저는 전체 화면을 지원하지 않습니다.');}};
window.addEventListener('pagehide',close);
window.addEventListener('pageshow',e=>{if(e.persisted)connect();});
async function setupAuth(){
  try{
    const response=await fetch('./api/auth-config');
    if(!response.ok)throw Error('auth config');
    authConfig=await response.json();
    if(!socket || socket.readyState!==WebSocket.OPEN)showLogin();
    if(!authConfig.googleEnabled)return;
    const challengeResponse=await fetch('./api/google-challenge');
    if(!challengeResponse.ok)throw Error('challenge');
    const {nonce}=await challengeResponse.json();
    await new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';script.async=true;
      script.onload=resolve;script.onerror=reject;document.head.append(script);
    });
    window.google.accounts.id.initialize({client_id:authConfig.googleClientId,nonce,auto_select:false,callback:async({credential})=>{
      status('Google 계정 확인 중');
      try{
        const result=await fetch('./api/google-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential})});
        if(!result.ok){status(await result.text());return;}connect();
      }catch{status('Google 로그인 연결 실패 · 다시 시도하세요.');}
    }});
    window.google.accounts.id.renderButton($('google-button'),{theme:'outline',size:'large',text:'signin_with',shape:'rectangular',locale:'ko'});
  }catch{if(authConfig.googleEnabled)status('Google 로그인을 불러오지 못했습니다. 새로고침해 주세요.');}
}
setupAuth();
connect();
