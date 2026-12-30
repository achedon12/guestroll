# Security

Guestroll holds other people's photos, often of children, at private events.
This page lists what it protects, against whom, and how. If you find a gap,
please report it privately (see [SECURITY.md](../SECURITY.md)).

## What is protected

| Asset | Who may access it |
|---|---|
| A guest's photos | That guest (from the browser that took them) and the admins |
| Everyone else's photos | Admins only, unless the hosts share the album (below) |
| Event settings, stats, QR codes | Admins only |
| The event page itself | Anyone with the QR code, plus the access code if one is set |

By default there is no shared gallery: each guest sees their own photos and
nothing else. The hosts can **share the album** with the guests of an event,
from the start or once it has ended. Guests who joined the event then also see
the others' **approved** photos, in screen size: never the pending or hidden
ones, never the originals, and no download button for them. The guest page
says which mode is on. It is off by default, per event, and leaves gallery
links unchanged.

With the album shared, guests can also put a **heart** on its photos (the hosts
can turn that off). A heart is tied to the guest cookie, one per guest and
photo, and only on approved photos of that event; guests see how many hearts a
photo has and whether they gave one, never who did. Gallery-link visitors and
admins' sessions can't give any: links stay read-only, and the hosts have their
favorites. Hearts are deleted with their photo and with the event.

Guests can write a **caption** on their own photos (the hosts can turn that
off). It's plain text, never HTML: the pages print it as text, so markup and
links stay inert. The server normalizes it before storing: line breaks turned
into spaces; control characters, bidirectional overrides and isolates, and
characters that draw nothing (zero-width spaces, word joiners, Hangul fillers,
tag characters outside flags) removed; accents capped at three per letter
against "Zalgo" text; spaces collapsed; Unicode NFC last. A caption with
nothing visible left is no caption, and one past 140 code points is refused,
in the upload and in later edits alike. A video's caption travels in a
percent-encoded header; anything else there is refused rather than guessed.
Others see a caption once it is approved, like the photo, and an approval only
covers the words the hosts were shown: a caption the guest changes in the
meantime keeps waiting. Once uploads are closed or the event has ended, every
change a guest makes waits for the hosts, whatever the moderation. A caption
the hosts hid, removed or wrote is theirs: its guest can't change it. A device
that was ever the event's photo booth never writes captions (a shared kiosk:
the next person isn't the one in the photo), even once the booth is turned
off. In `captions.csv` (the ZIP), a cell that starts like a spreadsheet
formula (`=`, `+`, `-`, `@`) is kept as text.

## How photos stay private

- **No public files.** Photos are stored outside the web root
  (`DATA_DIR/uploads`) and only leave the server through `/api/media/<id>`,
  which checks access on **every** request. A copied URL is useless in another
  browser: answers are identical (`404`) for "doesn't exist" and "not yours".
- **Joining is a cookie, not a link.** Opening an event page writes the event
  into an encrypted guest cookie. Media requests require it, so a photo URL
  pasted into a chat doesn't open anywhere else.
- **Unguessable identifiers.** Photo ids are random UUIDs, event slugs carry
  ~40 bits of randomness. Slugs aren't the security boundary (the cookie is),
  but they keep events from being enumerated.
- **Private caching.** Media responses are `Cache-Control: private`, originals
  `no-store`, so no shared proxy or CDN keeps a copy.
- **Rotating links.** "Generate a new link" changes the slug: the old QR code
  stops working immediately, e.g. after it leaked on social media.
- **Custom guest page pictures** (a background, an invitation) are decoration,
  not guests' photos: they leave through `/api/e/<slug>/page-image/…` to
  anyone holding the event's link, like its name and logo (the access code
  screen shows them), and through `/api/g/<token>/page-image/…` only once that
  gallery link is unlocked. While the hosts' custom page is off, only the
  event's hosts get them. Re-encoded on upload (no metadata), `private`
  caching, never a file under `public/`.
- **Optional access code** per event, hashed with bcrypt.
- **Live games show names and counts, not photos**, with one exception the
  hosts make on purpose: the photos they put to a "photo of the night" vote
  (published ones, never videos) are shown to every guest of the event, as
  thumbnails, while the vote is open, then only the winner. Never the
  originals, and nothing once the game is off or reset. The vote never records
  who voted for what: a keyed hash (HMAC with the session secret) of the vote
  and the guest session stops a second ballot, and the choice only adds one to
  the photo's count, in another table. Guests without a name never appear on
  the leaderboard. Everything counts published photos only.
- **Guests can take their photos back**, at any time, even after the event:
  deleting one removes its files, from the album, the gallery links and the
  wall. Only the browser that sent it can (same guest cookie).

## Single sign-on

- Authorization code flow with PKCE (S256), a `state` and a `nonce` kept in an
  encrypted cookie for ten minutes and used once. The ID token's signature is
  checked against the provider's published keys, with its issuer, audience,
  expiry and nonce.
- An identity is linked to one account, by its holder, signed in, from their
  account page, after typing their password again (and their code with
  two-step verification): whoever controls an identity at the provider can't
  claim an account by setting its email there, and a stolen session can't
  link one to keep a way in. A new password, or an owner resetting the
  account's password or two-step verification, unlinks it. Matching by email is opt-in
  (`OIDC_LINK_BY_EMAIL`): only when the provider says the address is
  verified **and** it is a confirmed sign-in address here (never one still
  pending), never for owners, and never moves an account already linked to
  another identity. An account created by single sign-on gets the provider's
  address only when it is verified and no other account signs in with it.
- Accounts created by single sign-on get a random password nobody knows, and
  are marked as having none: to change their sign-in address, they sign in
  through the provider again (within 10 minutes) instead of typing one.
  Guestroll's own two-step verification still applies after the provider.

## Cloud export

- The WebDAV password is encrypted at rest, never sent back to the browser,
  and kept for the same server and account only: changing either asks for it
  again. An app password from the cloud is recommended over the account's own.
- Requests go to public addresses only, checked on the address actually
  connected to, unless `CLOUD_ALLOW_PRIVATE=true` (for a Nextcloud at home).
