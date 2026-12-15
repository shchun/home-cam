from pathlib import Path
import datetime, subprocess

config=Path.home()/'hbst-agent/deploy/Caddyfile'
original=config.read_text()
if 'homecam.precipi.com {' in original:
    raise SystemExit('Dedicated host already exists; inspect first')
candidate=original+"""
# Home Cam uses its own origin, outside the Hermes service worker scope.
homecam.precipi.com {
    @root path /
    redir @root /home-cam/ 302
    reverse_proxy 127.0.0.1:8660
}
"""
backup=config.with_name('Caddyfile.before-homecam-origin-'+datetime.datetime.now().strftime('%Y%m%d%H%M%S'))
backup.write_text(original)
temp=Path.home()/'home-cam/Caddyfile.dedicated'
temp.write_text(candidate)
def run(*args):subprocess.run(args,check=True,stdout=subprocess.DEVNULL)
run('docker','cp',str(temp),'hermes_caddy:/tmp/homecam-dedicated.Caddyfile')
run('docker','exec','hermes_caddy','caddy','validate','--config','/tmp/homecam-dedicated.Caddyfile','--adapter','caddyfile')
try:
    config.write_text(candidate)
    run('docker','exec','hermes_caddy','caddy','reload','--config','/etc/caddy/Caddyfile','--adapter','caddyfile')
except BaseException:
    config.write_text(original)
    run('docker','exec','hermes_caddy','caddy','reload','--config','/etc/caddy/Caddyfile','--adapter','caddyfile')
    raise
env=Path.home()/'home-cam/.env'
env.write_text(env.read_text().replace('HOME_CAM_ORIGIN=https://chat.precipi.com','HOME_CAM_ORIGIN=https://homecam.precipi.com'))
print('Dedicated origin configured; existing host routes preserved')
