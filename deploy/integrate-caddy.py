from pathlib import Path
import datetime, subprocess, urllib.request, urllib.error

config = Path.home() / 'hbst-agent/deploy/Caddyfile'
original = config.read_text()
if '@home_cam' in original:
    raise SystemExit('Home Cam route already exists; inspect before proceeding')
if original.count('basic_auth {') != 1 or original.count('chat.precipi.com {') != 1:
    raise SystemExit('Unexpected existing Caddy configuration')
candidate = original.replace('basic_auth {', '@hermes_auth not path /home-cam /home-cam/*\n\tbasic_auth @hermes_auth {', 1)
candidate = candidate.replace('chat.precipi.com {', '''chat.precipi.com {
    @home_cam path /home-cam /home-cam/*
    handle @home_cam {
        reverse_proxy 127.0.0.1:8660
    }
''', 1)
backup=config.with_name('Caddyfile.before-home-cam-'+datetime.datetime.now().strftime('%Y%m%d%H%M%S'))
backup.write_text(original)
temp=Path.home()/'home-cam/Caddyfile.candidate'
temp.write_text(candidate)
def run(*args): subprocess.run(args,check=True,stdout=subprocess.DEVNULL)
run('docker','cp',str(temp),'hermes_caddy:/tmp/homecam.Caddyfile')
run('docker','exec','hermes_caddy','caddy','validate','--config','/tmp/homecam.Caddyfile','--adapter','caddyfile')
try:
    config.write_text(candidate)
    run('docker','exec','hermes_caddy','caddy','reload','--config','/etc/caddy/Caddyfile','--adapter','caddyfile')
    assert urllib.request.urlopen('https://chat.precipi.com/home-cam/',timeout=15).status == 200
    try:
        urllib.request.urlopen('https://chat.precipi.com/',timeout=15)
        raise RuntimeError('Original site unexpectedly lost authentication')
    except urllib.error.HTTPError as e:
        assert e.code == 401
    print('Home Cam route 200; original site still 401; backup saved')
except BaseException:
    config.write_text(original)
    run('docker','exec','hermes_caddy','caddy','reload','--config','/etc/caddy/Caddyfile','--adapter','caddyfile')
    raise
