# An event without internet

Some venues have no internet, or a Wi-Fi that gives up with 150 guests on it:
a barn, an estate, a chalet in the mountains. Guestroll doesn't need the
internet: it can run on a small machine you bring to the venue, on a Wi-Fi of
your own, and the photos join your main instance or your photo library once
you're back home.

What already works without internet:

- **Uploads wait on the phone.** A photo that can't go through is kept in the
  browser and sent again, on the next visit too, until the server has it.
- **The phone's camera app.** Tapping the shutter opens the camera app, which
  works on any address, `http://` included. Only the camera shown inside the
  page (*Camera on arrival*) needs HTTPS (see [two levels](#two-levels)).
- **The admin over plain HTTP** with `SECURE_COOKIES=false`.
- **Your photo library later.** The [photo library sync](photo-library.md)
  sends the photos to Immich or Nextcloud once the machine is online again.

## Hardware

- **A Raspberry Pi 4 or 5** (2 GB of RAM or more, a 64-bit OS) or any mini PC.
  The image is published for `linux/arm64` and `linux/amd64`: the same
  [Docker Compose](deployment.md#docker-compose) setup runs on both.
- **Fast storage.** A USB SSD (or an NVMe drive on a Pi 5) rather than an SD
  card; if it must be an SD card, an A2 one. Count about 3 MB per photo, and
  far more per video (a phone films about 2 MB a second in 1080p).
- **Power that doesn't go out.** A small UPS, or a power bank able to feed the
  machine (a Pi 5 asks for 5 V / 5 A over USB-C, a Pi 4 for 5 V / 3 A). A
  cable pulled by accident on the dance floor shouldn't end the album.
- **The clock.** A Pi 4 has no clock of its own, and a Pi 5 keeps time only
  with its RTC battery: without the internet, it may start with the time it
  had when it was last switched off. Guestroll uses the server's time for the
  closing time, the programme's moments, the stats and two-step verification.
  Check `date` after starting it at the venue, and set it if needed
  (`sudo date -s '2027-06-12 15:30'`).

## Network

- **A travel router** (GL.iNet, any OpenWrt router) makes a Wi-Fi of its own,
  with no internet behind it. A phone's hotspot can do it for a handful of
  guests, but most allow 10 to 30 devices and drain the battery: an Android
  phone shares its hotspot with mobile data off, an iPhone's usually needs a
  cellular connection to start.
- **A fixed address for the server**: in the router's DHCP settings, reserve an
  address for the machine (for example `192.168.8.10`). The QR codes point at
  it: it must not change when the machine restarts. Use the address, not a
  `.local` name, which many Android phones don't resolve.
- **Guests have to join the Wi-Fi before scanning.** Print its name and
  password next to the event's QR code, or a Wi-Fi QR code that joins it in
  one scan (`qrencode -o wifi.png 'WIFI:T:WPA;S:Wedding;P:the-password;;'`),
  or leave the network open.
- **Phones on a Wi-Fi with no internet.** A phone notices the Wi-Fi has no
  internet and says so ("Connected without internet", "No internet
  connection"). Where there's mobile signal, it may keep the Wi-Fi but send its
  traffic over mobile data, and the local address then doesn't load: Android
  does that, and so does an iPhone with *Wi-Fi Assist* when the Wi-Fi is weak.
  At a venue with no signal at all, this doesn't happen. What to tell guests,
  on the sign next to the QR code: *join the Wi-Fi; if the page doesn't open,
  turn off mobile data* (on Android, answering *Stay connected* / *Yes* when
  the phone asks about the Wi-Fi with no internet works too). Phones and
  versions differ: try with the phones you have, Android and iPhone.

## Address and QR codes

The QR codes carry [`PUBLIC_URL`](configuration.md), the address the phones
open. Set it to the address guests will reach **at the venue**, start
Guestroll with it, and only then download and print the QR codes:

```yaml
PUBLIC_URL: http://192.168.8.10 # or https://photos.example.com, see below
```

A QR code made at home with another address won't work there: one made with
`https://photos.example.com` sends phones to a name they can't look up without
the internet, one made while signed in on `http://localhost:3000` (with
`PUBLIC_URL` empty, the address you opened the admin at) sends each phone to
itself. Scan a printed code with a phone on the venue's Wi-Fi before the day.

Links in emails and gallery links carry the same address: they only work on
the venue's Wi-Fi. Share the album afterwards from wherever the photos end up
(see [after the event](#after-the-event)).

## Two levels

### Simple: plain HTTP

Guestroll alone on the machine, on port 80 so the address stays short:

```yaml
services:
  guestroll:
    image: ghcr.io/achedon12/guestroll:1
    restart: unless-stopped
    ports:
      - "80:3000"
    environment:
      PUBLIC_URL: http://192.168.8.10
      ADMIN_EMAIL: you@example.com
      ADMIN_PASSWORD: ${GUESTROLL_ADMIN_PASSWORD}
      SECURE_COOKIES: "false" # sign in to the admin over http://
      TZ: Europe/Paris
    volumes:
      - ./data:/data
```

Leave `TRUST_PROXY` off: there's no proxy in front. Guests take photos with
their camera app (the default) or pick them from their library, and send
videos the same way.

What plain HTTP loses, since browsers only give a page the camera and the
microphone on HTTPS:

- the camera inside the page: with *Camera on arrival* on, the page says why
  and opens the camera app instead;
- the [photo booth](admin-guide.md#qr--sharing), which needs the live camera;
- voice notes in the guestbook (written messages still work);
- the copy buttons of the admin: select the text and copy it by hand.

### Full: HTTPS with a certificate obtained in advance

For the camera in the page, the booth and voice notes, the phones need an
`https://` address with a valid certificate, which can't be obtained at the
venue. Get it at home, with a DNS challenge, which never needs the machine to
be reachable from the internet:

1. **A real domain** you control, with a record pointing to the machine's
   local address: `photos.example.com A 192.168.8.10`. Public DNS accepts a
   private address.
2. **The certificate**, from Caddy built with your DNS provider's module (or
   certbot with a DNS plugin), while the machine is at home with internet.
3. **At the venue, the router answers for that name**, since phones can't ask
   a public DNS: add a local DNS entry (`photos.example.com` →
   `192.168.8.10`; on OpenWrt, **Network → DHCP and DNS → Hostnames**, or
   `address=/photos.example.com/192.168.8.10` in dnsmasq).

With Caddy and Cloudflare's DNS, for example. A `Dockerfile` next to the
Compose file adds the module:

```dockerfile
FROM caddy:builder AS builder
RUN xcaddy build --with github.com/caddy-dns/cloudflare

FROM caddy
COPY --from=builder /usr/bin/caddy /usr/bin/caddy
```

A `Caddyfile`:

```caddy
photos.example.com {
	tls {
		dns cloudflare {env.CLOUDFLARE_API_TOKEN}
	}
	request_body {
		max_size 210MB
	}
	reverse_proxy guestroll:3000
}
```

And the Compose file:

```yaml
services:
  guestroll:
    image: ghcr.io/achedon12/guestroll:1
    restart: unless-stopped
    environment:
      PUBLIC_URL: https://photos.example.com
      ADMIN_EMAIL: you@example.com
      ADMIN_PASSWORD: ${GUESTROLL_ADMIN_PASSWORD}
      TRUST_PROXY: "true"
      TZ: Europe/Paris
    volumes:
      - ./data:/data

  caddy:
    build: .
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    environment:
      CLOUDFLARE_API_TOKEN: ${CLOUDFLARE_API_TOKEN} # Zone → DNS → Edit
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - ./caddy-data:/data # the certificate, kept for the day
```

Caddy keeps the certificate in `caddy-data` and serves it at the venue
without the internet; it only needs the internet to renew it.

**Note the certificate's end date.** Let's Encrypt certificates last 90 days
at most, and Caddy renews them in their last 30 days. Check the date at home,
with internet:

```bash
echo | openssl s_client -connect photos.example.com:443 -servername photos.example.com 2>/dev/null | openssl x509 -noout -enddate
```

If the event falls after it, or in the last month before it, start the
machine with internet in the week before the event so Caddy renews it.

Some phones set to a private DNS of their own (Android's *Private DNS* with a
provider's name) ignore the router and can't find the name without internet;
*Automatic*, the default, falls back to the router.

## Before the day

- **A test run at home with the internet cut**: unplug the router's internet
  cable (or take the travel router and the machine to a room of their own), set
  the date as at the venue, and with two or three phones, Android and iPhone:
  join the Wi-Fi, scan a printed QR code, send a photo, a video, a guestbook
  message, open the live wall, sign in to the admin.
- **Backups to a USB disk.** Mount it into the container and point
  [`BACKUP_DIR`](configuration.md#scheduled-backups) at it, then in
  **Admin → Settings → Data → Automatic backups**, back up every hour during
  the event (`0 * * * *`). Each backup has every photo: keep only the last
  few, and check the disk is large enough. **Back up now** at the
  end of the night.

  ```yaml
      environment:
        BACKUP_DIR: /backups
      volumes:
        - ./data:/data
        - /media/usb/guestroll:/backups
  ```

- **The admin password on paper**, in your bag. Password reset by email
  doesn't work without the internet, and two-step verification needs the
  server's clock right (see [the clock](#hardware)).
- **Emails can wait, a while.** Emails the instance sends at the venue (alerts,
  the end-of-event emails) are retried for about seven hours, then dropped. Put
  the closing time after you're back online, or leave the email settings empty
  for this instance.

## After the event

Bring the photos to your main instance or your cloud, from home with the
machine online:

- **Into your photo library**: turn on the
  [photo library sync](photo-library.md) for the event (Immich or Nextcloud /
  WebDAV) and click **Send now**. It sends the published photos and videos,
  and retries those that failed while the machine was offline.
- **Into another Guestroll**: download the event's ZIP (**Photos → Download →
  Download ZIP**, or **All the photos** under *QR & sharing*, with *Originals,
  no frame* if you'd rather frame them again), then on the other instance
  create the event and use **Import photos** on its *Photos* tab. The import
  takes photos only, credited to one name: guest names, moments and places,
  captions, hearts, the guestbook and videos stay on the venue's machine.
- **The whole instance**, if the venue's machine was the only one: keep using
  it at home with a public address (change `PUBLIC_URL`, put it behind
  [HTTPS](deployment.md#https-and-reverse-proxies)), or
  [back it up](deployment.md#backups) and restore the backup on a new, empty
  instance. A restore replaces everything on the instance it's restored to:
  never on your main one.

Then share the album (gallery links, the souvenir album) from where the photos
are now: links made at the venue carry its local address.
