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
