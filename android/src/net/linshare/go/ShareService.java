package net.linshare.go;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.*;
import java.io.*;
import java.net.*;
import org.json.*;

public class ShareService extends Service {
 public static volatile String startupError;
 private java.lang.Process core;
 private WifiManager.MulticastLock multicast;
 private WifiManager.WifiLock wifiLock;
 private PowerManager.WakeLock wakeLock;
 private volatile boolean destroyed;
 private Boolean lastEnabled;
 private NotificationManager manager;
 private static final String HOME="http://127.0.0.1:48773";
 private Notification notification(boolean enabled) {
  Intent openIntent=new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
  PendingIntent open=PendingIntent.getActivity(this,0,openIntent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
  PendingIntent toggle=PendingIntent.getService(this,1,new Intent(this,ShareService.class).setAction("toggle"),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
  return new Notification.Builder(this,"sharing").setSmallIcon(getResources().getIdentifier("notification_icon","drawable",getPackageName()))
   .setContentTitle(enabled?"邻享正在附近共享":"邻享共享已暂停").setContentText("点击打开共享空间 · 后台持续运行").setContentIntent(open).setOngoing(true)
   .addAction(new Notification.Action.Builder(null,enabled?"关闭共享":"开启共享",toggle).build()).build();
 }
 @Override public void onCreate() {
  super.onCreate(); startupError=null;
  manager=getSystemService(NotificationManager.class);
  manager.createNotificationChannel(new NotificationChannel("sharing","附近共享",NotificationManager.IMPORTANCE_LOW));
  startForeground(1,notification(true),ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
  WifiManager wifi=(WifiManager)getApplicationContext().getSystemService(WIFI_SERVICE);
  multicast=wifi.createMulticastLock("linshare-discovery");multicast.setReferenceCounted(false);multicast.acquire();
  wifiLock=wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF,"linshare-sharing");wifiLock.setReferenceCounted(false);wifiLock.acquire();
  wakeLock=((PowerManager)getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"linshare:sharing");wakeLock.setReferenceCounted(false);wakeLock.acquire();
  ensureCore();
 }
 private synchronized void ensureCore() {
  if(destroyed||(core!=null&&core.isAlive()))return;
  startupError=null;
  try {
   File data=new File(getFilesDir(),"shelf");data.mkdirs();NetworkSnapshot.write(data);
   ProcessBuilder builder=new ProcessBuilder(getApplicationInfo().nativeLibraryDir+"/libcore.so","-data",data.getAbsolutePath(),"-name",Build.MODEL,"-no-open");
   builder.directory(getFilesDir());builder.environment().put("HOME",getFilesDir().getAbsolutePath());builder.environment().put("TMPDIR",getCacheDir().getAbsolutePath());
   builder.redirectErrorStream(true);builder.redirectOutput(ProcessBuilder.Redirect.appendTo(new File(getFilesDir(),"core.log")));
   final java.lang.Process started=builder.start();
   core=started;
   new Thread(()->{while(!destroyed&&started.isAlive()){
    try {NetworkSnapshot.write(data);JSONObject state=request("/api/state",null);boolean enabled=state.getJSONObject("self").getBoolean("enabled");boolean auto=state.getJSONObject("self").optBoolean("autoSave");
     synchronized(ShareService.this){if(!destroyed){boolean active=enabled||auto||AppDownloads.get(ShareService.this).isActive();if(active){if(!wakeLock.isHeld())wakeLock.acquire();if(!wifiLock.isHeld())wifiLock.acquire();if(!multicast.isHeld())multicast.acquire();}else{if(wakeLock.isHeld())wakeLock.release();if(wifiLock.isHeld())wifiLock.release();}}}
     if(lastEnabled==null||lastEnabled!=enabled){manager.notify(1,notification(enabled));lastEnabled=enabled;}
     AppDownloads.get(ShareService.this).importLegacy(state.getJSONArray("peers"));
     if(auto)AppDownloads.get(ShareService.this).autoSave(state.getJSONArray("peers"));
    }catch(Exception e){android.util.Log.w("LinShare","Service update failed",e);}
    try{Thread.sleep(3000);}catch(InterruptedException e){return;}
   }}).start();
   new Thread(()->{try{int code=started.waitFor();if(!destroyed)startupError="共享服务已退出（"+code+"），请重新打开应用。";}catch(InterruptedException ignored){}}).start();
  }catch(Exception e){startupError="共享服务启动失败："+e.getMessage();android.util.Log.e("LinShare","Go core failed",e);stopSelf();}
 }
 private JSONObject request(String path,JSONObject body)throws Exception {
  HttpURLConnection c=(HttpURLConnection)new URL(HOME+path).openConnection();c.setConnectTimeout(2000);c.setReadTimeout(5000);
  try{if(body!=null){c.setRequestMethod("POST");c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json");try(OutputStream out=c.getOutputStream()){out.write(body.toString().getBytes("UTF-8"));}}
   try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] buffer=new byte[8192];int n;while((n=in.read(buffer))!=-1)out.write(buffer,0,n);return new JSONObject(out.toString("UTF-8"));}
  }finally{c.disconnect();}
 }
 @Override public int onStartCommand(Intent intent,int flags,int id){
  ensureCore();
  if(intent!=null&&("toggle".equals(intent.getAction())||"stop".equals(intent.getAction())))new Thread(()->{try{JSONObject self=request("/api/state",null).getJSONObject("self");self.put("enabled","stop".equals(intent.getAction())?false:!self.getBoolean("enabled"));request("/api/settings",self);}catch(Exception e){android.util.Log.e("LinShare","Toggle sharing failed",e);}}).start();
  return START_STICKY;
 }
 @Override public synchronized void onDestroy(){destroyed=true;if(core!=null)core.destroy();if(multicast!=null&&multicast.isHeld())multicast.release();if(wifiLock!=null&&wifiLock.isHeld())wifiLock.release();if(wakeLock!=null&&wakeLock.isHeld())wakeLock.release();super.onDestroy();}
 @Override public IBinder onBind(Intent intent){return null;}
}
