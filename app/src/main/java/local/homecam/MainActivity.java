package local.homecam;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.*;
import android.widget.*;
import java.net.URI;
import org.webrtc.SurfaceViewRenderer;

public class MainActivity extends Activity {
    private TextView status;
    private EditText endpoint,token;
    private SurfaceViewRenderer preview;
    private LinearLayout layout;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private CameraStandbyService service;
    private boolean bound,resumed,previewAttached,wasCapturing;
    private final ServiceConnection connection=new ServiceConnection(){
        public void onServiceConnected(ComponentName name,IBinder binder){
            service=((CameraStandbyService.LocalBinder)binder).service();refresh();
        }
        public void onServiceDisconnected(ComponentName name){releasePreview();service=null;bound=false;}
    };
    private final Runnable poll=new Runnable(){public void run(){if(resumed){refresh();ui.postDelayed(this,1000);}}};
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        layout=new LinearLayout(this);layout.setOrientation(LinearLayout.VERTICAL);
        layout.setOnApplyWindowInsetsListener((view,insets)->{
            if(Build.VERSION.SDK_INT>=30){android.graphics.Insets bars=insets.getInsets(android.view.WindowInsets.Type.systemBars());view.setPadding(32+bars.left,32+bars.top,32+bars.right,32+bars.bottom);}
            else view.setPadding(32+insets.getSystemWindowInsetLeft(),32+insets.getSystemWindowInsetTop(),32+insets.getSystemWindowInsetRight(),32+insets.getSystemWindowInsetBottom());
            return insets;
        });
        status=new TextView(this);status.setTextSize(18);status.setText("Home Cam\n원격 대기를 켜면 웹 시청 시에만 카메라가 켜집니다.");
        endpoint=new EditText(this);endpoint.setSingleLine(true);endpoint.setHint("HTTPS 서버 주소");
        endpoint.setText(getPreferences(0).getString("endpoint","https://homecam.precipi.com/home-cam/"));
        token=new EditText(this);token.setSingleLine(true);token.setHint("카메라 연결 토큰");token.setInputType(129);
        Button arm=new Button(this);arm.setText("원격 대기 켜기");
        Button stop=new Button(this);stop.setText("원격 대기 중지");
        TextView help=new TextView(this);help.setText("처음 한 번 원격 대기를 켜 두세요. 홈 화면이나 화면 꺼짐 상태에서도 시청자가 접속하면 촬영하고, 나가면 카메라를 끕니다. 재부팅·강제 종료 후에는 다시 켜야 합니다.");
        layout.addView(status);layout.addView(endpoint);layout.addView(token);layout.addView(arm);layout.addView(stop);layout.addView(help);
        preview=new SurfaceViewRenderer(this);layout.addView(preview,new LinearLayout.LayoutParams(-1,0,1));
        setContentView(layout);
        arm.setOnClickListener(v->{
            if(checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[]{Manifest.permission.CAMERA},1);
            else arm();
        });
        stop.setOnClickListener(v->{
            releasePreview();unbind();
            stopService(new Intent(this,CameraStandbyService.class));
            status.setText("Home Cam\n원격 대기 꺼짐");
        });
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants){
        super.onRequestPermissionsResult(code,permissions,grants);
        if(code==1 && grants.length>0 && grants[0]==PackageManager.PERMISSION_GRANTED)arm();
        else if(code==1)status.setText("카메라 권한이 필요합니다.");
    }
    private void arm(){
        if(service!=null && service.armed()){status.setText("이미 원격 대기 중입니다.");return;}
        try{
            URI uri=new URI(endpoint.getText().toString().trim());
            if(!"https".equals(uri.getScheme()) || uri.getHost()==null || uri.getUserInfo()!=null || uri.getQuery()!=null || uri.getFragment()!=null)throw new Exception("HTTPS 서버 주소를 입력하세요.");
            String secret=token.getText().toString().trim();if(secret.length()<24)throw new Exception("카메라 연결 토큰을 입력하세요.");
            getPreferences(0).edit().putString("endpoint",uri.toString()).apply();
            Intent intent=new Intent(this,CameraStandbyService.class).putExtra("endpoint",uri.toString()).putExtra("token",secret);
            startForegroundService(intent);token.setText("");bind(true);
            if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},2);
        }catch(Exception error){status.setText("시작 실패: "+error.getMessage());}
    }
    private void bind(boolean create){
        if(!bound)bound=bindService(new Intent(this,CameraStandbyService.class),connection,create?BIND_AUTO_CREATE:0);
    }
    private void unbind(){if(bound){unbindService(connection);bound=false;}service=null;}
    private void refresh(){
        if(service==null)return;
        status.setText("Home Cam\n"+service.state());
        if(!service.armed()){releasePreview();return;}
        if(!previewAttached){
            layout.removeView(preview);preview=new SurfaceViewRenderer(this);
            layout.addView(preview,new LinearLayout.LayoutParams(-1,0,1));
            service.attachPreview(preview);previewAttached=true;
        }
        boolean capturing=service.capturing();
        if(wasCapturing && !capturing)preview.clearImage();
        wasCapturing=capturing;
    }
    private void releasePreview(){
        if(service!=null)service.detachPreview();
        if(previewAttached){preview.release();previewAttached=false;}
        wasCapturing=false;
    }
    @Override protected void onResume(){super.onResume();resumed=true;bind(false);ui.post(poll);}
    @Override protected void onPause(){resumed=false;ui.removeCallbacks(poll);releasePreview();unbind();super.onPause();}
}
