# 홈캠 프로젝트

The web viewer shows last frame receipt time, marks video stale after 6 seconds, and reconnects after a 20-second frame gap. Explicitly ending viewing prevents automatic restart on network recovery. Camera status refreshes while viewing. deploy/update-web.py updates static assets without restarting the service or clearing login sessions.

Galaxy Tab and Galaxy Z Fold5 can both remain on remote standby. Select the camera after signing in on the web. Each device has a separate camera token; streams and capture state are isolated, with one viewer per camera. Set HOME_CAM_ADDITIONAL_CAMERAS to a private JSON array of objects containing id, name and token. Never commit real tokens. Run node tests/verify-camera-switch.mjs for the local synthetic-frame camera-switching integration test.

Production viewing uses Google account login with a server-side account allowlist. The owner confirmed Google login and camera viewing. Password login is disabled and the retired viewer password was removed from the runtime configuration. See [the setup guide](docs/google-login.md).

## Current behavior: v0.2 remote standby

Enable **원격 대기 켜기** once while the tablet app is visible. A camera foreground service keeps the control connection and status notification. The camera stays closed while idle. Authenticated web viewing automatically opens the rear camera through server relay; logout or viewer disconnect closes it.

The viewer may use a different Wi-Fi or mobile network. The same-exit-IP restriction has been removed. After reboot, force-stop, or explicit standby stop, arm standby locally again. Tokens remain in service memory. Continuous power is recommended for long standby use.

See [the current guide](docs/remote-standby.md). Build with .\\gradlew.bat assembleDebug lintDebug. Run npm test, node tests/verify-relay.mjs, or (with an authorized armed tablet and HOME_CAM_ADB_SERIAL set) node tests/verify-standby.mjs.

Earlier MVP notes below include superseded setup steps and same-network restrictions.

Independent Android camera + authenticated browser viewer. APK is installed directly; no store required.

- [Initial MVP specification](docs/spec.md)
- [Validation record](docs/validation.md)
- [Published docs](https://shchun.github.io/home-cam/)

## Development

Requirements: JDK 17+, Android SDK 36, Node.js 22+.

```powershell
# Set Android SDK in local.properties or ANDROID_HOME
.\gradlew.bat assembleDebug
npm ci
npm test
```

Server configuration (never commit real secrets):

```text
HOME_CAM_CAMERA_TOKEN=<random 32-byte hex>
HOME_CAM_VIEWER_PASSWORD=<strong password, minimum 12 characters>
HOME_CAM_ORIGIN=https://your-host
PORT=8660
```

Run with these environment variables: npm start. The service binds to 127.0.0.1; use an HTTPS reverse proxy for /home-cam and /home-cam/*, including WebSocket upgrades. Use HOME_CAM_DEV=1 only for loopback HTTP testing.

Enter the HTTPS server URL and camera token in the APK, start capture, and sign in on the viewer at /home-cam/. Keep the camera app in the foreground and both devices on the same Wi-Fi. The APK requests 640x480 at 15fps, shows a local preview, and sends a video-only WebRTC track. One camera and one viewer are supported.

## Deployment

See deploy/README.md. Keep Home Cam separate from existing services; do not replace their containers, volumes, or web roots.

GitHub Pages source: main branch, /docs. Pages contains documentation only, with no camera frames, passwords, private addresses or APK credentials.

## Live verification

With the APK already capturing and local .env configured, run node tests/verify-live.mjs. This uses locally installed Chrome, verifies actual decoded frames, full-screen, reconnect and logout, and writes private screenshots/results under ignored artifacts/.

Optionally set HOME_CAM_ADB_SERIAL to the authorized camera device serial to also verify stop/restart and background/return behavior. Do not run this option while another task is using that device.

- [서비스 주소와 배포 구조](docs/deployment.md)

## Compatibility mode

If direct WebRTC fails on the viewing device, sign in and select **호환 모드로 보기**. The APK then sends bounded JPEG frames (up to 5fps) over authenticated WSS through the user's VM. The browser renders them on a canvas; local camera preview continues.

Relay mode requires camera and viewer to have the same proxy-verified network exit address. Production requires HOME_CAM_TRUST_PROXY=1 and Caddy connecting over loopback. Do not expose the Node service directly or trust arbitrary forwarding headers.

VM relay uses server bandwidth and terminates TLS on the VM, where frame contents are accessible. Frames are kept in memory and no recording files are created. Encoding and forwarding stop when the viewer logs out or disconnects.

Run node tests/verify-relay.mjs for a real-camera relay smoke test.

## MVP closeout

The first working browser stream was confirmed by the user. See [today's closeout](docs/mvp-closeout.md) for the exact completed scope and remaining limitations.

The owner's actual goal is watching their rabbit at home while away. Remote viewing, making server relay the default, and renaming the current compatibility mode are next steps; the current same-exit-IP restriction is still in place.
