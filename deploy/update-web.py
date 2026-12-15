"""Replace Home Cam web assets without restarting camera or viewer connections."""
from pathlib import Path
import subprocess

root = Path.home() / 'home-cam'
files = ('app.js', 'index.html')
for name in files:
    path = root / 'web' / name
    if not path.is_file():
        raise SystemExit('Missing web asset: ' + name)
    subprocess.run(['docker', 'cp', str(path), 'home-cam:/app/web/' + name + '.next'], check=True)

source = "const fs=require('node:fs');" + ''.join(
    "fs.renameSync('/app/web/" + name + ".next','/app/web/" + name + "');" for name in files
)
subprocess.run(['docker', 'exec', '--user', 'root', 'home-cam', 'node', '-e', source], check=True)
print('Web assets updated; running service and login sessions retained')
