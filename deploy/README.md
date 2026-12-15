> v0.2: Server relay is the default and authenticated viewers may use a different network. Matching exit addresses are no longer required. Historical v0.1 restrictions below are superseded. See ../docs/remote-standby.md.

# VM deployment

Run a separate home-cam container with host networking, .env (mode 600), and server loopback port 8660. No additional public ports or router forwarding are required.

Build from this project root:

```sh
docker build -f deploy/Dockerfile -t home-cam:0.1 .
docker run -d --name home-cam --network host --env-file .env --restart unless-stopped home-cam:0.1
```

Caddy integration uses a dedicated path matcher:

```caddy
@home_cam path /home-cam /home-cam/*
handle @home_cam {
    reverse_proxy 127.0.0.1:8660
}
```

If the existing host has a global basic_auth middleware, exclude only these paths from that middleware, because Home Cam has its own viewer login and camera Bearer token. Keep existing site authentication in place for all other paths.

Before changing a shared reverse proxy: back up its configuration, validate the candidate with the same runtime environment, reload without restart, and verify both the original site and Home Cam. Roll back the backup if either check fails.

Never log Docker environment data or upload .env to GitHub.

## Dedicated origin (current deployment)

Use a separate hostname from any existing PWA. A root-scoped service worker can intercept navigation to a new path under the same origin, even when the reverse proxy returns the right application.

Current viewer: https://homecam.precipi.com/home-cam/

```caddy
homecam.precipi.com {
    @root path /
    redir @root /home-cam/ 302
    reverse_proxy 127.0.0.1:8660
}
```

Set HOME_CAM_ORIGIN=https://homecam.precipi.com. Route53 maps this hostname to the existing VM; Caddy serves both sites on 443. No new public service port is required.

deploy/isolate-origin.py documents the guarded migration for the current VM. Keep the original chat host configuration and authentication intact.

## Relay configuration

HOME_CAM_TRUST_PROXY=1 enables forwarding-header trust only for a loopback connection from Caddy. Caddy's default reverse_proxy behavior discards untrusted incoming X-Forwarded-For values and supplies the actual client address. Do not add untrusted proxy ranges to Caddy or publish the Node port directly.

Relay selection requires matching camera/viewer client addresses. Missing, malformed or multiple forwarded addresses are rejected. TLS is terminated on the user's VM; relay media uses the VM's data transfer quota.
