from pathlib import Path
import json,subprocess,time,urllib.request
root=Path.home()/'home-cam';env=root/'.env';original=env.read_bytes()
old_image=subprocess.check_output(['docker','inspect','home-cam','--format','{{.Image}}'],text=True).strip()
fold=json.loads((root/'fold5-camera.json').read_text())
lines=original.decode().splitlines()
existing=next((line.split('=',1)[1] for line in lines if line.startswith('HOME_CAM_ADDITIONAL_CAMERAS=')),'[]')
devices=[device for device in json.loads(existing) if device['id']!=fold['id']]+[fold]
lines=[line for line in lines if not line.startswith('HOME_CAM_ADDITIONAL_CAMERAS=')]
lines.append('HOME_CAM_ADDITIONAL_CAMERAS='+json.dumps(devices,ensure_ascii=False,separators=(',',':')))
backup=root/'.env.before-fold5';backup.write_bytes(original);backup.chmod(0o600)
def run(*args):subprocess.run(args,check=True,stdout=subprocess.DEVNULL)
def replace(image):
    subprocess.run(['docker','rm','-f','home-cam'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    run('docker','run','-d','--name','home-cam','--network','host','--env-file',str(env),'--restart','unless-stopped','--memory','192m','--cpus','0.5','--cap-drop','ALL','--security-opt','no-new-privileges',image)
try:
    env.write_text('\n'.join(lines)+'\n');env.chmod(0o600);replace('home-cam:0.4-cameras')
    for attempt in range(15):
        try:
            config=json.load(urllib.request.urlopen('http://127.0.0.1:8660/home-cam/api/auth-config',timeout=2))
            if config.get('googleEnabled') and config.get('passwordEnabled') is False:
                print('Two-camera server ready; Google-only authentication retained');break
        except Exception:pass
        time.sleep(1)
    else:raise RuntimeError('Readiness check failed')
except BaseException:
    env.write_bytes(original);replace(old_image);print('Rolled back');raise
