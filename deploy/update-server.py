"""Deploy the staged source with health checks and image rollback."""
from pathlib import Path
import json, subprocess, time, urllib.request
root = Path.home() / 'home-cam'
old = subprocess.check_output(['docker','inspect','home-cam','--format','{{.Image}}'],text=True).strip()
def run(*args):
    subprocess.run(args,check=True,stdout=subprocess.DEVNULL)
def replace(image):
    subprocess.run(['docker','rm','-f','home-cam'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    run('docker','run','-d','--name','home-cam','--network','host','--env-file',str(root/'.env'),'--restart','unless-stopped','--memory','192m','--cpus','0.5','--cap-drop','ALL','--security-opt','no-new-privileges',image)
run('docker','build','-f',str(root/'deploy/Dockerfile'),'-t','home-cam:0.5-facing',str(root))
try:
    replace('home-cam:0.5-facing')
    for attempt in range(15):
        try:
            config=json.load(urllib.request.urlopen('http://127.0.0.1:8660/home-cam/api/auth-config',timeout=2))
            if config.get('googleEnabled') and config.get('passwordEnabled') is False:
                print('Server ready; Google-only authentication retained');break
        except Exception: pass
        time.sleep(1)
    else: raise RuntimeError('Readiness check failed')
except BaseException:
    replace(old)
    raise
