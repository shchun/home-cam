from pathlib import Path
import json,subprocess,time,urllib.request

root=Path.home()/'home-cam'
env=root/'.env'
original=env.read_bytes()
image=subprocess.check_output(['docker','inspect','home-cam','--format','{{.Image}}'],text=True).strip()
config=json.loads((root/'google-config.json').read_text())
if set(config)!={'HOME_CAM_GOOGLE_CLIENT_ID','HOME_CAM_GOOGLE_ALLOWED_EMAILS','HOME_CAM_PASSWORD_LOGIN_ENABLED'}:
    raise SystemExit('Unexpected config keys')
backup=root/'.env.before-google'
backup.write_bytes(original);backup.chmod(0o600)
lines=original.decode().splitlines()
for key,value in config.items():
    if '\n' in value or '\r' in value:raise ValueError('Invalid environment value')
    lines=[line for line in lines if not line.startswith(key+'=')]
    lines.append(key+'='+value)
if config['HOME_CAM_PASSWORD_LOGIN_ENABLED']=='false':
    lines=[line for line in lines if not line.startswith('HOME_CAM_VIEWER_PASSWORD=')]
def run(*args):subprocess.run(args,check=True,stdout=subprocess.DEVNULL)
def replace(tag):
    subprocess.run(['docker','rm','-f','home-cam'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    run('docker','run','-d','--name','home-cam','--network','host','--env-file',str(env),
        '--restart','unless-stopped','--memory','192m','--cpus','0.5','--cap-drop','ALL',
        '--security-opt','no-new-privileges',tag)
try:
    env.write_text('\n'.join(lines)+'\n');env.chmod(0o600)
    replace('home-cam:0.3-google')
    for attempt in range(15):
        try:
            result=json.load(urllib.request.urlopen('http://127.0.0.1:8660/home-cam/api/auth-config',timeout=2))
            if result.get('googleEnabled') and result.get('googleClientId')==config['HOME_CAM_GOOGLE_CLIENT_ID'] and result.get('passwordEnabled')==(config['HOME_CAM_PASSWORD_LOGIN_ENABLED']!='false'):
                print('Google login enabled; password login '+('disabled' if not result['passwordEnabled'] else 'enabled'))
                break
        except Exception:pass
        time.sleep(1)
    else:raise RuntimeError('New service failed readiness')
except BaseException:
    env.write_bytes(original);replace(image)
    print('Rolled back to previous service')
    raise