- **Google Drive**: connected with the OAuth 2.0 code flow, PKCE and a
  `state` held in a 10-minute encrypted cookie, bound to the owner who
  started it: a forged or replayed callback is refused. The only scope asked
  is `drive.file`: Guestroll sees the files and folders it created, nothing
  else of the Drive. The refresh token is encrypted at rest and never sent to
  the browser; **Disconnect** revokes it at Google and deletes it. Requests
  go to Google's fixed endpoints only, never follow redirects, and an upload
  address Google hands back is used only if it is https on `googleapis.com`.
- Only owners set it up; an event's admins send its album.

## Photo library sync

Copies of an event's photos to the hosts' Immich or Nextcloud (see
[Photo library sync](photo-library.md)).

- **Owners only**, for the destinations and for each event's sync: an
  organizer neither sees nor changes them, and a public demo refuses both.
- **Secrets**: the Immich API key and the WebDAV password are encrypted at
  rest like the SMTP password, never sent back to the browser (which only
  learns that one is saved), never written to the logs, and kept for the same
  server (and account) only: pointing a destination at another address asks
  for the secret again, so an owner can't send the saved one to a server of
  theirs. Error messages shown in the admin come from the status code or the
  server's own short message, never from the request. An Immich key limited to
  `asset.upload`, `album.create`, `album.read`, `albumAsset.create` and
  `user.read`, and a Nextcloud app password, are recommended over full access.
