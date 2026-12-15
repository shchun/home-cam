package local.homecam;

import android.app.Activity;
import android.os.Bundle;
import android.Manifest;
import android.content.pm.PackageManager;
import android.view.WindowManager;
import android.widget.*;
import android.net.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import okhttp3.*;
import org.json.*;
import org.webrtc.*;

public class MainActivity extends Activity {
    private TextView status;
    private EditText endpoint, token;
    private RtcCamera camera;
    private SurfaceViewRenderer preview;
    private int generation;
    private boolean active;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout layout=new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);layout.setPadding(32,48,32,32);
        layout.setOnApplyWindowInsetsListener((view,insets)->{
            if(android.os.Build.VERSION.SDK_INT>=30){
                android.graphics.Insets bars=insets.getInsets(android.view.WindowInsets.Type.systemBars());
                view.setPadding(32+bars.left,32+bars.top,32+bars.right,32+bars.bottom);
            }else view.setPadding(32+insets.getSystemWindowInsetLeft(),32+insets.getSystemWindowInsetTop(),32+insets.getSystemWindowInsetRight(),32+insets.getSystemWindowInsetBottom());
            return insets;
        });
        status=new TextView(this);status.setTextSize(18);
        status.setText("Home Cam\n같은 Wi-Fi에서 웹 뷰어에 연결합니다.\n앱을 열어 두면 후면 카메라를 전송합니다.");
        endpoint=new EditText(this);endpoint.setSingleLine(true);endpoint.setHint("https://서버/home-cam/");
        endpoint.setText(getPreferences(0).getString("endpoint","https://homecam.precipi.com/home-cam/"));
        token=new EditText(this);token.setSingleLine(true);token.setHint("카메라 연결 토큰");
        token.setInputType(129);
        Button start=new Button(this);start.setText("촬영 시작");
        Button stop=new Button(this);stop.setText("촬영 중지");
        layout.addView(status);layout.addView(endpoint);layout.addView(token);layout.addView(start);layout.addView(stop);
        preview=new SurfaceViewRenderer(this);
        layout.addView(preview,new LinearLayout.LayoutParams(-1,0,1));
        setContentView(layout);
        start.setOnClickListener(v->{
            if(checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[]{Manifest.permission.CAMERA},1);
            else start();
        });
        stop.setOnClickListener(v->stop());
    }
    @Override public void onRequestPermissionsResult(int r,String[] p,int[] g){
        super.onRequestPermissionsResult(r,p,g);
        if(r==1 && g.length>0 && g[0]==PackageManager.PERMISSION_GRANTED)start();
        else status.setText("카메라 권한이 필요합니다.");
    }
    private void start(){
        if(active)return;
        try{
            ConnectivityManager cm=(ConnectivityManager)getSystemService(CONNECTIVITY_SERVICE);
            NetworkCapabilities caps=cm.getNetworkCapabilities(cm.getActiveNetwork());
            if(caps==null || !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI))
                throw new Exception("Wi-Fi에 연결하세요.");
            URI uri=new URI(endpoint.getText().toString().trim());
            if(!"https".equals(uri.getScheme()) || uri.getHost()==null || uri.getUserInfo()!=null || uri.getQuery()!=null || uri.getFragment()!=null)
                throw new Exception("HTTPS 서버 주소를 입력하세요.");
            String secret=token.getText().toString().trim();
            if(secret.length()<24)throw new Exception("카메라 연결 토큰을 확인하세요.");
            getPreferences(0).edit().putString("endpoint",uri.toString()).apply();
            active=true;
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            int current=++generation;
            // Each capture session owns its renderer, including asynchronous cleanup.
            LinearLayout parent=(LinearLayout)preview.getParent();
            parent.removeView(preview);
            preview=new SurfaceViewRenderer(this);
            parent.addView(preview,new LinearLayout.LayoutParams(-1,0,1));
            camera=new RtcCamera(this,preview,message->runOnUiThread(()->{if(active && current==generation)status.setText("Home Cam\n"+message);}));
            camera.start(uri,secret);
            token.setText("");
        }catch(Exception e){stop();status.setText("시작 실패: "+e.getMessage());}
    }
    private void stop(){
        active=false; generation++;
        if(camera!=null){camera.close();camera=null;}
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        status.setText("촬영 중지됨");
    }
    @Override protected void onPause(){super.onPause();stop();}
}
