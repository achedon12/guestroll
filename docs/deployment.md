# Deployment

## Requirements

- Docker 20.10+ (or Node.js 22.12+ to run without Docker)
- About 256 MB of RAM. Image processing peaks at ~150 MB per upload in flight.
- Disk space for the photos: about 3 MB per photo (original plus two previews)
- A domain name with HTTPS (required by phone cameras)

At a venue with no internet, Guestroll can run on a Raspberry Pi or a mini PC
on a Wi-Fi of your own: see [An event without internet](offline-event.md).

Images are published for `linux/amd64` and `linux/arm64` on
[GHCR](https://github.com/achedon12/guestroll/pkgs/container/guestroll) (`ghcr.io/achedon12/guestroll`)
and [Docker Hub](https://hub.docker.com/r/achedon12/guestroll) (`achedon12/guestroll`), with the same tags.

| Tag | Meaning |
|---|---|
| `latest` | Newest release |
| `1`, `1.2` | Newest release in that major / minor line |
| `1.2.3` | An exact release. Pin this in production. |

## Docker Compose

```yaml
services:
  guestroll:
    image: ghcr.io/achedon12/guestroll:1 # every 1.x release; :1.0.0 pins one, :latest follows majors too
    restart: unless-stopped
    ports:
      - "127.0.0.1:3000:3000" # only reachable through the reverse proxy
    environment:
      PUBLIC_URL: https://photos.example.com
      ADMIN_EMAIL: you@example.com # what you sign in with
      ADMIN_PASSWORD: ${GUESTROLL_ADMIN_PASSWORD}
      TRUST_PROXY: "true"
    volumes:
      - ./data:/data
```

With a bind mount (`./data`), set `PUID` and `PGID` to the owner of that folder
(`id -u`, `id -g`): the container hands the folder to that user on start, then
drops root and runs the server as them. Run with `--user` to skip that step
entirely and manage permissions yourself.

The repository's [`docker-compose.yml`](../docker-compose.yml) reads everything
from `.env`, including the published port (`HOST_PORT`), the interface it binds
to (`HOST_BIND`), the data path and the image tag:

```bash
cp .env.example .env   # then edit it
docker compose up -d
```

## CasaOS and ZimaOS

[`docker/casaos/docker-compose.yml`](https://github.com/achedon12/guestroll/blob/develop/docker/casaos/docker-compose.yml)
is ready to import:

1. In CasaOS, open the **App Store**, then **Custom Install** and the
   **Import** icon at the top right.
2. Paste the file and fill in `ADMIN_EMAIL`. Leave `ADMIN_PASSWORD` empty to
   have one generated: it is printed in the app's logs (the app's menu →
   **Logs**).
3. Install. The dashboard tile opens the admin on `http://<nas>:3080/admin`.

The photos live in `/DATA/AppData/guestroll/data`, and the container runs as
CasaOS's own user (`PUID` and `PGID`), so they stay readable from the Files
app.

## TrueNAS SCALE

TrueNAS SCALE 24.10 (Electric Eel) and later install apps from a Compose file.

1. **A dataset for the data.** In **Datasets**, add one under your pool, for
   example `tank/apps/guestroll`, with the **Apps** preset. Its path is
   `/mnt/tank/apps/guestroll`.
2. **The app.** In **Apps → Discover Apps**, open the ⋮ menu and choose
   **Install via YAML**. Name it `guestroll`, paste
   [`docker/truenas/guestroll.yaml`](https://github.com/achedon12/guestroll/blob/develop/docker/truenas/guestroll.yaml),
   change the volume path to your dataset, set `TZ` and `ADMIN_EMAIL`, and
   save.
3. **Sign in** on `http://<truenas>:30080/admin`. Without `ADMIN_PASSWORD`, the
   generated password is in the app's logs (**Apps → guestroll → Workloads →
   Logs**).

The container runs as TrueNAS's `apps` user (568): on first start it takes
ownership of the dataset, then drops root. Photos and the database stay in the
dataset, so they survive restarts, image updates and a reinstall of the app.
To update, use **Pull Image** on the app (or **Update** when TrueNAS offers
one): the `:1` tag follows every 1.x release.

## Unraid

[`docker/unraid/guestroll.xml`](https://github.com/achedon12/guestroll/blob/develop/docker/unraid/guestroll.xml)
is a Docker template for Unraid 6.12 and later.

1. **Add the template.** In **Docker**, click **Add Container**, paste
   `https://raw.githubusercontent.com/achedon12/guestroll/main/docker/unraid/guestroll.xml`
   in the **Template** field and press Enter. Or copy the file to
   `/boot/config/plugins/dockerMan/templates-user/my-guestroll.xml` on the
   flash drive: it then appears in the **Template** list under the user
   templates.
2. **Fill it in.** `PUBLIC_URL` is required: the HTTPS address guests will
   open (for a first try, `http://<unraid-ip>:3000` works). Set `ADMIN_EMAIL`;
   leave `ADMIN_PASSWORD` empty to have one generated and printed in the
   container's logs (the container's icon → **Logs**). `TZ`, `PUID` and `PGID`
   are under **Show more settings**.
3. **Apply**, then open the **WebUI** from the container's menu: it goes to
   `http://<unraid-ip>:3000/admin`.

The data lives in `/mnt/user/appdata/guestroll`. The container runs as
Unraid's `nobody:users` (`PUID=99`, `PGID=100`), like other apps in
`appdata`: on first start it takes ownership of the folder, then drops root.
To update, use **Check for Updates** on the Docker tab: the `:1` tag follows
every 1.x release.

## On a NAS: HTTP first, HTTPS for the camera

The CasaOS, TrueNAS and Unraid files start with `SECURE_COOKIES=false`, so you can sign in to the admin
over plain `http://<nas>:port`, which a browser would otherwise refuse.
Guests can already upload from their gallery that way, but phone cameras only
open on HTTPS pages, and a NAS's own certificate isn't used by apps. Put
Guestroll behind a reverse proxy app (Nginx Proxy Manager, Caddy, Traefik) or a
tunnel ([Cloudflare Tunnel](#cloudflare-tunnel), Tailscale Funnel) with a certificate, then set:

```yaml
PUBLIC_URL: https://photos.example.com # the address in the QR codes
TRUST_PROXY: "true"
SECURE_COOKIES: "true"
```

## HTTPS and reverse proxies

Always set `TRUST_PROXY=true` behind a proxy, and **only** then: it makes
Guestroll read the client IP from `X-Forwarded-For`, which anyone could forge
without a proxy in front.

Raise the proxy's body size limit above `MAX_UPLOAD_MB` (25 MB by default), and
above `MAX_VIDEO_MB` (200 MB) if your events accept videos.

Guestroll keeps idle connections from the proxy open for 130 seconds
(`KEEP_ALIVE_TIMEOUT`, in milliseconds), longer than nginx (60 s), Traefik
(90 s) and Caddy (2 min) keep them on their side. Node.js alone closes them
after 5 seconds: a proxy that reuses one just as it closes answers `502`, and
under a burst of uploads a guest can lose a photo. If your proxy keeps idle
connections longer than 130 seconds, raise `KEEP_ALIVE_TIMEOUT` above it.

A video upload may take up to 30 minutes on a slow connection (a 200 MB video
over a 4 Mbit/s uplink takes about 7), and Guestroll waits that long for it.
Your proxy must too: Traefik v3 stops reading a request after 60 seconds by
default (`respondingTimeouts.readTimeout` on the entry point, set it to `31m`
or `0s`). nginx (which receives the whole body before passing it on, with
`client_body_timeout` only between two reads) and Caddy have no such overall
limit by default.

### Caddy

```caddy
photos.example.com {
	request_body {
		max_size 30MB
	}
	reverse_proxy guestroll:3000
}
```

### Traefik (labels)

```yaml
    labels:
      - traefik.enable=true
      - traefik.http.routers.guestroll.rule=Host(`photos.example.com`)
      - traefik.http.routers.guestroll.entrypoints=websecure
      - traefik.http.routers.guestroll.tls.certresolver=letsencrypt
      - traefik.http.services.guestroll.loadbalancer.server.port=3000
```

### nginx

```nginx
server {
    listen 443 ssl http2;
    server_name photos.example.com;
    # ssl_certificate / ssl_certificate_key …

    client_max_body_size 30m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        # Stream ZIP downloads instead of buffering them on disk.
        proxy_buffering off;
    }
}
```

An upload waiting for a processing slot gets no answer until its photo is
processed, and nginx gives up after `proxy_read_timeout` (60 s by default) with
a `504`: the phone then sends the photo again. The defaults stay far below it;
if you raise `IMAGE_QUEUE_WAITING`, keep the wait estimated in the
[configuration](configuration.md) well under it, or raise
`proxy_read_timeout` too. Traefik and Caddy set no such timeout by default.

### Apache

Apache httpd 2.4 with `mod_proxy_http`, `mod_headers` and `mod_ssl`
(`a2enmod proxy proxy_http headers ssl` on Debian and Ubuntu):

```apache
<VirtualHost *:443>
    ServerName photos.example.com
    SSLEngine on
    # SSLCertificateFile / SSLCertificateKeyFile …

    # In bytes, above MAX_UPLOAD_MB and MAX_VIDEO_MB: 210 MB here.
    LimitRequestBody 220200960

    ProxyPreserveHost On
    # Apache adds X-Forwarded-For and X-Forwarded-Host itself, not the scheme.
    RequestHeader set X-Forwarded-Proto "https"
    # ttl: drop idle connections to Guestroll before its 130 s keep-alive does.
    ProxyPass        / http://127.0.0.1:3000/ ttl=120
    ProxyPassReverse / http://127.0.0.1:3000/
</VirtualHost>
```

- **`X-Forwarded-Proto`**: Apache doesn't send it on its own, unlike nginx's
  config above. Guestroll reads the scheme from it when `PUBLIC_URL` isn't
  set; with `ProxyPreserveHost On`, it also sees the real host name.
- **`LimitRequestBody`**: 1 GB by default since Apache 2.4.54, unlimited
  before. Set it above `MAX_UPLOAD_MB` (25 MB) and `MAX_VIDEO_MB` (200 MB), or
  to `0` (no limit) inside a `<Location /api/admin/backup/restore>` to restore
  a backup larger than that through Apache.
- **Timeouts**: `ProxyTimeout` defaults to `Timeout`, 60 seconds: how long
  Apache waits for Guestroll's answer once the photo is sent, the same role as
  nginx's `proxy_read_timeout`. Past it the phone gets an error and sends the
  photo again. The defaults stay far below it; if you raise
  `IMAGE_QUEUE_WAITING`, raise `ProxyTimeout` with it. It counts the wait
  between two reads, not the whole upload, so a long video goes through.
  `mod_reqtimeout`'s default (20 seconds, then at least 500 bytes a second)
  suits phones on a weak connection: don't tighten it.
- **ZIP downloads** stream through `mod_proxy_http` as they come. Don't add
  `application/zip` to `mod_deflate`: it would compress an archive of JPEGs
  for nothing.

### Cloudflare Tunnel

For a server at home with no port open: `cloudflared` runs next to Guestroll,
opens an outgoing connection to Cloudflare, and Cloudflare serves
`https://photos.example.com` with its own certificate.

1. In the Cloudflare dashboard (**Zero Trust → Networks → Tunnels**), create a
   tunnel of type *Cloudflared* and copy its token.
2. Add a public hostname to it: `photos.example.com`, service type `HTTP`,
   URL `guestroll:3000` (the Compose service name below).
3. Start both:

```yaml
services:
  guestroll:
    image: ghcr.io/achedon12/guestroll:1
    restart: unless-stopped
    # no ports: only cloudflared reaches it, on the Compose network
    environment:
      PUBLIC_URL: https://photos.example.com
      ADMIN_EMAIL: you@example.com
      ADMIN_PASSWORD: ${GUESTROLL_ADMIN_PASSWORD}
      TRUST_PROXY: "true"
      MAX_VIDEO_MB: "95" # Cloudflare's free plan refuses requests over 100 MB
    volumes:
      - ./data:/data

  cloudflared:
    image: cloudflare/cloudflared:latest
    restart: unless-stopped
    command: tunnel --no-autoupdate run
    environment:
      TUNNEL_TOKEN: ${CLOUDFLARE_TUNNEL_TOKEN}
    depends_on:
      - guestroll
```

- **`TRUST_PROXY=true`**: Cloudflare passes the guest's address in
  `X-Forwarded-For` (last in the list, the entry Guestroll reads), keeps the
  host name and sends `X-Forwarded-Proto: https`.
- **Upload size**: Cloudflare refuses any request over 100 MB on the Free and
  Pro plans (200 MB on Business), with a `413`, whatever Guestroll accepts.
  Photos are far below it, but `MAX_VIDEO_MB` is 200 by default: set it to
  `95` (a video is sent with its poster frame, a few hundred KB) so a guest is
  told the video is too long instead of seeing it fail. Restores go through the
  same limit: restore a larger backup from the server's local address
  (`http://<server>:3000` with a published port, and `SECURE_COOKIES=false`
  for that time) rather than through the tunnel.
- **Timeouts**: Cloudflare waits 100 seconds for an answer (then `524`), more
  than the defaults need; keep the wait for `IMAGE_QUEUE_WAITING` under it.
- **Caching**: photos are served `private`, which Cloudflare doesn't cache.
  Don't add a *Cache Everything* rule, and leave Rocket Loader off: it rewrites
  the page's scripts, which Guestroll's Content-Security-Policy then blocks.
- **ZIP downloads** stream through the tunnel like any other answer.

## Without Docker

```bash
git clone https://github.com/achedon12/guestroll && cd guestroll
npm ci
npm run build
cp -r .next/static .next/standalone/.next/ && cp -r drizzle .next/standalone/
cd .next/standalone
DATA_DIR=/var/lib/guestroll ADMIN_PASSWORD=… PUBLIC_URL=… KEEP_ALIVE_TIMEOUT=130000 node server.js
```

`npm start` does the copies above and sets `KEEP_ALIVE_TIMEOUT` itself; started
with `node server.js`, set it yourself as above.

Run it under systemd or another supervisor, as an unprivileged user that owns `DATA_DIR`.

## A public demo

`DEMO_MODE=true` turns an instance into a demo anyone can try:
`docker compose -f docker-compose.demo.yml up -d`.

- On first start it seeds three events (a wedding with challenges, a
  guestbook, favorites, frames and a mosaic wall; a birthday with moderation;
  a conference) with generated photos, messages and a gallery link.
- A shared owner account, `demo@example.com` / `guestroll-demo`, is shown on the login
  page and in a banner on every page, with the gallery link's password.
- Everything is reset on `DEMO_RESET_CRON` (every night at 4:00 UTC): visitors'
  events, photos and accounts are gone, the seed runs again.
- Nothing leaves the instance: emails and webhooks stay queued, the update
  check and the anonymous statistics are off, and email, webhook, backup,
  update, password, two-step and account settings answer `403` (the demo
  account's email can't change either). `ADMIN_PASSWORD` remains the
  operator's own `admin` account.
- Web analytics are off, unless you set `ANALYTICS_PROVIDER`, `ANALYTICS_URL`
  and `ANALYTICS_SITE_ID` to count the demo's visits with your own tracker
  (see [Configuration](configuration.md#analytics)).
- The banner shows when the next reset happens, in the visitor's own time.

## Backups

The simplest way: **Admin → Settings → Data → Download a
backup** (owners). One ZIP with the database (an online snapshot, consistent
while guests keep uploading), every photo, logo and voice note whatever the
storage driver, and the generated session secret. **Restore** on the same page
replaces the whole instance with a backup made by the same version or an
older one (a newer one is refused: update first); it is also how photos move from
disk to an S3 bucket (back up, set `STORAGE_DRIVER=s3`, restart, restore).
Restores are sent as one upload: raise your reverse proxy's body limit
(`client_max_body_size` in nginx) above the backup's size.

To script it, the same ZIP comes from `GET /api/admin/backup?download=1` with
an owner's session. Or copy the data folder yourself; everything lives in
`/data`:

```
/data
├── guestroll.db          # events, photo metadata, stats, accounts, settings
├── guestroll.db-wal      # SQLite write-ahead log, part of the database
├── .session-secret       # only if SESSION_SECRET isn't set
└── uploads/<event-id>/   # photos, logo, messages/ (empty with STORAGE_DRIVER=s3)
```

For a consistent copy while the app runs, back up the database with SQLite's
online backup, then the files:

```bash
docker exec guestroll node -e "require('better-sqlite3')('/data/guestroll.db').backup('/data/backup.db').then(()=>console.log('ok'))"
tar czf guestroll-$(date +%F).tgz -C /var/lib/docker/volumes/guestroll-data/_data backup.db uploads
```

Copying the folder while the container is stopped works just as well.

## Upgrades

Guestroll checks GitHub for new releases every 12 hours. When one is out, the
owners get an email (and the webhooks subscribed to *A new version is
available*), and **Admin → Settings → System** shows its release notes.

From 0.9.0 on, the instance also sends [anonymous
statistics](security.md#anonymous-statistics) once a day (a random identifier,
the version and the processor type; from 0.10.0, a few coarse usage
indications too), on by default and after upgrading too:
the log says so at startup with a `[stats]` line. Set `ANONYMOUS_STATS=false`
before upgrading to send nothing at all, or turn them off afterwards in
**Admin → Settings → System**.

### From the admin, in one click

Like Matomo's: **Update to X.Y.Z** makes a full backup, then replaces the
running container with the same one on the new image (volumes, ports,
networks, variables, restart policy kept), waits for its health check, and
puts the previous container back if the new one doesn't come up healthy.
Database migrations run on their own at start; the update history lists the
ones each update applied.

It needs the small **updater** container next to Guestroll, because a
container can't replace itself:

```bash
# .env
UPDATER_URL=http://updater:9900
UPDATER_TOKEN=$(openssl rand -hex 32)   # paste the value

docker compose --profile updater up -d
```

The updater holds the Docker socket, which gives root on the host. It publishes
no port, answers only with the token, only ever replaces the Guestroll
container, and only pulls new versions of that container's own image. Leave it
off if you'd rather not run anything with the socket: updates then stay a
command.

### From the server

```bash
docker compose pull && docker compose up -d
```

Either way, read the release notes' **Upgrading** list first. Every release is
tested by starting it on the data of the previous one (see
[Development](development.md#upgrades)).

## Health check

`GET /api/health` returns `200 {"status":"ok"}` when the database is readable,
`503` otherwise. The image declares it as its Docker `HEALTHCHECK`.
