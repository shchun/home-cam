const $=id=>document.getElementById(id);
let socket,peer,queue=[],generation=0;
const status=text=>$('status').textContent=text;
function clearPeer(){peer?.close();peer=null;queue=[];$('video').srcObject=null;$('placeholder').hidden=false;}
function close(){generation++;socket?.close();socket=null;clearPeer();}
function connect(){
  close();const current=generation;
  status('서버 연결 중');
  socket=new WebSocket(location.origin.replace(/^http/,'ws')+'/home-cam/ws/viewer');
  const currentSocket=socket;
  socket.onopen=()=>{if(current!==generation)return;$('login').hidden=true;status('카메라 대기 중');};
  socket.onclose=()=>{if(current!==generation)return;clearPeer();status('연결 종료 · 비밀번호 확인 후 다시 연결하세요.');$('login').hidden=false;};
  socket.onerror=()=>status('서버 연결 실패');
  let chain=Promise.resolve();
  socket.onmessage=event=>{chain=chain.then(async()=>{
    if(current!==generation)return;
    const data=JSON.parse(event.data);
    if(data.type==='camera'){if(!data.online)clearPeer();status(data.online?'영상 연결 중':'카메라 오프라인');}
    if(data.type==='offer'){
      const earlyCandidates=queue;clearPeer();queue=earlyCandidates;
      const pc=peer=new RTCPeerConnection({iceServers:[]});
      pc.ontrack=e=>{if(peer!==pc)return;$('video').srcObject=new MediaStream([e.track]);$('placeholder').hidden=true;};
      pc.onconnectionstatechange=()=>{if(peer===pc)status({connected:'실시간 연결됨',failed:'연결 실패 · 같은 Wi-Fi인지 확인하세요.',disconnected:'연결 끊김'}[pc.connectionState]||'영상 연결 중');};
      pc.onicecandidate=e=>{if(e.candidate && socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'ice',...e.candidate.toJSON()}));};
      await pc.setRemoteDescription({type:'offer',sdp:data.sdp});
      if(current!==generation)return;
      for(const candidate of queue)await pc.addIceCandidate(candidate);queue=[];
      await pc.setLocalDescription(await pc.createAnswer());
      if(current!==generation)return;
      currentSocket.send(JSON.stringify({type:'answer',sdp:pc.localDescription.sdp}));
    }
    if(data.type==='ice'){
      const ice={candidate:data.candidate,sdpMid:data.sdpMid,sdpMLineIndex:data.sdpMLineIndex};
      if(peer?.remoteDescription)await peer.addIceCandidate(ice);else if(queue.length<100)queue.push(ice);
    }
  }).catch(()=>{status('영상 협상 실패 · 다시 연결하세요.');});};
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
$('fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await $('screen').requestFullscreen();}catch{status('이 브라우저는 전체 화면을 지원하지 않습니다.');}};
$('video').onerror=()=>status('영상 재생 오류');
window.addEventListener('pagehide',close);