- **Backups** hold them as they hold the other secrets: encrypted in the
  database, with the generated session secret that decrypts them (see
  [Backups](#backups)).
- **Private networks allowed, on purpose.** These servers usually run at home
  or next to Guestroll (an Immich in the same Docker network is a `172.x`
  address), so unlike webhooks and the cloud export, the sync reaches private
  addresses (`10/8`, `172.16/12`, `192.168/16`, `100.64/10`, `fc00::/7`) by
  default. `LIBRARY_ALLOW_LAN=false` turns that off.
- **The server itself is refused by default**: the loopback (`127/8`, `::1`),
  where Guestroll's own services and the updater listen, unless the operator
  sets `LIBRARY_ALLOW_LOOPBACK=true` (an Immich on the same host with
  `network_mode: host`). **Always refused**, whatever the settings:
  link-local addresses (`169.254/16`, `fe80::/10`, where cloud providers
  answer their metadata service), `0.0.0.0/8`, `::`, multicast and reserved
  ranges, and the metadata addresses `100.100.100.200` and `fd00:ec2::254`.
  Every spelling counts, IPv4 inside IPv6 included.
- The check runs on the address actually connected to: the connection's own
  DNS lookup refuses a name if any of its addresses is refused, so a name
  can't answer differently between a check and the connection (DNS
  rebinding). Redirects are never followed, so a server can't send the
  request on to a refused address; a redirect is an error saying so. The
  trade-off: an owner can have the server send HTTP requests to machines of its
  private network. Owners already run the instance (backups, updates), and the
  requests only go to the address they typed, with the photos and credentials
  they configured.
- **The connection test repeats nothing it was answered.** Until an address
  has answered Immich's version request like Immich, the test reports only the
  HTTP status ("This address answered HTTP 500: it isn't an Immich server"),
  and its later messages are Guestroll's own. A test aimed at an internal page
  can't be used to read it. The WebDAV test reports status codes only.
- Only `http` and `https`, no credentials inside the address. Every request has a deadline
  counted from its start: 15 seconds for an API call, 2 minutes for an upload
  (longer for a large video, at 250 kB/s at least).
- **What leaves**: the originals of published photos (never pending or hidden
  ones), their file name (time, the guest's name as a slug, a piece of the id)
  and the album or folder name. Nothing is ever deleted on the other side.

## Invitations

- An invitation link carries a 32-character random token; only its SHA-256 is
  stored, so a copy of the database opens nothing.
- It works once (spent in the same transaction that creates the account), for
  7 days, and can be revoked. A spent, expired or revoked link answers alike.
- Accepting checks the request origin and is rate limited; it is closed on a
  demo instance. The page is `noindex` and sends no referrer.

## Photo booth

- The booth link carries a 24-character random key (about 118 bits). Whoever
  has it can send photos to the event, without its access code and without the
  per-guest limit: keep it on the booth's device.
- The key is checked in constant time, and again on every photo: a new link or
  *Turn off* stops a device set up with the old one at once (its later photos
  count as an ordinary guest's). A duplicated event never inherits it.
- The page is `noindex` and sends no referrer.

## Gallery links

- A link is a 32-character random token **plus** a password (bcrypt). The
  token alone shows a password form, nothing else; unknown, expired and revoked
  links all answer `404`.
- Unlocking writes the link into a separate encrypted cookie (`gr_share`).
  Access is re-checked on every request, so revoking or expiring a link stops
  it immediately, including for browsers that already opened it.
- Links see visible photos only, or the visible favorites for a
  favorites-only link. Originals and the ZIP need the link's *downloads*
  switch, and a link's ZIP holds what that link shows. A link never grants
  uploading. Which photos are favorites is never sent to guests or links.
- Wrong passwords: 10 attempts per minute per IP and link, and a per-link
  ceiling across all IPs.
- Generated passwords (`xxxx-xxxx-xxxx-xxxx`, ~82 bits) are shown once and
  never stored in clear.
- **Souvenir links** are gallery links limited to the photos of the event's
  souvenir album that are still visible: the album is re-read on every
  request, so a photo removed from it or hidden stops showing at once, its
  original and thumbnail included. They don't show the guestbook. Their
  password is kept sealed as well as hashed (AES-256-GCM, with a key derived
  from `SESSION_SECRET`), so the hosts can read it again in the *Souvenir*
  tab; it is never sent to webhooks. Changing `SESSION_SECRET` makes it
  unreadable (the link still works with the password the guests have).

## Photographer links

- A link is a 32-character random token (~158 bits) and nothing else: it is
  meant to be sent to one photographer. Unknown, expired and revoked links all
  answer `404`, the page as well as the upload.
- It only uploads. Its page shows the event's name and the credit; its one
  route takes a photo and answers `{ ok, pending }`, never a photo, an address
  or anything about the event's other photos. It opens no gallery, guest
  session or admin access.
- The link is checked on every file, before and again after the body is
  read, so revoking or expiring it stops an upload in progress. One file at a
  time per link, the guests' per-minute upload limit, the same size limit
  (`MAX_UPLOAD_MB`), the shared upload memory and the guests' read deadline,
  the same image checks.
- Unlike the hosts' own import, the automatic moderation can hold a link's
  photo, as a guest's. *Hold for review*, or an event in pre-moderation,
  keeps them pending until the hosts publish them.
- At most 20 open links per event.

## Find my photos

A guest takes a selfie and sees the album's photos they appear in. Recognising
people from their face is processing of **biometric data** (GDPR article 9):
it needs the explicit consent of the people concerned, and the hosts who turn
it on are responsible for it. Guestroll is built so that this is the only
thing they have to bring.

**Off unless two people turn it on.**

- The server's administrator first allows it on the instance with
  `FACE_SEARCH=true` (off by default, and always off in a public demo).
- Then the hosts turn it on per event, in the event's settings. Before it
  turns on they see what they take on (informing the guests, relying on their
  explicit consent, leaving out those who object, answering requests) and
  must tick a box saying they did. The server refuses the switch without that
  acknowledgement.
- It is not part of the event form, so saving the form, an update or
  duplicating an event never turns it on. Existing events stay off.

**The guest's consent.**

- The guest page shows an optional card; nothing is analysed until a guest
  opens it.
- The dialog says, before anything happens:
  - what is done and where (on this server only);
  - that the selfie and its description are not kept;
  - when the photos' face data is deleted;
  - that saying no changes nothing else.
- The consent box is never ticked in advance. Without it the camera doesn't
  open, and the server refuses a search whose form doesn't carry the consent
  (`consent=yes`), whatever the client.
- Refusing, closing the dialog or never opening it sends nothing and changes
  nothing: the album, the camera and every other feature work the same.
- Consent is given for one search. There is nothing to withdraw afterwards
  because nothing about the guest is kept.

**The selfie is never stored.**

- It is read into memory, its one face is turned into a print (128 numbers)
  and compared with the event's prints. Then the image buffer is overwritten
  with zeros, and the print too once the comparison is done.
- It never touches the disk, the photo storage, the logs or any queue. Only
  the matching photos' identifiers go back to the guest, never the prints or
  how close they were.
- Keeping it any longer would serve nothing: a new search takes a new selfie.

**The photos' face prints.**

- They are kept in a separate SQLite file, `DATA_DIR/faces.db`:
  - file mode 0600;
  - SQLite's `secure_delete` on, so deleted prints are overwritten rather than
    left in free pages;
  - no write-ahead log.
- It is never part of a backup (the backup holds `guestroll.db` and the
  uploads only), the ZIP exports, gallery links, webhooks or any API answer.
  A restore deletes it: the restored photos are analysed again only for the
  events that still have the search on.
- A print says which photo it comes from, nothing about the guest who took it.
- They are deleted:
  - when the hosts turn the search off for the event (at once);
  - when the instance's `FACE_SEARCH` is turned off (at the next start, or the
    next minute);
  - `FACE_SEARCH_KEEP_DAYS` days after the event ends (7 by default, from 0 to
    90);
  - with the event, and when the album stops being shared;
  - with a photo when it is hidden, deleted or goes back to pending.

  The checks run every minute. When no event has prints left, the file itself
  is deleted.

**What is analysed.**

- Only photos the guests can already see in the shared album: approved
  ones, never pending or hidden ones, never videos.
- With the album not shared (the default), nothing is analysed: a guest
  could only find their own photos.
- Photos sent before the hosts turned the search on are only analysed if the
  hosts ask (*Analyse them too*): the information given to guests can then
  cover them.
- A search only answers with photos that the guest's own album view would
  show at that moment, through the same access checks. Pending, hidden,
  another event's photos and videos never come back.

**Who can search.** Only a guest who joined the event, on their own device:

- the access code applies;
- the photo booth can't search (a shared kiosk);
- admin sessions and gallery links can't search either;
- the request must come from the album's own page (same-origin check).

**Limits against enumeration.** A search costs a selfie that the server finds
exactly one clear, frontal face in, large enough (80 px or more). A picture of
a group is refused (`several_faces`). The searches are limited:

| Limit | Value |
|---|---|
| Per guest | 5 per 10 minutes |
| Per IP | 20 per 10 minutes |
| Per event | 60 per 10 minutes |

At most 200 photos come back.

**A cautious threshold.** Two faces count as the same person above a cosine
similarity of 0.5. OpenCV recommends 0.363 for this model; Guestroll's is
stricter, missing a photo rather than showing someone else's. On the test
portraits:

- the same person years apart scores 0.62 to 0.83;
- different people score 0.32 at most.

Faces narrower than 40 px in the photo (resized to 1600 px) and unsure
detections are left out: too small to tell.

**The models.** Everything runs inside the server, offline. Both models ship
in the image (`assets/faces`, with their licences), and nothing is downloaded
at run time.

| Part | What | Licence | Size |
|---|---|---|---|
| Detector | YuNet (OpenCV Zoo, 2026 release) | MIT | 0.2 MB |
| Face prints | SFace, int8 (OpenCV Zoo) | Apache 2.0 | 9.9 MB |
| Runtime | onnxruntime-web, WebAssembly build | MIT | 15 MB |

Both models allow commercial use and redistribution. They were trained on
public research datasets (WIDER FACE for YuNet; CASIA-WebFace and MS-Celeb-1M
for SFace), whose own terms cover the datasets themselves, not the published
weights.

The WebAssembly build is the same file on `amd64` and `arm64`, glibc and musl
(the image is Alpine), with no native binary to compile.

Options that were not kept:

- InsightFace's ArcFace models: weights for non-commercial research only.
- dlib's face recognition: one of its required models (68 landmarks) is
  non-commercial.
- face-api.js: unmaintained, and tied to TensorFlow.js.
- onnxruntime-node: native binaries for glibc only, so not the Alpine image.

**Cost.** The image grows by about 25 MB. The models run in a worker thread,
one photo at a time, behind a bounded queue (24 waiting; a search goes before
indexing, and past the limit a search gets a 429). The worker stops after a
minute without work, which frees its memory.

Measured on one core of a recent laptop (x86-64, 2025), Node.js 22:

| Step | Time |
|---|---|
| Loading both models | 0.3 s, once per worker |
| Finding faces in a photo | about 25 ms |
| One face's print | about 150 ms |
| A photo of 4 people | about 0.65 s |
| A search | under 0.5 s |

The worker with both models loaded adds about 220 MB of memory while it runs.
Photos are analysed in the background, one at a time, right after each upload
or approval and every minute, never holding up an upload.

## Updates

- The update check is one anonymous `GET` to GitHub's API every 12 hours
  (`UPDATE_CHECK=false` turns it off). Nothing about the instance is sent.
- The optional updater holds the Docker socket, which is root on the host. It
  publishes no port, requires a 24+ character token compared in constant time,
  accepts only a `x.y.z` version, only ever replaces `UPDATER_CONTAINER`, and
  only pulls that container's own image repository at the requested version.
  The app only asks it for the version GitHub announced, after a backup.
- A new version that doesn't pass its health check is replaced by the previous
  container automatically.

## Anonymous statistics

**On by default**, with an off switch: new instances and upgraded ones send
them without any action, until an owner turns **Share anonymous statistics**
off in **Admin → Settings → System** or `ANONYMOUS_STATS=false` is set
([Configuration](configuration.md#anonymous-statistics)). The server says so
at startup with one log line:

```
[stats] anonymous statistics are on (once a day: version, arch, random id, coarse usage) — set ANONYMOUS_STATS=false to turn them off
```

and the dashboard tells owners once, at their first visit to it on this
version (not on an event's day or while uploads close within 24 hours: then at
the next visit after), with **See the details**, **Turn off** and **OK**. When
what is sent changes (0.10.0 added the usage fields), the notice shows once
more to owners while sharing is on, even to an owner who turned it on
explicitly; with `ANONYMOUS_STATS` set, never. An owner's "off" is stored for
good: restarts and later upgrades don't turn it
back on. Never in a public demo, and off by default outside production
(`npm run dev`, tests, scripts) unless `ANONYMOUS_STATS=true`.

**What is sent**, at most once a day, by the server (never by a browser):

```http
POST https://stats.leoderoin.fr/v1/ping
Content-Type: application/json
User-Agent: guestroll/0.10.0

{"instance":"0b7e3c1a-5d2f-4c8e-9a41-6f2d8b9e0c13","version":"0.10.0","arch":"amd64","deploy":"docker","updater":false,"storage":"local","mail":true,"sso":false,"backups":true,"events":"1-5"}
```

- `instance`: a random UUID v4, made at the first start with sharing on (or
  when it is turned back on) and stored in the instance's settings. It is not
  derived from anything (no host name, address, secret or network card).
  Turning sharing off deletes it; turning it on again makes a new one, which
  can't be linked to the old.
- `version`: the Guestroll version.
- `arch`: `amd64`, `arm64` or `other`.
- `deploy`: `docker` in the official image (it sets `GUESTROLL_DEPLOY=docker`),
  `other` otherwise. Nothing on the disk is looked at.
- `updater`: `true` when the optional updater container is configured
  (`UPDATER_URL` and `UPDATER_TOKEN`), `false` otherwise.
- `storage`: `local` or `s3`, from `STORAGE_DRIVER`.
- `mail`: `true` when SMTP is configured (in the environment or the admin),
  `false` otherwise.
- `sso`: `true` when single sign-on (OpenID Connect) is on, `false` otherwise.
- `backups`: `true` when scheduled backups are on, `false` otherwise.
- `events`: how many events the instance holds, archived ones included, only
  as one of `0`, `1-5`, `6-20` or `21+`. Never the number itself.

Each field is read when the ping is made; one that can't be read is sent as
its plainest value (`other`, `false`, `local` or `0`).

Nothing else: no exact count of anything (events are only reported as 0, 1–5,
6–20 or more than 20), no photo, guest or account count, no address or
domain, no name, no email, no other setting. The `User-Agent` is fixed, so the
runtime's own isn't sent either. Besides these, the request only carries the
standard headers every HTTP client adds (`Host`, `Content-Length`, `Accept`,
`Accept-Encoding`…), nothing about the instance. The System settings show the
method, address, headers above and body as sent, with the instance's real
identifier once there is one.

**When**: at a random moment of each UTC day, from the scheduler. The first
one goes out on the scheduler's first run at or after a random moment within
30 seconds of start, so within about a minute (the same after turning it back
on). The request gives up after 5 seconds and doesn't follow redirects; a
failure only writes one `[stats]` line at debug level (`console.debug`, at
most once a day) and is not retried before the next day. Nothing waits for
it.

**What the receiving service stores**: it is run by Guestroll's maintainer
and keeps the identifier, the version, the processor type, the seven usage
fields above (`deploy`, `updater`, `storage`, `mail`, `sso`, `backups`,
`events`) and the day of each ping, for 400 days. The IP address the request
comes from is not stored. It is used to count instances and versions and to
see how they are deployed and used, nothing else. With `STATS_URL`
pointing elsewhere, what is kept is up to whoever runs that service.

**To stop**: turn the switch off, or click **Turn off** on the dashboard's
notice (the identifier is deleted at once, and the choice is remembered
across restarts and upgrades), or set `ANONYMOUS_STATS=false`, which also
deletes an identifier stored earlier and locks the switch. To stop before the
first ping of a new or upgraded instance, set the variable before starting
it. This deletes the identifier on the instance only: pings already received
stay on the receiving service until their 400 days are over, and the
instance can't delete them. They can't be tied to a new identifier
made later. `STATS_URL` points the statistics at another receiver.

## Backups

- Only owners download or restore backups. A backup holds everything,
  including password hashes and the generated session secret: store it like
  the server itself.
- A restore checks the whole archive before changing anything: the manifest,
  a real SQLite file, and file names in the shapes the app writes (paths
  climbing out with `../` are refused). An archive that fails these checks
  leaves the instance untouched.

## Webhooks

- Only owners manage them. URLs and signing secrets are encrypted at rest
  (a Discord or Slack webhook URL is a credential) and never sent back to the
  browser, which only sees a masked hint.
- Requests are plain `POST`s with a 10-second timeout and no redirects
  followed. They go to public addresses only: a URL whose host is or resolves
  to a private, loopback or link-local address (the server itself, the local
  network, cloud metadata, the updater) fails with a message saying so,
  however the address is written (IPv4 inside IPv6 included). The check is
  made by the connection's own DNS lookup, on the address it then connects to,
  so a name can't answer differently in between. To reach a Home Assistant or
  ntfy on your own network, set `WEBHOOK_ALLOW_PRIVATE=true`.
- Notices carry event names, counts and admin links, never photos, guest
  emails or message audio.

### Verifying a JSON webhook

With a secret set, every JSON delivery carries three headers:

| Header | Value |
|---|---|
| `X-Guestroll-Signature` | `sha256=<hex>`: HMAC-SHA256 of the raw body with the secret |
| `X-Guestroll-Timestamp` | When the request was made, in seconds since 1970 (UTC) |
| `X-Guestroll-Signature-Timestamped` | `sha256=<hex>`: HMAC-SHA256 of `<timestamp>.<body>` (the timestamp header, a dot, the raw body) with the secret |

Check `X-Guestroll-Signature-Timestamped`, then that the timestamp is recent:
**5 minutes** either way is a good window (allow for clocks a little off). A
request captured on the way and sent again later then fails the check, which
the body signature alone can't tell. `X-Guestroll-Signature` stays as it was
in 0.x for receivers that already check it. Retries are new requests, with a
new timestamp and signature.

Always compute the HMAC over the raw bytes received, before parsing the JSON
(re-serializing changes spaces and key order), and compare in constant time.

```js
// Node.js (Express with express.raw({ type: "application/json" }), Fastify, a plain http server…)
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(rawBody, headers, secret, windowSeconds = 300) {
  const timestamp = headers["x-guestroll-timestamp"] ?? "";
  const received = Buffer.from(headers["x-guestroll-signature-timestamped"] ?? "");
  const expected = Buffer.from("sha256=" + createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest("hex"));
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return false;
  return /^\d+$/.test(timestamp) && Math.abs(Date.now() / 1000 - Number(timestamp)) <= windowSeconds;
}
```

```python
# Python (Flask: request.get_data(); Django: request.body; FastAPI: await request.body())
import hashlib, hmac, time

def verify(raw_body: bytes, headers, secret: str, window_seconds: int = 300) -> bool:
    timestamp = headers.get("X-Guestroll-Timestamp", "")
    received = headers.get("X-Guestroll-Signature-Timestamped", "")
    expected = "sha256=" + hmac.new(secret.encode(), timestamp.encode() + b"." + raw_body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(received, expected):
        return False
    return timestamp.isdigit() and abs(time.time() - int(timestamp)) <= window_seconds
```

```go
// Go (net/http: read r.Body with io.ReadAll first)
import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strconv"
	"time"
)

func verify(rawBody []byte, header http.Header, secret string, now time.Time) bool {
	timestamp := header.Get("X-Guestroll-Timestamp")
	received := []byte(header.Get("X-Guestroll-Signature-Timestamped"))
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(timestamp + "."))
	mac.Write(rawBody)
	expected := []byte("sha256=" + hex.EncodeToString(mac.Sum(nil)))
	if !hmac.Equal(received, expected) {
		return false
	}
	// Digits only, like the Node.js and Python versions (ParseInt alone takes "+1" or "-1").
	if timestamp == "" || len(timestamp) > 18 {
		return false
	}
	for _, c := range timestamp {
		if c < '0' || c > '9' {
			return false
		}
	}
	seconds, err := strconv.ParseInt(timestamp, 10, 64)
	if err != nil {
		return false
	}
	age := now.Sub(time.Unix(seconds, 0))
	return age <= 5*time.Minute && age >= -5*time.Minute
}
```

A complete Go receiver built on this function, with its tests, is in
[`examples/webhook-receiver-go`](https://github.com/achedon12/guestroll/tree/develop/examples/webhook-receiver-go)
in the repository: `go run .` and point a JSON webhook at it.

The body's `format` field is the version of its layout, `1` today. It changes
only if a field changes meaning or goes away, which the
[stability promise](stability.md#webhooks) keeps for a major version: new
fields and new `kind` values can arrive without it, so ignore what you don't
know.

## Guestbook

- Messages are private like photos: a guest reads and hears only their own,
  the event's admins all of them, gallery links the approved ones and only if
  the hosts share the guestbook. Voice notes leave the server through
  `/api/messages/<id>/audio`, checked on every request.
- Voice notes are identified by their bytes (Ogg/Opus, WebM, MP4/AAC, MP3)
  and stored as recorded: re-encoding would need ffmpeg in the image. They are
  only served with an audio type, `no-store`, under a sandboxing CSP. Browser
  recordings carry no location.
- 3 MB per note, 500 characters per text, 20 messages per guest and event,
  10 per minute (see *Abuse* for the limits that hold without a cookie). The microphone is only requested when a guest taps *Record*.

## Email

- Guest addresses are **opt-in**, offered only on events whose hosts asked for
  them (or turned on sending the souvenir album on its own), marked optional,
  used for that event's album emails only (the end-of-event gallery email and
  the souvenir album's thank-you), and deleted with the event. A guest can
  remove theirs from the event page, or from the link at the bottom of the
  souvenir email.
- A guest who changes their address gets a new contact: the emails still
  waiting for the old address are dropped, and the delete link sent to the
  old one can't delete the new one.
- What is stored: the address, the guest's language, the guest's random id
  and the event, in `guest_contacts`; and, while an email waits or for the
  outbox's history, the rendered email in `outbox`. Deleting an address
  deletes every copy of it for that event (the same address left from two
  phones included) and the album emails to it: waiting ones are never sent,
  and a souvenir email already sent keeps only an HMAC of the address (the
  outbox's dedupe key, keyed with `SESSION_SECRET`), so leaving the same
  address again doesn't bring a second one.
- The delete link carries the contact's id and an HMAC of it (SHA-256, keyed
  from `SESSION_SECRET`, 192 bits): it can't be guessed or turned into
  another guest's link. Opening it only shows a page with a button: mail
  scanners that open every link don't delete anything. The button's request is
  same-origin only, and answers the same whether the address was still there.
  The page keeps the site's `same-origin` referrer policy: the browser sends
  its origin with the form (`no-referrer` would make it `null`), and the token
  never leaves the site in a `Referer`.
- Addresses are never shown to other guests or to the hosts (the *Souvenir*
  tab shows counts; the owners' *Recent emails* list in *Settings →
  Notifications* shows a guest's email as `•••`, an SMTP error quoting the
  address included), never in a ZIP, an export, a webhook, analytics or the
  logs. Each address gets the souvenir email once: the outbox's dedupe key is
  the event and that HMAC of the address.
- A souvenir email in the queue remembers the link it carries. Revoking that
  link drops the ones still waiting, and the sender checks the link again just
  before each email, so none leaves with a revoked or expired link.
- The SMTP password set in the admin is encrypted at rest and never sent back
  to the browser. It is only kept for the server and account it was typed for:
  changing either asks for it again, so another owner can't redirect it to a
  server of their own.
- With a user set, the login only goes over an encrypted connection (implicit
  TLS, or STARTTLS made mandatory), so it can't be read by stripping STARTTLS
  on the way. `SMTP_ALLOW_PLAIN=true` for a relay without TLS on a trusted
  network.
- Every value in an email is HTML-escaped; each email has a plain-text twin.
- Choosing to keep the password out of guests' emails means a forwarded email
  doesn't open the album.

## Automatic checks

The [automatic checks](admin-guide.md#automatic-checks) run on the server
only: the photo never goes to a third party, and the nudity model is a file
shipped in the image (`assets/models/nsfw-mobilenet-v2`, MIT, its SHA-256 in
its `LICENSE`), loaded from disk, never fetched. It runs in a worker thread
with a capped heap, on the 1600 px copy, one photo at a time; the thread ends
a minute after the last photo. Flags, scores and the reasons are for the
event's admins only: the guest and gallery-link answers never carry them, and
a photo set aside is an ordinary pending photo to guests. Nothing is ever
deleted by a check: **Keep the best** hides the other photos of a group.

## Uploads

- Files are identified by their bytes, never by name or `Content-Type`; only
  JPEG, PNG, WebP, HEIC/HEIF, AVIF and GIF are accepted.
- Every image is **re-encoded**: EXIF metadata (GPS position, device serial
  numbers) is removed, and anything appended after the image data is dropped.
- Size is capped while the body streams in, so chunked requests without
  `Content-Length` can't exhaust memory. Images above `MAX_IMAGE_MEGAPIXELS`
  are refused before decoding, HEIC included: its size is read from the file's
  header before the decoder allocates anything.
- One upload at a time per guest, so parallel requests from one guest can't
  bypass the per-guest quota. A guest is a cookie, though: a script that drops
  it is a new guest every time. What holds then is the per-event and per-address
  limits below; a memory budget for uploads being received, counted in bytes
  as they arrive (a connection trickling its upload in costs next to nothing,
  a burst of fast ones is asked to retry); by default at most 3 images decoded
  at once with 12 waiting (`IMAGE_QUEUE_CONCURRENCY`, at most 8, and
  `IMAGE_QUEUE_WAITING`, at most 100); and a refusal once the disk has less than 512 MB free.
  A bucket (`STORAGE_DRIVER=s3`) reports no free space, so nothing stops it
  filling up: set a **storage limit** on the event (photos, videos and voice
  notes together), and uploads are refused with `403 event_full` once the
  event stores that much. Each file is checked again once it has fully
  arrived, with its real size, just before it is written, counting the files
  other guests are writing at that moment: guests sending together can't all
  slip past the limit, and a slow upload holds no room while it trickles in.
  At most one file takes the event over its limit.
  Guests' phones retry a busy server on their own.
- **Videos** (only for events that accept them) are not re-encoded: the server
  has no decoder, and a video keeps its metadata, the phone's location
  included when the phone recorded one. Tell your guests if that matters.
  Their container and length are read from the file itself (MP4, MOV or WebM
  with a video track, at most `MAX_VIDEO_SECONDS`), whatever the name or
  `Content-Type` claim. The video streams to disk as it arrives, capped at
  `MAX_VIDEO_MB`; at most 4 are received at once, each needing room for a
  full-size video on the disk on top of the 512 MB margin. One that stops
  sending for 30 seconds, averages under 32 KB/s past its first minute, or
  runs past 30 minutes is dropped, so a trickle of bytes can't hold a slot.
  For those 30 minutes to be usable, Node.js's own limit on a request's
  arrival (`requestTimeout`, 5 minutes by default) is raised to 31 minutes for
  every route. Headers must still arrive within 60 seconds, photo uploads stop
  being read after 2 minutes, and the other routes accept only small bodies.
  A video's poster is drawn by the guest's phone and may not match the video:
  with moderation on, the contact sheet approves a pending video only once
  the host has watched it. Videos play for whoever may see their poster: in
  a shared album, other guests can watch them in full, as there is no smaller
  copy to give instead.

## Request size

- Every JSON body is read with a cap: **64 KB** by default, 256 KB to create
  or edit an event (the guest page's texts in every language), 1 MB for bulk
  photo actions (up to 500 photos with their captions). A `Content-Length`
  past the cap is refused before anything is read; a body without one, or
  with a wrong one, is cut off as soon as it goes past. Both answer
  `413 too_large`. Next.js sets no limit of its own on route handlers, and
  many of these routes answer before anyone signs in.
- Uploads (photos, videos, voice notes, logos, selfies) have their own caps,
  above. A backup to restore streams to disk, for owners only.
- Requests naming a Server Action are answered 404: Guestroll has none.

## Authentication

- People sign in with an **email address** and a password. Addresses are
  stored trimmed and lowercase, one account per address (a unique index).
  An account made before sign-in moved to the email keeps signing in with its
  username only while it has no address; usernames can't contain `@`, so the
  two never collide.
- **Sign-in addresses are proven.** An address becomes a sign-in address only
  when it was set by someone trusted (the operator through `ADMIN_EMAIL` or
  before the upgrade, an owner in **Team**, an invitation sent to it and
  accepted) or when its owner opened a link sent to it. Changing your own
  address:
  - asks for your current password, for every account that has one (linked to
    single sign-on or not), so a stolen session alone can't move the account
    to an attacker's address. An account created by single sign-on has no
    password of its own (it is marked as such): it must have signed in
    through its provider in the last 10 minutes instead;
  - with email set up, keeps the new address **pending** and sends it a
    single-use link, valid 24 hours, whose token is stored hashed (sha256)
    and compared in constant time; the current address is told a change was
    asked. At most 5 such links per account per hour. The link opens a page
    with a button: a mail scanner opening it confirms nothing;
  - without email, an organizer asks an owner (who sets it in **Team**); an
    owner sets their own, after their password;
  - in the demo, never.
- A pending address signs nothing in, doesn't stop anyone else from using or
  being invited at it, and is never used to link or create a single sign-on
  account. So nobody can claim someone else's address ahead of them.
- The first owner account (`admin`, or `ADMIN_USERNAME`) gets its password
  from `ADMIN_PASSWORD`, or one generated on first start and printed once,
  and its sign-in address from `ADMIN_EMAIL` while it has none.
  There is no public sign-up page that a stranger could reach first: other
  accounts are created by an owner, with a generated password shown once.
- **Owners** manage every event, the accounts, email and instance settings.
  **Organizers** only reach the events assigned to them, and can't delete them.
  An event outside an organizer's scope answers `404`, exactly like a missing
  one, through the admin API and `/api/media` alike. The instance always keeps
  at least one owner.
- **Two-step verification** (TOTP, RFC 6238) can be turned on per account
  from Settings: after the password, a code from an authenticator app. The
  secret is encrypted at rest, a code can't be used twice, codes are limited to
  5 tries a minute per account, and the half-signed-in state expires after 5
  minutes. Ten single-use recovery codes (stored hashed) cover a lost phone;
  an owner can also reset another account's verification. Turning it off
  takes the password and a code.
- An unknown email gets the same answer as a wrong password (*Wrong email or
  password*), and takes as long (a bcrypt comparison runs either way), so
  addresses can't be probed by the answer or by timing.
- Sessions are encrypted, `HttpOnly`, `SameSite=Lax`, `Secure` in production
  cookies (iron-session) that carry the account and its session version.
  Changing or resetting a password signs that account out everywhere;
  deleting an account ends its sessions at once.
- Every admin page and API route checks the session itself, and every route
  under an event id checks the event is in the admin's scope.
  `tests/unit/routeGuards.test.ts` fails if one is added without the check.

## Abuse

| Limit | Default |
|---|---|
| Admin login | 5 wrong passwords per minute per address and email (or username; any case and spaces count as one), 30 wrong passwords per minute per address, 30 attempts per minute per address (behind `TRUST_PROXY`) |
| Access code | 10 attempts per minute per guest, 30 wrong codes per minute per event, in-flight guesses included |
| Uploads | 30 per minute per guest, 300 per event, 120 per address (behind `TRUST_PROXY`), plus the per-guest quota |
| Guestbook | 10 messages per minute per guest, 60 per event, 30 per address (behind `TRUST_PROXY`) |
| Hearts | 60 per minute per guest, 1,200 per event, 240 per address (behind `TRUST_PROXY`) |
| Photo-of-the-night ballots | 5 per minute per guest, then, counted on accepted ballots only: 600 per event, and 60 per address (behind `TRUST_PROXY`) or 300 per event without it; on top of one ballot per guest session and the voting rule below |
| New guest sessions (joining, or any first request that makes one) | 60 per minute per address (behind `TRUST_PROXY`), 1,000 per event; a guest who already has a session is never counted |
| Guest name | 20 changes per minute per guest |
| Captions | 20 changes per minute per guest, 400 per event, 80 per address (behind `TRUST_PROXY`); one sent with a photo counts with the upload |
| Gallery link password | 10 attempts per minute per IP and link |
| Test email | 5 per minute |

Wrong codes and passwords are counted before they are checked, then given back
when they turn out right: a burst of parallel guesses all counts. A successful
sign-in only clears the limits of the account that signed in. There is no
ceiling per email across addresses: anyone could then lock a known account
out from anywhere.

Without `TRUST_PROXY`, every client looks like the same address to the app, so
per-address limits are shared by everyone; behind a reverse proxy, turn it on.

Hearts are a trade-off too. A guest is a cookie, and an event without an access
code hands one to anyone who asks, so a script that throws its cookie away and
joins again gets a fresh per-guest allowance each time. Without `TRUST_PROXY`
the per-address limit is skipped (the app can't tell clients apart), and such a
script can add hearts up to the per-event ceiling, 1,200 a minute: counts can be
inflated, nothing else (no photo is shown, hidden or exposed). With
`TRUST_PROXY`, a venue where every phone goes out through one address (one Wi-Fi
behind NAT) shares the 240 a minute of that address, which a real crowd tapping
hearts stays well under. New guest sessions are limited wherever one is made
(joining, naming oneself, a first upload...): 60 a minute per address behind
`TRUST_PROXY`, and 1,000 per event, far above a crowd arriving together so
that a script can't lock the real guests out. That barely lowers the hearts
ceiling. An access code keeps strangers from joining at all.

The photo-of-the-night vote can't be stuffed the same way. One ballot per guest
session is enforced by the database, and a session is a cookie, so the guest
cookie records when the session was made (sealed, like the rest of it) and only
a session made **before the vote opened** may vote. A session made later votes
once it is ten minutes old and has sent the event a photo: real guests arriving
late still get a say, while a script dropping its cookie for a fresh one has to
wait ten minutes and get a real image accepted, under the upload limits, for
each extra ballot. Cookies from before sessions were dated count as made before
the vote. What remains is a script that piles up sessions before the vote
opens, under the limit on new sessions above. Ballots are checked first (a
known photo, a session allowed to vote) and only accepted ones count against
the shared limits: 600 a minute per event, and 60 per address behind
`TRUST_PROXY` or 300 per event without it. A flood of refused requests spends
nothing a real guest needs. Without `TRUST_PROXY` the app can't tell addresses
apart, so the rule on who may vote does the real work there; **behind a
reverse proxy, set `TRUST_PROXY=true`** for limits per address that hold. At
worst a script tilts a party game, nothing more: the hosts see the tally grow
and close the vote; an access code keeps strangers out.
There is no ceiling on voters tied to the number of guests: a guest is a
cookie, so that count is no harder to inflate than the ballots.

The per-event ceiling on wrong codes is a deliberate trade-off: someone flooding
wrong codes can make real guests wait up to a minute, but can't brute-force a
code of 6+ characters (enforced) in any useful time.

## Cross-site requests

Every state-changing request (admin and guest) must carry a matching `Origin`
header, on top of `SameSite` cookies. The app sets `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff`, a strict `Referrer-Policy`, and a
`Permissions-Policy` that allows the camera and microphone only for the app
itself. With *Open the camera on arrival*, the live picture stays in the page:
the only frame that leaves the phone is the photo the guest takes, and the
camera is released as soon as the page is hidden or left. When `PUBLIC_URL` is `https://`, pages also send
`Strict-Transport-Security` (one year, without subdomains).

Every page carries a **Content-Security-Policy** with a fresh nonce
(`src/proxy.ts`): only scripts Next.js marked with it run, so injected markup
can't execute anything, and the page can only talk to its own origin. Styles
stay `unsafe-inline` (React writes `style` attributes; a style can't run code).
Served images, voice notes and SVG files carry their own sandboxing policy. By
default the app loads nothing from third parties: no CDN, no fonts or
analytics from elsewhere. The one exception is the instance's own analytics,
when its admins turn them on (below). The
[anonymous statistics](#anonymous-statistics) are sent by the server and
don't change the pages' policy.

## Web analytics

Off by default. The people who run an instance may count visits with their
own Matomo, Plausible or Umami ([Configuration](configuration.md#analytics)).
Google Analytics is not supported, on purpose: it needs a consent banner.

**What the tracker receives**, for each page view in scope:

- the page as a placeholder address, built from a fixed list of routes: `/`,
  `/admin`, `/admin/events/:id`, `/admin/settings/system`…, `/e/:event` for an
  album and `/g/:link` for a gallery link. The real address is never sent:
  no event slug, gallery-link token or id, no query string (a table's
  `?at=`), no fragment. A page not on the list (a 404, a route added later)
  sends nothing;
- a placeholder title: *Guestroll – home*, *Guestroll – admin*,
  *Guestroll – sign-in*, *Guestroll – event*, *Guestroll – gallery*. Never
  the event's name. Plausible takes no title;
- on the first page of a visit, the other site the visitor came from, reduced
  to its origin (`https://mail.example.org/`); nothing when they came from
  another page of the instance, whose address could hold a slug or a token;
- what the browser itself tells any site it contacts: its IP address and
  user agent; for Umami the screen size and language; for Matomo the screen
  size, local time, browser features, page timings and a random id that
  changes with every page load.

**What it never receives**: an event's name, slug or link, a gallery link or
its password, a guest's or an account's name, an email address, an access
code, a booth key, photos, messages, or anything typed in a form. No cookie
is set (Matomo runs with `disableCookies`, Plausible and Umami have none) and
requests to the tracker carry no `Referer` (the app's `Referrer-Policy` is
`same-origin`, the script is loaded with `no-referrer`). No link, download or
heartbeat tracking, no user id. Matomo's premium plugins that record the
page itself (Heatmap & Session Recording, Form Analytics, Media Analytics,
Crash Analytics, whose error reports can hold a page's address)
are turned off from the page, even if your Matomo server bundles them into
`matomo.js`; any other plugin you install on the Matomo server that reads
the page is your responsibility.

**Where it never runs**:

- the photo booth, the live wall and the poster (screens in the room), and an
  invitation to the admin: the page doesn't render the tracker, its
  Content-Security-Policy doesn't name it, and a client-side navigation from
  them doesn't load it either;
- a guest's album or gallery link, unless `guest` is in the scope;
- a browser that sends Do Not Track (`DNT: 1`) or Global Privacy Control
  (`Sec-GPC: 1`, or `navigator.globalPrivacyControl`): nothing is rendered or
  loaded;
- a public demo (`DEMO_MODE`), unless its operator sets `ANALYTICS_PROVIDER`
  in the environment to count the demo's own visits: the shared demo account
  can't turn a tracker on from the admin. Everything above and below still
  holds there: placeholder addresses and titles, nothing about the events or
  their guests, the same rules for Do Not Track and the same
  Content-Security-Policy.

Only when analytics are on does the Content-Security-Policy name the
tracker's origin: in `connect-src` for the three providers, and in
`script-src` for Matomo and Umami, which load their script from there (a
current browser ignores that entry because of `'strict-dynamic'` and runs the
script because the app's own code inserts it; older browsers need the entry).
Nothing else in the policy changes; guest pages out of scope, the booth, the
wall, the poster and invitations keep the usual policy.

The script runs inside the page that loaded it, and stays there through
client-side navigations: opened on the home page, it is still in the page
after a click through to the sign-in page and the admin, even when `admin`
is out of scope (it sends no page view there). Whatever the scope, it can do
what the pages it runs in can do. Host the tracker yourself, on a server you
trust as much as Guestroll. Plausible loads no script at all: each page view
goes straight to its Events API.

## Your part

- Serve it over **HTTPS**. Phones need it for the camera, and cookies are
  `Secure` in production.
- Set `PUBLIC_URL` to the instance's public address. Without it, links in
  emails (invitations, gallery links) use the address a signed-in admin last
  opened the admin from; requests from anyone else are never used for them.
- Set `TRUST_PROXY=true` behind your reverse proxy, and **only** then.
- Let the proxy buffer request bodies before passing them on (nginx does by
  default, `proxy_request_buffering on`): a client that sends most of an
  upload and then stalls then ties up the proxy, not Guestroll's memory. The
  app cuts such uploads after 2 minutes on its own, but a client reconnecting
  over and over could keep its upload budget busy.
- Back up `DATA_DIR` and keep it private: it holds every photo and the session
  secret.
- Pin an image version and follow releases for security fixes.
