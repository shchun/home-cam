package local.homecam;

import android.content.Context;
import java.net.URI;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;
import okhttp3.*;
import org.json.*;
import org.webrtc.*;

final class RtcCamera implements AutoCloseable {
    private final Context context;
    private final Consumer<String> status;
    private final ExecutorService executor=Executors.newSingleThreadExecutor();
    private final OkHttpClient client=new OkHttpClient.Builder().pingInterval(20,TimeUnit.SECONDS).build();
    private PeerConnectionFactory factory;
    private final EglBase egl;
    private final SurfaceViewRenderer preview;
    private CameraVideoCapturer capturer;
    private SurfaceTextureHelper helper;
    private VideoSource source;
    private VideoTrack track;
    private final JpegRelay jpeg;
    private PeerConnection peer;
    private WebSocket socket;
    private volatile boolean closed;
    private boolean remoteSet;
    private int connectionGeneration;
    private boolean offerSent;
    private final List<IceCandidate> gatheredCandidates=new ArrayList<>();
    private final List<IceCandidate> pending=new ArrayList<>();
    RtcCamera(Context context,SurfaceViewRenderer preview,Consumer<String> status){
        this.context=context;this.status=status;this.preview=preview;
        jpeg=new JpegRelay(bytes->{
            WebSocket ws=socket;
            if(!closed && ws!=null && ws.queueSize()<262144)ws.send(okio.ByteString.of(bytes));
        });
        egl=EglBase.create();preview.init(egl.getEglBaseContext(),null);preview.setMirror(false);
        preview.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FIT);
    }
    private void submit(Runnable action){
        if(closed)return;
        try{executor.execute(()->{if(!closed)try{action.run();}catch(Exception e){status.accept("오류: "+e.getMessage()+" · 중지 후 다시 시작하세요.");resetPeer();}});}
        catch(RejectedExecutionException ignored){}
    }
    void start(URI uri,String secret){
        submit(()->{
            PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context).createInitializationOptions());

            factory=PeerConnectionFactory.builder()
                .setVideoEncoderFactory(new DefaultVideoEncoderFactory(egl.getEglBaseContext(),true,true))
                .setVideoDecoderFactory(new DefaultVideoDecoderFactory(egl.getEglBaseContext())).createPeerConnectionFactory();
            CameraEnumerator enumerator=new Camera2Enumerator(context);
            for(String name:enumerator.getDeviceNames())if(enumerator.isBackFacing(name)){capturer=enumerator.createCapturer(name,null);break;}
            if(capturer==null)throw new IllegalStateException("후면 카메라를 열 수 없습니다.");
            source=factory.createVideoSource(false);
            helper=SurfaceTextureHelper.create("HomeCamCapture",egl.getEglBaseContext());
            capturer.initialize(helper,context,source.getCapturerObserver());
            capturer.startCapture(640,480,15);
            track=factory.createVideoTrack("homecam-video",source);track.addSink(preview);track.addSink(jpeg);
            String url="wss://"+uri.getRawAuthority()+"/home-cam/ws/camera";
            socket=client.newWebSocket(new Request.Builder().url(url).header("Authorization","Bearer "+secret).build(),new WebSocketListener(){
                @Override public void onOpen(WebSocket ws,Response response){if(closed){ws.close(1000,"stopped");return;}status.accept("촬영 중 · 웹 뷰어 연결 대기");}
                @Override public void onMessage(WebSocket ws,String text){submit(()->handle(text));}
                @Override public void onFailure(WebSocket ws,Throwable error,Response response){submit(()->{resetPeer();status.accept("서버 연결 실패 · 주소/토큰 확인 후 다시 시작하세요.");});}
                @Override public void onClosed(WebSocket ws,int code,String reason){submit(()->{resetPeer();status.accept("서버 연결 종료 · 다시 시작하세요.");});}
            });
        });
    }
    private void handle(String text){
        try{
            JSONObject data=new JSONObject(text);
            switch(data.getString("type")){
                case "viewer-ready": jpeg.setEnabled(false);offer();break;
                case "relay-start": resetPeer();jpeg.setEnabled(true);status.accept("호환 모드 전송 중 · 영상이 VM을 경유합니다.");break;
                case "viewer-left": jpeg.setEnabled(false);resetPeer();status.accept("촬영 중 · 웹 뷰어 연결 대기");break;
                case "answer":
                    if(peer==null)break;
                    final PeerConnection current=peer;
                    current.setRemoteDescription(new Sdp(){
                        @Override public void onSetSuccess(){submit(()->{
                            if(peer!=current)return;remoteSet=true;
                            for(IceCandidate ice:pending)current.addIceCandidate(ice);pending.clear();
                        });}
                        @Override public void onSetFailure(String error){status.accept("영상 응답 처리 실패");}
                    },new SessionDescription(SessionDescription.Type.ANSWER,data.getString("sdp")));break;
                case "ice":
                    IceCandidate candidate=new IceCandidate(data.optString("sdpMid","0"),data.getInt("sdpMLineIndex"),data.getString("candidate"));
                    if(peer!=null){if(remoteSet)peer.addIceCandidate(candidate);else if(pending.size()<100)pending.add(candidate);}
                    break;
            }
        }catch(JSONException e){throw new IllegalArgumentException("잘못된 서버 응답");}
    }
    private void offer(){
        resetPeer();
        final int generation=connectionGeneration;
        PeerConnection.RTCConfiguration config=new PeerConnection.RTCConfiguration(Collections.emptyList());
        config.sdpSemantics=PeerConnection.SdpSemantics.UNIFIED_PLAN;
        peer=factory.createPeerConnection(config,new PeerConnection.Observer(){
            public void onSignalingChange(PeerConnection.SignalingState state){}
            public void onIceConnectionChange(PeerConnection.IceConnectionState state){
                status.accept(state==PeerConnection.IceConnectionState.CONNECTED?"영상 전송 중 · 앱을 열어 두세요.":"영상 연결: "+state);
            }
            public void onIceConnectionReceivingChange(boolean receiving){}
            public void onIceGatheringChange(PeerConnection.IceGatheringState state){
                if(state==PeerConnection.IceGatheringState.COMPLETE)submit(()->{
                    if(connectionGeneration==generation)sendGatheredOffer();
                });
            }
            public void onIceCandidate(IceCandidate ice){
                if(privateCandidate(ice.sdp))submit(()->{
                    if(connectionGeneration==generation){gatheredCandidates.add(ice);sendGatheredOffer();}
                });
            }
            public void onIceCandidatesRemoved(IceCandidate[] candidates){}
            public void onAddStream(MediaStream stream){}
            public void onRemoveStream(MediaStream stream){}
            public void onDataChannel(DataChannel channel){}
            public void onRenegotiationNeeded(){}
        });
        if(peer==null)throw new IllegalStateException("WebRTC 초기화 실패");
        PeerConnection current=peer;
        current.addTrack(track,Collections.singletonList("homecam"));
        current.createOffer(new Sdp(){
            @Override public void onCreateSuccess(SessionDescription description){
                submit(()->{
                    if(peer!=current)return;
                    current.setLocalDescription(new Sdp(){
                        @Override public void onSetSuccess(){
                            submit(()->{if(peer==current)sendGatheredOffer();});
                        }
                        @Override public void onSetFailure(String error){status.accept("영상 제안 설정 실패");}
                    },description);
                });
            }
            @Override public void onCreateFailure(String error){status.accept("영상 제안 생성 실패");}
        },new MediaConstraints());
    }
    private void sendGatheredOffer(){
        if(peer==null || offerSent || gatheredCandidates.isEmpty() || peer.iceGatheringState()!=PeerConnection.IceGatheringState.COMPLETE)return;
        SessionDescription local=peer.getLocalDescription();
        if(local==null)return;
        // Send the description and its gathered LAN candidates atomically.
        // The signaling server removes non-LAN candidates from this SDP.
        StringBuilder complete=new StringBuilder(local.description);
        // Android's getLocalDescription() can expose the original SDP without
        // gathered candidates. This MVP has exactly one video media section.
        for(IceCandidate ice:gatheredCandidates)complete.append("a=").append(ice.sdp).append("\r\n");
        try{send(new JSONObject().put("type","offer").put("sdp",complete.toString()));offerSent=true;}
        catch(JSONException ignored){}
    }
    static boolean privateCandidate(String candidate){
        String[] parts=candidate.split(" ");
        if(parts.length<8 || !"host".equals(parts[7]))return false;
        String ip=parts[4];
        if(ip.startsWith("10.") || ip.startsWith("192.168."))return true;
        if(ip.startsWith("172."))try{int n=Integer.parseInt(ip.split("[.]")[1]);return n>=16 && n<=31;}catch(Exception ignored){}
        return false;
    }
    private void send(JSONObject data){WebSocket ws=socket;if(ws!=null && !closed)ws.send(data.toString());}
    private void resetPeer(){connectionGeneration++;offerSent=false;gatheredCandidates.clear();if(peer!=null){peer.close();peer.dispose();peer=null;}remoteSet=false;pending.clear();}
    @Override public void close(){
        if(closed)return;closed=true;
        jpeg.close();
        if(socket!=null){socket.close(1000,"stopped");socket=null;}
        executor.execute(()->{
            resetPeer();
            if(capturer!=null){try{capturer.stopCapture();}catch(InterruptedException e){Thread.currentThread().interrupt();}capturer.dispose();}
            if(track!=null){track.removeSink(jpeg);track.removeSink(preview);track.dispose();}
            if(source!=null)source.dispose();
            if(helper!=null)helper.dispose();
            if(factory!=null)factory.dispose();
            preview.release();egl.release();
            client.dispatcher().executorService().shutdown();
            client.connectionPool().evictAll();
        });
        executor.shutdown();
    }
    private static class Sdp implements SdpObserver {
        public void onCreateSuccess(SessionDescription d){}
        public void onSetSuccess(){}
        public void onCreateFailure(String error){}
        public void onSetFailure(String error){}
    }
}
