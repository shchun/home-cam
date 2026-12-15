package local.homecam;

import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.graphics.YuvImage;
import android.os.SystemClock;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import org.webrtc.VideoFrame;
import org.webrtc.VideoSink;

/** Optional, bounded JPEG encoding; frames exist only in memory. */
final class JpegRelay implements VideoSink, AutoCloseable {
    private final ExecutorService encoder=Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy=new AtomicBoolean();
    private final Consumer<byte[]> output;
    private volatile boolean enabled,closed;
    private long nextFrame;
    JpegRelay(Consumer<byte[]> output){this.output=output;}
    void setEnabled(boolean value){enabled=value;}
    @Override public void onFrame(VideoFrame frame){
        long now=SystemClock.elapsedRealtime();
        if(!enabled || closed || now<nextFrame || !busy.compareAndSet(false,true))return;
        nextFrame=now+200;
        frame.retain();
        try{
            encoder.execute(()->{
                VideoFrame.I420Buffer buffer=null;
                try{
                    if(!enabled || closed)return;
                    buffer=frame.getBuffer().toI420();
                    int width=buffer.getWidth(),height=buffer.getHeight();
                    if((width&1)!=0 || (height&1)!=0)return;
                    byte[] nv21=new byte[width*height*3/2];
                    ByteBuffer y=buffer.getDataY(),u=buffer.getDataU(),v=buffer.getDataV();
                    for(int row=0;row<height;row++)
                        for(int col=0;col<width;col++)nv21[row*width+col]=y.get(row*buffer.getStrideY()+col);
                    int offset=width*height;
                    for(int row=0;row<height/2;row++)
                        for(int col=0;col<width/2;col++){
                            nv21[offset++]=v.get(row*buffer.getStrideV()+col);
                            nv21[offset++]=u.get(row*buffer.getStrideU()+col);
                        }
                    ByteArrayOutputStream packet=new ByteArrayOutputStream();
                    packet.write(frame.getRotation()/90);
                    new YuvImage(nv21,ImageFormat.NV21,width,height,null).compressToJpeg(new Rect(0,0,width,height),55,packet);
                    if(enabled && !closed && packet.size()<=262144)output.accept(packet.toByteArray());
                }finally{
                    if(buffer!=null)buffer.release();
                    frame.release();busy.set(false);
                }
            });
        }catch(RejectedExecutionException e){frame.release();busy.set(false);}
    }
    @Override public void close(){closed=true;enabled=false;encoder.shutdown();}
}
