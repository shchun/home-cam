package local.homecam;

import android.content.Context;
import java.net.URI;
import java.util.concurrent.*;
import java.util.function.Consumer;
import okhttp3.*;
import org.json.*;
import org.webrtc.*;

/** A foreground-service-owned control connection. No camera is opened while idle. */
final class RemoteCameraSession implements AutoCloseable {
    private final Context context;
    private final Consumer<String> status;
    private final ScheduledExecutorService worker=Executors.newSingleThreadScheduledExecutor();
    private final OkHttpClient client=new OkHttpClient.Builder().pingInterval(20,TimeUnit.SECONDS).build();
    private final EglBase egl;
    private final JpegRelay jpeg;
    private final URI endpoint;
    private final String secret;
    private volatile WebSocket socket;
    private volatile boolean closed;
    private volatile VideoSink preview;
    private volatile boolean capturing;
    private String facing;
    private CameraVideoCapturer capturer;
    private SurfaceTextureHelper helper;
    private int reconnectAttempt;
    private volatile int captureGeneration;

    RemoteCameraSession(Context context,URI endpoint,String secret,Consumer<String> status){
        this.context=context.getApplicationContext();this.endpoint=endpoint;this.secret=secret;this.status=status;
        facing=this.context.getSharedPreferences("camera",Context.MODE_PRIVATE).getString("facing","back");
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(this.context).createInitializationOptions());
        egl=EglBase.create();
        jpeg=new JpegRelay(bytes->{
            WebSocket current=socket;
            if(!closed && current!=null && current.queueSize()<262144)current.send(okio.ByteString.of(bytes));
        });
    }
    EglBase.Context eglContext(){return egl.getEglBaseContext();}
    void setPreview(VideoSink sink){preview=sink;}
    boolean isCapturing(){return capturing;}
    void start(){submit(this::connect);}
    private void submit(Runnable action){
        if(closed)return;
        try{worker.execute(()->{if(!closed)try{action.run();}catch(Exception e){stopCapture();status.accept("원격 대기 오류: "+e.getMessage());}});}
        catch(RejectedExecutionException ignored){}
    }
    private void connect(){
        if(closed)return;
        status.accept("서버 연결 중 · 카메라 꺼짐");
        String url="wss://"+endpoint.getRawAuthority()+"/home-cam/ws/camera";
        socket=client.newWebSocket(new Request.Builder().url(url).header("Authorization","Bearer "+secret).build(),new WebSocketListener(){
            @Override public void onOpen(WebSocket ws,Response response){submit(()->{
                if(socket!=ws){ws.close(1000,"obsolete");return;}
                reconnectAttempt=0;reportCaptureState();status.accept("원격 대기 · 시청자 없음 · 카메라 꺼짐");
            });}
            @Override public void onMessage(WebSocket ws,String text){submit(()->{
                if(socket!=ws)return;
                try{
                    JSONObject message=new JSONObject(text);
                    switch(message.getString("type")){
                        case "relay-start": startCapture();break;
                        case "set-facing":
                            String requested=message.optString("facing");
                            if((requested.equals("front") || requested.equals("back")) && !requested.equals(facing)){
                                boolean active=capturer!=null;stopCapture();facing=requested;
                                context.getSharedPreferences("camera",Context.MODE_PRIVATE).edit().putString("facing",facing).apply();
                                if(active)startCapture();else reportCaptureState();
                            }else reportCaptureState();
                            break;
                        case "viewer-left": stopCapture();status.accept("원격 대기 · 시청자 없음 · 카메라 꺼짐");break;
                    }
                }catch(JSONException e){status.accept("서버 응답 오류");}
            });}
            @Override public void onFailure(WebSocket ws,Throwable error,Response response){disconnected(ws,response!=null?response.code():0);}
            @Override public void onClosed(WebSocket ws,int code,String reason){disconnected(ws,0);}
        });
    }
    private void disconnected(WebSocket ws,int httpCode){
        submit(()->{
            if(socket!=ws)return;
            socket=null;stopCapture();
            if(httpCode==401){
                status.accept("카메라 토큰 오류 · 원격 대기를 다시 설정하세요.");
                return;
            }
            long delay=httpCode==409?30:Math.min(30,1L<<Math.min(reconnectAttempt++,5));
            status.accept("서버 재연결 대기 · 카메라 꺼짐");
            worker.schedule(()->{if(!closed)connect();},delay,TimeUnit.SECONDS);
        });
    }
    private void startCapture(){
        if(capturer!=null)return;
        final int generation=++captureGeneration;
        status.accept("시청자 접속 · 카메라 시작 중");
        CameraEnumerator cameras=new Camera2Enumerator(context);
        for(String name:cameras.getDeviceNames())if(facing.equals("front")?cameras.isFrontFacing(name):cameras.isBackFacing(name)){
            capturer=cameras.createCapturer(name,new CameraVideoCapturer.CameraEventsHandler(){
                public void onCameraError(String error){if(generation==captureGeneration)captureFailed("카메라 오류: "+error);}
                public void onCameraDisconnected(){if(generation==captureGeneration)captureFailed("카메라 연결 종료");}
                public void onCameraFreezed(String error){if(generation==captureGeneration)captureFailed("카메라 응답 없음");}
                public void onCameraOpening(String name){}
                public void onFirstFrameAvailable(){submit(()->{if(generation==captureGeneration){capturing=true;reportCaptureState();status.accept("서버 중계 전송 중 · 카메라 켜짐");}});}
                public void onCameraClosed(){}
            });
            break;
        }
        if(capturer==null)throw new IllegalStateException("선택한 카메라가 없습니다.");
        helper=SurfaceTextureHelper.create("HomeCamRemoteCapture",egl.getEglBaseContext());
        capturer.initialize(helper,context,new CapturerObserver(){
            public void onCapturerStarted(boolean success){if(!success && generation==captureGeneration)captureFailed("카메라를 시작할 수 없습니다.");}
            public void onCapturerStopped(){if(generation==captureGeneration)capturing=false;}
            public void onFrameCaptured(VideoFrame frame){
                if(closed || generation!=captureGeneration)return;
                jpeg.onFrame(frame);
                VideoSink sink=preview;if(sink!=null)sink.onFrame(frame);
            }
        });
        jpeg.setEnabled(true);
        capturer.startCapture(640,480,15);
    }
    private void captureFailed(String message){
        submit(()->{
            stopCapture();status.accept(message+" · 탭에서 원격 대기를 다시 켜세요.");
            WebSocket current=socket;
            if(current!=null)try{current.send(new JSONObject().put("type","camera-error").put("error","카메라를 시작할 수 없습니다. 탭의 원격 대기 상태를 확인하세요.").toString());}
            catch(JSONException ignored){}
        });
    }
    private void stopCapture(){
        captureGeneration++;
        jpeg.setEnabled(false);capturing=false;
        CameraVideoCapturer old=capturer;capturer=null;
        if(old!=null){try{old.stopCapture();}catch(InterruptedException e){Thread.currentThread().interrupt();}finally{old.dispose();}}
        if(helper!=null){helper.dispose();helper=null;}
        reportCaptureState();
    }
    private void reportCaptureState(){
        WebSocket current=socket;
        if(!closed && current!=null)try{current.send(new JSONObject().put("type","camera-state").put("capturing",capturing).put("facing",facing).toString());}
        catch(JSONException ignored){}
    }
    @Override public void close(){
        if(closed)return;closed=true;preview=null;
        WebSocket current=socket;socket=null;if(current!=null)current.close(1000,"remote standby disabled");
        worker.execute(()->{
            stopCapture();jpeg.close();egl.release();
            client.dispatcher().executorService().shutdown();client.connectionPool().evictAll();
        });
        worker.shutdown();
    }
}
