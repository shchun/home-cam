const $=id=>document.getElementById(id);
let socket,peer,queue=[],generation=0,diagnosticTimer,relayMode=false,relayBusy=false,relayFrames=0;
const status=text=>$('status').textContent=text;
function gathered(pc){
  if(pc.iceGatheringState==='complete')return Promise.resolve();
  return new Promise(resolve=>{
    const done=()=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',change);resolve();};
    const change=()=>{if(pc.iceGatheringState==='complete')done();};
    const timer=setTimeout(done,5000);pc.addEventListener('icegatheringstatechange',change);change();
  });
}
function clearPeer(){clearInterval(diagnosticTimer);peer?.close();peer=null;queue=[];$('video').srcObject=null;$('video').hidden=false;$('relay').hidden=true;$('placeholder').hidden=false;}
function close(){generation++;relayMode=false;socket?.close();socket=null;clearPeer();}
function connect(){
  close();const current=generation;
  status('서버 연결 중');
  socket=new WebSocket(location.origin.replace(/^http/,'ws')+'/home-cam/ws/viewer');
  socket.binaryType='arraybuffer';
  const currentSocket=socket;
  socket.onopen=()=>{if(current!==generation)return;$('login').hidden=true;status('카메라 대기 중');};
  socket.onclose=()=>{if(current!==generation)return;clearPeer();status('연결 종료 · 비밀번호 확인 후 다시 연결하세요.');$('login').hidden=false;};
  socket.onerror=()=>status('서버 연결 실패');
  let chain=Promise.resolve();
  socket.onmessage=event=>{
    if(event.data instanceof ArrayBuffer){renderRelay(event.data,current);return;}
    chain=chain.then(async()=>{
    if(current!==generation)return;
    const data=JSON.parse(event.data);
    if(data.type==='relay'){
      if(!data.active){status(data.error||'호환 모드 연결 실패');return;}
      clearPeer();relayMode=true;relayFrames=0;$('video').hidden=true;status('호환 모드 영상 대기 중');return;
    }
    if(data.type==='camera'){if(!data.online){relayMode=false;clearPeer();}status(data.online?'영상 연결 중':'카메라 오프라인');}
    if(data.type==='offer'){
      if(relayMode)return;
      const earlyCandidates=queue;clearPeer();queue=earlyCandidates;
      const pc=peer=new RTCPeerConnection({iceServers:[]});
      pc.ontrack=e=>{if(peer!==pc)return;$('video').srcObject=new MediaStream([e.track]);};
      let iceError='',localNetworkPermission='unsupported';
      navigator.permissions?.query({name:'local-network'}).then(p=>{
        localNetworkPermission=p.state;p.onchange=()=>{localNetworkPermission=p.state;};
      }).catch(()=>{});
      pc.onicecandidateerror=e=>{iceError=String(e.errorCode)+': '+e.errorText;};
      diagnosticTimer=setInterval(async()=>{
        if(peer!==pc || currentSocket.readyState!==WebSocket.OPEN)return;
        const stats=[...await pc.getStats()].map(([,value])=>value);
        const candidates=type=>stats.filter(s=>s.type===type).map(s=>({type:s.candidateType,protocol:s.protocol,address:s.address}));
        currentSocket.send(JSON.stringify({type:'diagnostic',connectionState:pc.connectionState,iceConnectionState:pc.iceConnectionState,iceGatheringState:pc.iceGatheringState,signalingState:pc.signalingState,
          localCandidates:candidates('local-candidate'),remoteCandidates:candidates('remote-candidate'),candidatePairs:stats.filter(s=>s.type==='candidate-pair').map(s=>({state:s.state,nominated:s.nominated,requestsSent:s.requestsSent,responsesReceived:s.responsesReceived})),
          framesDecoded:stats.find(s=>s.type==='inbound-rtp' && s.kind==='video')?.framesDecoded,error:iceError,localNetworkPermission}));
      },3000);
      pc.onconnectionstatechange=()=>{if(peer===pc)status({connected:'실시간 연결됨',failed:localNetworkPermission==='denied'?'연결 실패 · 사이트 설정에서 로컬 네트워크를 허용하세요.':'연결 실패 · 기기 간 영상 통신을 확인하세요.',disconnected:'연결 끊김'}[pc.connectionState]||'영상 연결 중');};
      await pc.setRemoteDescription({type:'offer',sdp:data.sdp});
      if(current!==generation)return;
      for(const candidate of queue)await pc.addIceCandidate(candidate);queue=[];
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      if(current!==generation)return;
      currentSocket.send(JSON.stringify({type:'answer',sdp:pc.localDescription.sdp}));
    }
    if(data.type==='ice'){
      const ice={candidate:data.candidate,sdpMid:data.sdpMid,sdpMLineIndex:data.sdpMLineIndex};
      if(peer?.remoteDescription)await peer.addIceCandidate(ice);else if(queue.length<100)queue.push(ice);
    }
  }).catch(()=>{status('영상 협상 실패 · 다시 연결하세요.');});};
}
async function renderRelay(packet,current){
  if(!relayMode || relayBusy || current!==generation)return;
  relayBusy=true;
  let image;
  try{
    const bytes=new Uint8Array(packet);
    image=await createImageBitmap(new Blob([bytes.subarray(1)],{type:'image/jpeg'}));
    if(current!==generation || !relayMode)return;
    const rotation=bytes[0],canvas=$('relay');
    canvas.width=rotation%2?image.height:image.width;canvas.height=rotation%2?image.width:image.height;
    const ctx=canvas.getContext('2d');ctx.translate(canvas.width/2,canvas.height/2);ctx.rotate(rotation*Math.PI/2);
    ctx.drawImage(image,-image.width/2,-image.height/2);ctx.resetTransform();
    canvas.hidden=false;$('placeholder').hidden=true;relayFrames++;
    status('호환 모드 · 실시간 연결됨');
    if(relayFrames%15===0 && socket?.readyState===WebSocket.OPEN)
      socket.send(JSON.stringify({type:'diagnostic',connectionState:'relay',framesDecoded:relayFrames}));
  }catch{status('호환 모드 영상 처리 실패');}
  finally{image?.close();relayBusy=false;}
}
$('login').onsubmit=async e=>{
  e.preventDefault();status('인증 중');
  try{
    const response=await fetch('./api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:$('password').value})});
    $('password').value='';
    if(!response.ok){status(await response.text());return;}connect();
  }catch{status('서버 연결 실패');}
};
$('logout').onclick=async()=>{close();await fetch('./api/logout',{method:'POST'});$('login').hidden=false;status('로그아웃됨');};
$('reconnect').onclick=()=>connect();
$('compatible').onclick=()=>{
  if(socket?.readyState!==WebSocket.OPEN){status('먼저 로그인 후 연결하세요.');return;}
  status('호환 모드 연결 중');socket.send(JSON.stringify({type:'relay-start'}));
};
$('fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await $('screen').requestFullscreen();}catch{status('이 브라우저는 전체 화면을 지원하지 않습니다.');}};
$('video').onerror=()=>status('영상 재생 오류');
$('video').onloadeddata=()=>{$('placeholder').hidden=true;};
window.addEventListener('pagehide',close);
