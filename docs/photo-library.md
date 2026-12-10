# Photo library sync

Guestroll can copy the photos of an event into your own photo library, as
they are published: an album in [Immich](https://immich.app), a folder in
Nextcloud (or any WebDAV storage: ownCloud, Synology, kDrive…). The photos stay
in Guestroll too; the library gets a copy.

Only owners set it up, in two steps: the destination once, in
**Settings → Data → Photo library**, then each event that should use it, from
its **QR & sharing** tab (*After the event → Send to your photo library*).

## What is sent

- The **published** photos of the event: a photo waiting for approval or
  hidden never leaves. With *Favorites only*, only the photos you starred.
- The **originals**, as guests sent them (resized on the phone like every
  upload; see [Configuration](configuration.md) for the size limits). Immich
  dates them from their EXIF date when they carry one, otherwise from the
  moment they arrived in Guestroll.
- **Videos** too, unless you turn *Include videos* off.
- Named `2026-10-17_21-04-33-camille-1a2b3c4d.jpg`: when it arrived (UTC), who
  took it, and a piece of its id. The same photo always gets the same name.

## When

- **Send new photos automatically** (on by default once you turn an event on):
  a photo goes within a minute or so of being published, including one you
  approve or star later.
- **Send now**: sends everything the event has that isn't there yet, and
  retries the photos that failed. Use it to catch up an event that took photos
  before you turned the sync on. It never sends a photo twice.

If the server can't be reached, Guestroll tries again after 1 minute, then 5,
15 minutes, 1 hour and 6 hours. After six failed tries in a row (a little over
seven hours), the photo is marked as failed and the owners get one alert per
destination and day, by email and through the webhooks subscribed to
*Photos couldn't reach a photo library*. **Send now** tries the failed photos
again.

The event's card shows how many photos were sent, are waiting and failed, with
the last error in plain words ("The API key was refused", "Connection
refused: is the server running?").

## What is never done

- **Nothing is deleted in your library.** A photo you hide or delete in
  Guestroll after it was sent stays in Immich or Nextcloud: delete it there if
  you want it gone. A photo hidden or deleted *before* it was sent is simply
  not sent (and is sent if you publish it again).
- **No duplicates.** Guestroll records, per destination, every photo it sent,
  in its database: a restart, a second *Send now* or a retry never sends a
  photo again. Should Guestroll stop between the upload and that record,
  Immich recognizes the file it already has, and a Nextcloud file of the same
  name is replaced.
- Changing an event's **album or folder** sends its photos to the new one
  (Immich again recognizes those it already has, so no copy in your library;
  in Nextcloud, the old folder is left as it is). Pointing a destination at
  another server, or disconnecting it, makes Guestroll forget what it sent
  there: the next *Send now* sends everything to the new one.

## Immich, step by step

Guestroll speaks the API of Immich 3; Immich 2 works too (Guestroll adds the
two device fields it requires).

1. In Immich, open **Account settings → API keys → New API key**. Name it
   `Guestroll` and give it these permissions: `asset.upload`, `album.create`,
   `album.read`, `albumAsset.create` and `user.read` (or *All*). Copy the key.
   The photos go to that key's account.
2. In Guestroll, **Settings → Data → Photo library → Immich**: the address you
   open Immich at (`http://192.168.1.20:2283`, `https://photos.example.com`;
   with or without `/api`), and the key.
3. **Test the connection**: it should say *Connected to Immich 3.x.y as …*,
   with your Immich name. Otherwise it says what's wrong (an address that redirects
   needs its final form, often `https://`). Then **Save**.
4. Open an event's **QR & sharing** tab, turn **Send to Immich** on, check the
   album name (the event's name by default: an existing album with that name is
   reused, a new one is created otherwise; empty, the photos go to the library
   without an album), choose all published photos or the favorites, then
   **Save** and **Send now**.

## Nextcloud, step by step

1. In Nextcloud, open **Personal settings → Security → Devices & sessions**,
   type `Guestroll` and click **Create new app password**. Copy the username
   and the password it shows.
2. Find the WebDAV address: in **Files**, **Files settings** (bottom left)
   shows it, like `https://cloud.example.com/remote.php/dav/files/lea/`.
3. In Guestroll, **Settings → Data → Photo library → Nextcloud / WebDAV**: the
   address, the username, the app password, and a folder (`Guestroll` by
   default, created if needed; `Photos/Events` for a subfolder).
4. **Test the connection**, then **Save**.
5. On the event's **QR & sharing** tab, turn **Send to Nextcloud / WebDAV** on.
   Each event gets its own folder inside, named after its date and name by
   default (`2026-10-17 Julie & Thomas`); empty, the photos go straight into
   the folder of the settings. **Save**, then **Send now**.

Any WebDAV server works the same way: ownCloud
(`https://…/remote.php/webdav/`), Synology (WebDAV Server package), kDrive,
Koofr…

## Servers at home

The library sync reaches servers on your private network (`192.168.x.x`,
`10.x.x.x`, a Docker network's `172.x`, a `.local` name): that's where Immich and
Nextcloud usually run. With Docker, use an address the Guestroll container can
reach: the server's LAN address, or the other container's name on a shared
network (`http://immich-server:2283`), not `localhost`, which is the Guestroll
container itself.

Two settings of the server change this (see [Configuration](configuration.md)):
`LIBRARY_ALLOW_LAN=false` limits the sync to public addresses, and
`LIBRARY_ALLOW_LOOPBACK=true` lets it reach `127.0.0.1` for an Immich on the
same host when Guestroll runs with `network_mode: host` (refused by default).
See [Security](security.md#photo-library-sync) for what stays refused whatever
they say.

An `https://` server needs a certificate Node trusts. For a home certificate
authority, give its certificate to the container with
`NODE_EXTRA_CA_CERTS=/path/to/ca.pem`, or use the plain `http://` LAN address.
