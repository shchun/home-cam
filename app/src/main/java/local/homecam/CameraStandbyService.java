package local.homecam;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;
import java.net.URI;
import org.webrtc.SurfaceViewRenderer;

public class CameraStandbyService extends Service {
    static final String STOP="local.homecam.STOP";
    private static final String CHANNEL="remote-camera";
    private static final int NOTIFICATION=100;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final IBinder binder=new LocalBinder();
    private RemoteCameraSession session;
    private PowerManager.WakeLock wakeLock;
    private volatile String state="원격 대기 꺼짐";
    public final class LocalBinder extends Binder {CameraStandbyService service(){return CameraStandbyService.this;}}
    @Override public void onCreate(){
        super.onCreate();
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL,"Home Cam 원격 대기",NotificationManager.IMPORTANCE_LOW));
    }
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent==null)return START_NOT_STICKY;
        if(STOP.equals(intent.getAction())){disarm();return START_NOT_STICKY;}
        if(session!=null)return START_NOT_STICKY;
        try{
            if(Build.VERSION.SDK_INT>=30)startForeground(NOTIFICATION,notification("원격 대기 준비 중"),ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA);
            else startForeground(NOTIFICATION,notification("원격 대기 준비 중"));
            URI endpoint=new URI(intent.getStringExtra("endpoint"));
            String secret=intent.getStringExtra("token");
            if(!"https".equals(endpoint.getScheme()) || endpoint.getHost()==null || endpoint.getUserInfo()!=null || secret==null || secret.length()<24)
                throw new IllegalArgumentException("서버 주소 또는 카메라 토큰 오류");
            wakeLock=((PowerManager)getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"HomeCam:RemoteStandby");
            wakeLock.acquire();
            session=new RemoteCameraSession(this,endpoint,secret,message->main.post(()->{
                if(session==null)return;
                state=message;getSystemService(NotificationManager.class).notify(NOTIFICATION,notification(message));
            }));
            session.start();
        }catch(Exception error){state="원격 대기 시작 실패: "+error.getMessage();disarmResources();stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();}
        return START_NOT_STICKY;
    }
    private Notification notification(String text){
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop=PendingIntent.getService(this,1,new Intent(this,CameraStandbyService.class).setAction(STOP),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this,CHANNEL).setSmallIcon(local.homecam.R.drawable.ic_camera)
            .setContentTitle("Home Cam · 원격 대기").setContentText(text).setContentIntent(open)
            .setOngoing(true).addAction(new Notification.Action.Builder(null,"원격 대기 중지",stop).build()).build();
    }
    String state(){return state;}
    boolean armed(){return session!=null;}
    boolean capturing(){return session!=null && session.isCapturing();}
    void attachPreview(SurfaceViewRenderer renderer){
        if(session==null)return;
        renderer.init(session.eglContext(),null);renderer.setMirror(false);
        renderer.setScalingType(org.webrtc.RendererCommon.ScalingType.SCALE_ASPECT_FIT);
        session.setPreview(renderer);
    }
    void detachPreview(){if(session!=null)session.setPreview(null);}
    private void disarmResources(){
        if(session!=null){session.close();session=null;}
        if(wakeLock!=null){if(wakeLock.isHeld())wakeLock.release();wakeLock=null;}
    }
    private void disarm(){disarmResources();state="원격 대기 꺼짐";stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();}
    @Override public IBinder onBind(Intent intent){return binder;}
    @Override public void onDestroy(){disarmResources();super.onDestroy();}
}
