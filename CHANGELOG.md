# Changelog

Every release, what changed for the people who run Guestroll and the people who
use it. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and versions follow [Semantic Versioning](https://semver.org/). Each release's
notes on GitHub are this file's section for it.

**Upgrading** sections list what to check before updating. Database migrations
always run on their own at startup; take a backup first all the same
(Admin → Settings → Data).

## [Unreleased]

### Upgrading

- One migration runs at startup: a column and an index on the photos table, for
  the fix below. Photos already stored are not changed.
- Another migration adds a table for the guests' hearts and the event setting
  that allows them (on for every event: it only shows where the album is
  shared). Nothing to do.
- A third migration gives the places of QR codes per table an order (the
  existing ones keep the order they were listed in) and lets guestbook
  messages record their place. Nothing to do; printed table codes keep
  working.
- A fourth migration (`0023_photo_captions`) adds the guests' captions to the
  photos table and the event setting that allows them. Events created before
  the update start with captions off, so their guests see nothing new; turn
  *Guests can add a caption* on in **Settings → Guests** if you want them. New
  events start with it on. Photos already stored have no caption.
- A fifth migration (`0024_souvenir_album`) adds the souvenir album: a table
  for its photos, its settings on events, two columns on gallery links and
  one on the email queue (the link an email carries).
  Nothing changes for existing events: no album is made for an event that
  already ended, none is ever sent before the hosts publish it, and sending
  it on its own at the end is off. Gallery links already made stay as they
  were.
- The number settings read by Guestroll (`MAX_UPLOAD_MB`,
  `MAX_IMAGE_MEGAPIXELS`, `IMAGE_QUEUE_CONCURRENCY`, `IMAGE_QUEUE_WAITING`,
  `MAX_VIDEO_MB`, `MAX_VIDEO_SECONDS`, `SMTP_PORT`,
  `SCHEDULER_INTERVAL_SECONDS`, `BACKUP_KEEP` and `RATE_LIMIT_*`) must now be
  whole numbers written in digits. A value such as `25MB`, `25.0`, `2.5`,
  `1e3` or `0x10` was read as 25, 25, 2, 1 or 0 without a word; it now stops
  the server at startup with a message naming the variable. So does an inline
  comment in a file passed to `docker run --env-file`, which keeps it as part
  of the value (`MAX_UPLOAD_MB=25 # bigger` used to read 25); Compose's
  `env_file` strips such comments. Check these variables before updating.

### Security

- The ZIP library (archiver) moves to version 8, and its file-matching
  dependency to a release on a fixed `minimatch`: the server no longer ships
  packages with published advisories (`glob`, `minimatch`). Photo, guestbook
  and backup ZIPs are built as before, and backups made by earlier versions
  still restore.

### Added

- **A souvenir album when the event ends.** A best of the event, made on its
  own at the end (or on demand) in the new **Souvenir** tab: the hosts'
  favorites first, then the guests' hearts and the sharpest shots, one photo
  per burst, spread over guests, tables and the hours of the party; 40
  photos by default (10 to 100). The same photos always give the same album.
  Hosts add, remove, move and pin photos, make it again (their pins and
  removals stay), write a word for the guests, and publish it. Nothing
  reaches a guest before they do, unless they turn on *Publish and send it
  on its own when the event ends* (off by default).
- Publishing creates a password-protected link to these photos only, and
  emails each guest who left their address one thank-you, in their
  language: the event, the hosts' word, the link (and its password if the
  hosts choose), and a link to delete the address. Never twice to one
  address; publishing again only writes to newcomers. Without an email
  server the emails wait and the hosts share the link themselves; the tab
  shows the link, its password, its views and how many emails went, never
  the addresses.
- The souvenir page: the album in the hosts' order with visible captions, the
  hearts while the event shows them, a full-screen **slideshow**, and
  **Download all photos** when the link allows it. A photo hidden later leaves
  it at once; revoking the link closes it, and the hosts can email the new
  link to the guests who had the old one. An email still waiting when its
  link is revoked or expires is never sent: its guest gets the live link at
  the next publish.
- Guests leave their address once (marked optional) for the gallery email and
  the souvenir album, and can delete it from the email: the page asks first,
  so a mail scanner opening the link deletes nothing (it works without
  JavaScript too, and says so when it didn't work).
- Webhooks: *A souvenir album was published* (`souvenir_published`, with the
  number of photos and emails; never an address, the link or its password).

- **Optional web analytics for the people who run the instance**, with their
  own Matomo, Plausible or Umami. Off by default: nothing changes until it is
  set, in *Admin → Settings → System* (owners) or with `ANALYTICS_PROVIDER`,
  `ANALYTICS_URL`, `ANALYTICS_SITE_ID` and `ANALYTICS_SCOPE` (which then win,
  and make the admin form read-only). Choose which pages count: the home
  page (the default), the admin, the guests' albums and gallery links. The
  tracker only gets placeholder addresses and titles (`/e/:event`,
  `/g/:link`, *Guestroll – event*): never an event's name or slug, a gallery
  link, a query string, a name or an email. No cookies; nothing on the photo
  booth, the live wall or the poster, for a browser that sends Do Not Track
  or Global Privacy Control, or in a public demo. The page's security policy
  names the tracker only when it is on. Google Analytics is not supported, on
  purpose: it needs a consent banner.
- **Guests can put a heart on photos.** When the hosts share the album, each
  guest can love the photos they like: tap ♥ on a photo, or double-tap it
  full size. One heart per guest and photo, taken back with another tap.
  Guests see how many hearts a photo has and their own, never who gave them.
  Only approved photos take hearts, and closing uploads doesn't stop them;
  gallery links stay read-only. On by default wherever the album is shared,
  *Guests can react with a heart* in **Settings → Guests** turns it off.
- For the hosts: each photo's hearts on the contact sheet and in the review,
  a **Most loved** filter (most hearts first), and a **Most loved** card in
  the event's stats (hearts in all, the six most loved photos). A hidden
  photo's hearts stop counting until it is approved again. Favorites stay
  your own picks, separate from hearts.
- The live wall can show a small heart and the count on loved photos
  (**Show the guests' hearts**, off by default).
- **QR codes per table, ready for a wedding's tables.** Under *QR codes per
  table*, add "Table 1" to "Table N" in one go, put the places in order,
  rename or delete them, and print each place's card (the event's name, the
  place's name and its own code), all of them one per page, or every code in
  one ZIP for a print shop. See *Setting up tables* in the admin guide.
- The place a guest scanned is remembered with their session on that phone,
  even reopened from the plain link, and recorded on their photos, videos and
  now guestbook messages; scanning another table's code moves them there. An
  unknown or deleted code opens the album as the plain link does. The photo
  booth's photos have no place.
- For the hosts: the *Place* filter of the photos shows how many each place
  has and a **No place** choice, each photo's place shows on its tile and in
  the review, the guestbook shows where each message was written, the stats
  add a *No place* line, the ZIP can put each place in its own folder, and
  the live wall can add the place to its caption (**Show the place (table)
  under each photo**, off by default).
- **Guests can add a caption to their photos.** A tap on the print that comes
  out of the camera, even while it waits for the network, or on their photo
  full size later, to write a line under it ("Uncle Tom's speech"): 140
  characters, plain text, changed or removed whenever they like. Captions
  travel with photos waiting to be sent and show under the photos of the
  shared album and of gallery links. They follow the event's moderation: with
  *Approve each photo first* they wait for the hosts, approving a photo
  approves its caption, and a later change waits again under **Captions to
  approve**; once uploads are closed or the event has ended, every change
  waits for the hosts. On by default for new events, *Guests can add a
  caption* in **Settings → Guests** turns it off.
- For the hosts: captions on the contact sheet and in the review, where
  **Hide** (key **C**, with an Undo), **Edit** and **Remove the caption**
  (asked first) act on the caption alone, the photo staying as it is; a
  caption the hosts hid, removed or wrote can't be changed by the guest. The ZIP gets a `captions.csv` beside the
  photos, and the live wall can show captions (**Show the guests' captions**,
  off by default).

### Changed

- **The admin now looks like the home page.** Page and section titles use
  the home page's heavy, narrow lettering; the top bar shows the current
  section as a dark pill, with icons only on a tablet and your initial beside
  your name on a wide screen; filters and other segmented choices are a row
  of pills; pages get more room on wide screens.
- Dashboard: what needs attention comes first, each event marked down its
  edge in its own color, with **N to approve** as a button. Events with
  approved photos, open uploads or happening today get a card (three at most,
  one row on a wide screen) with its date, photo count, storage, state and,
  when it has some, its three newest approved photos as prints. The other
  recent events are listed in a table under the cards (on a phone, each
  event's state sits under its name). The figures follow, on one ruled sheet
  with larger numbers, in the same order on every screen.
- Event page: the header shows the event's color and whether uploads are
  open, beside its date; the tabs are taller; a selected photo gets a check
  mark as well as the outline, so it reads even when the event's color is
  pale. An empty event list, search, photo grid, guestbook or gallery-links
  list shows an icon of what will appear there; with no event yet, the
  button to create one sits right in it.
- A pale or very dark event color keeps a visible edge on buttons, badges and
  cards.
- On a touch screen, the admin's buttons, fields, filters, pickers and theme
  switch are at least 44 px tall. Top-bar links shown as an icon only have a
  tooltip.
- Settings, sign-in and invitation pages, dialogs and notices share the same
  look. Dialogs with a long confirm label (French, German) no longer push
  **Cancel** out of the dialog, and the dark theme dims the page behind a
  dialog instead of lightening it.
- On a phone, the team page, the event list and the photos tab with photos
  selected no longer scroll sideways, and a long event name fits the event
  page's title. On a tablet, settings sections put their title above their
  fields, so the settings pages no longer scroll sideways either.
- The admin's pages load no more script than before, and the dashboard and
  events list a little less.

### Fixed

- **Email buttons stay readable in any event colour.** The button's text was
  always dark, hard to read on a purple, blue, red or dark accent; it now
  takes black or white, whichever reads better, and the few mid-tones where
  neither does get a darker button. The small footer of every email is darker
  too, and a gallery password no longer breaks across two lines on a phone.
- The owners' list of recent emails no longer shows guests' addresses (the
  gallery link, the souvenir album): `•••` instead, in SMTP errors too.
- A guest who changes the email address they left no longer gets the emails
  still waiting for the old one.
- **A device set up as the photo booth of many events no longer breaks its
  guest cookie.** The cookie kept every booth the device was ever set up as;
  with enough of them, and the 50 events it keeps the access of, it grew past
  the 4 KB browsers accept and every join, unlock or name change failed. It now
  keeps the booths of the 5 most recent events it still has access to. A booth
  dropped from it is set up again the next time its link is opened. A guest
  name's broken characters (unpaired surrogates) are replaced with `�`, and a
  name cut at 40 characters no longer ends with half an emoji.
- **A photo sent again is no longer stored twice.** When a phone locked or lost
  its network just after sending, the server could have the photo while the
  phone never heard back; the phone then sent it again (on its own, on the next
  visit, or from the photo booth) and the photo appeared twice in the album, the
  admin and the counts. Each photo and video now carries an id from the moment
  it is taken, sent with every attempt: the server recognises it and answers
  with the photo it already has. A resend doesn't count against the per-guest
  limit or the upload rate limits, and isn't refused once uploads have closed.
  Uploads without the id (older pages still open, scripts) work as before; the
  `Idempotency-Key` header is described in `docs/api.md`.
- `npm ci` on Node.js 22, the version Guestroll runs on, no longer warns that
  a package requires Node.js 24 (`EBADENGINE`): the QR decoder used only by the
  test suite stays on its last release that supports Node.js 22.
- A number setting with letters or decimals after its digits (`3abc`, `2.5`,
  `1e3`) is refused at startup instead of being cut to its first digits; one
  with only spaces keeps its default.
- **An invalid setting now stops the server**, as the documentation says:
  the process exits with code 1 and a `[config]` line naming the variable.
  It used to keep running and answer `500` on every page, the health check
  included. An update through the one-click updater that hits such a setting
  is now rolled back as soon as the new container exits, instead of after the
  3-minute health timeout.
- A ZIP or backup download cancelled halfway (closed tab, lost connection)
  no longer keeps a file open on the server for good; a cancelled backup also
  removes its temporary copy of the database from the data folder.
- Restoring a backup no longer logs `MaxListenersExceededWarning`.
- A backup leaves out files that Guestroll didn't store itself (dropped in the
  uploads folder or the bucket by hand) and logs each one: the restore refused
  any archive holding one.
- `npm ci` no longer warns that better-sqlite3's install script isn't allowed:
  `allowScripts` names the version in the lockfile.

## [0.7.0] - 2026-12-08

### Upgrading

- The home page of an instance (`/`) now presents Guestroll, with links to
  support the project. Set `HOME_PAGE=minimal` to keep the previous page, and
  `SUPPORT_LINKS=off` to remove the support links from the home page and the
  admin.
- Two migrations run at startup: an index on the activity table (a few seconds
  on an instance with hundreds of thousands of album views) and the new
  *Open the camera on arrival* setting, off on every existing event.
- Idle connections now stay open 130 seconds (`KEEP_ALIVE_TIMEOUT`). If your
  reverse proxy keeps them longer than that, raise this value above it.
- Custom capture components: the `guest.takeMedia` string is gone, replaced by
  `guest.takeVideo` (see *Changed*).

### Security

- Next.js 16.4.6 and Nodemailer 10.6.2 fix published advisories in 16.4.1 and
  10.1.1, and `cross-spawn` moves past a critical one pulled in through the ZIP
  library. Update even if you don't need the new features.

### Added

- **A home page that presents Guestroll** (`HOME_PAGE=showcase`, the
  default): the product's own screenshots in light and dark, how it works, its
  features, the privacy promise and the one-command install, leading to the
  admin. No event data is shown on it. `HOME_PAGE=minimal` keeps the previous
  page (the instance name, one line, a button to the admin); any other value
  logs a warning and shows the showcase.
- Links to support the project (Ko-fi, PayPal, GitHub Sponsors) on the
  showcase home page and in the admin, never on a guest's page, the booth, the
  gallery or the wall. `SUPPORT_LINKS=off` removes them everywhere;
  `SUPPORT_KOFI_URL`, `SUPPORT_PAYPAL_URL` and `SUPPORT_GITHUB_URL` change or
  remove each one (only those platforms' profile pages are accepted).
- The documentation website opens on a landing page with the app's
  screenshots.
- **Open the camera on arrival**, a new event setting (Settings → Uploads),
  off by default: guests who scan the QR code land on a live camera inside
  the page, with a big shutter and a front/back switch, instead of tapping to
  open the phone's camera app (browsers don't let a page open the camera app on
  its own). The browser asks once for camera access. Photos are what the 3:4
  preview showed (a selfie unmirrored, as in the phones' camera apps) and go
  through the same filters, frames, compression, limits and challenges. The phone's camera
  app still takes sharper photos (full resolution, night mode, flash): a
  **Use the camera app** button is always there, and the page falls back to it
  by itself when camera access is refused, on http, or in browsers that can't
  show a camera in a page. See the admin guide's *Camera on arrival*. The API
  takes it as `liveCamera`.
- `IMAGE_QUEUE_CONCURRENCY` (1 to 8) and `IMAGE_QUEUE_WAITING` (0 to 100) set
  how many images are processed at once and how many may wait, 3 and 12 as
  before. A larger waiting room spares a party's guests the 429 that made their
  phones send photos again; keep its wait under the reverse proxy's read timeout.
- An eye button on every password field shows or hides what was typed, so a
  long password can be checked on a phone. Sending the form hides it again.
- Ways to support the project in the admin, kept discreet: a footer line on
  every admin page, a **Support the project** section under Settings → System,
  and, for owners only, one small card at the end of the page once an event is
  over with at least 20 visible photos and no photo waits for approval (on
  that event's QR & sharing tab, and on the dashboard when nothing needs
  attention). **Later** hides the card for 14 days, **Don't show again** for
  good. Never while an event runs, in demo mode, in a dialog, while photos wait
  for approval, on the live wall or on any guest page. `SUPPORT_LINKS=off` removes
  it all, as on the home page.

### Changed

- On events that take videos, the shutter takes photos and a new **Record a
  video** button films. On iPhone, switching between photo and video now goes
  through these two buttons instead of the camera's own mode switch; on a
  computer, the shutter's file chooser shows photos only. The library button
  still takes both.
- Custom capture components: `useFileInput` takes `accept: "photos" | "videos"
  | "media"` (`video: true` still means `"media"`), and `CaptureLink`,
  `FileKind` and `FileInputOptions` are exported. The `guest.takeMedia` string
  is gone, replaced by `guest.takeVideo`: a component that used it must switch.
- Admin: deleting photos, messages, an event, a backup or an account, rotating
  the guest link, ending the event and revoking links now ask in one dialog
  that names the consequence, instead of a second click or a browser prompt.
  Results of actions appear as a notice, with Undo after hiding visible photos
  or changing favorites.
- Admin: selects show a chevron, filters work with the arrow keys, and the
  team page's event list can be searched.
- Admin: the photos tab shows how many photos each filter holds, selects a
  range with shift-click and a whole filter beyond the loaded page, and opens a
  full-size review with keyboard shortcuts (approve, hide, favorite, delete,
  next). Each photo is announced with who sent it, when and its state. On a
  phone, the selection bar fits on one line, and a button on each photo opens
  the review. Results of actions show inside the review, where Undo works.
  Event settings stay disabled, saying they're loading, until the form can
  take what's typed.
- Admin: an event's tabs load only their own code. The photos and settings
  tabs no longer download the chart library and the QR encoder (278 KB of
  JavaScript, gzip, down to 160 KB), and only the active tab computes its data.
  Tabs keep the scroll position and show when the next one is loading; admin
  pages show their shape while they load, and an error keeps the menu with a
  "Try again".
- Admin: the stats chart of an event runs from its first upload to its last,
  per hour up to 72 hours and per day beyond, instead of every hour since the
  event was created. Months of album views made the stats page grow without
  bound (300 KB of HTML at 300,000 views, now 77 KB).
- Admin: the dashboard starts with what needs attention (photos to approve,
  uploads closing within a day, events today), each linking to the place to
  act. The pending figure and the pending badges of the event list open the
  photos waiting.
- Admin: the dashboard and `/api/admin/stats` answer in under 40 ms at 300,000
  activity rows (185 ms and 173 ms before): one pass for the totals, a
  series grouped on a new time index, and activity figures across events kept
  30 seconds. The migration adds an index on `activity (created_at, type)`.
- Admin: settings pages arrive with their data (backups, cloud, mail,
  webhooks, two-step verification, updates, team) instead of loading it after
  the page, so nothing pops in or shifts. The data page no longer lists the
  whole storage on each visit: it shows an estimate from the database. The
  share tab's gallery links and cloud exports come with the tab.
- Admin: the last automatic backup says "Succeeded" or "Failed" instead of
  borrowing the mail queue's words.
- The standalone build no longer copies the whole project (83 MB down to 71
  MB): a runtime file access in the backup scheduler made the bundler trace
  every file.
- Admin: on phones, the top bar's icon-only links and the sign-out button
  keep their names for screen readers.
- Admin: the QR & sharing tab is grouped in four sections that follow the
  event (invite guests, during, after, careful), with an outline beside it and
  a *Jump to* picker on phones and tablets. It has one main button per section,
  a new card to download every photo as a ZIP, and the QR designer's button
  reads *Save design*, then *Design saved*. *Generate a new link* sits alone in
  *Careful*, away from the poster. Once the event has ended, *After the event*
  comes first from the next visit on; ending it from the tab leaves the
  sections in place, with the result and the gallery password in view and
  focused. On phones and tablets the QR designer's controls fold behind
  *Customize the design*, the code and its PNG and SVG downloads staying in
  sight, and short choices (dot and corner shapes, the wall's layout, the
  album's) wrap their labels instead of scrolling them out of sight.
- Admin: the ZIP, the printable album and the backup say they're preparing
  until the file starts, can't be started twice by a double click, and show
  why when the server refuses (no photos yet, another album being made, a
  session that ended), without saving an error file in Downloads. With no
  answer after 45 seconds (the backup: 10 minutes), the button frees itself
  and suggests trying again. The download routes take an optional `dl`
  parameter for this (see `docs/api.md`).
- Admin: event settings explain a refused value in the host's language (they
  showed the API's English sentence in every language), checked before
  sending; the first field to fix takes the focus, and the save bar counts
  the fields left (*2 fields need attention*). On phones, a *Jump to* picker
  reaches every section of the form.
- Admin: leaving a form with unsaved changes asks first (*Leave without
  saving?*, **Stay** or **Discard changes**): event settings, the QR design,
  account, mail, webhooks, cloud, backup schedule, team and gallery link forms,
  through another tab, the top bar, the settings menu or signing out. Only
  closing the browser tab was caught before, and only on event settings.
- Admin: on a phone, an event's tabs bring the current one into view and fade
  at an edge with more tabs behind it; tabs show the keyboard focus, and the
  pending badge reads "405 pending" to screen readers instead of a bare
  number. A switch is named by its label alone, its hint read as its
  description. The settings menu's attention dot on phones is read out, counts
  in the photos tab follow the admin's language instead of the browser's, and
  the alert address placeholder is translated.

### Fixed

- The Docker image ships `public/` (icons, manifest, screenshots)
  explicitly. It was only there because the build copied the whole project.
- Admin: an event's settings tab no longer grows wider than a 320 px phone in
  French or German: the delete button's long label now wraps. Settings pages no
  longer grow sideways on phones, and the QR designer, live wall and slideshow
  controls stay inside their cards in every language.
- Challenges are no longer cut off on phones: the row of challenges (and of
  filters, and the challenge picker of a shared album) now leaves room for the
  chips' outline and keyboard focus, which were clipped at the top, and fades
  at the screen edges to show it scrolls. A long challenge wraps to two lines
  instead of making a chip wider than the screen. The chips are 44 px tall,
  easier to tap, and the row works with the arrow keys in one Tab stop.
- A long challenge picked on the camera no longer runs into the shutter: the
  shutter moves down to make room.
- No more `502` from the reverse proxy under bursts of uploads: idle
  connections now stay open 130 seconds (`KEEP_ALIVE_TIMEOUT`), longer than
  nginx, Traefik and Caddy keep them, instead of Node.js's 5 seconds.
- No more `500` on uploads to an S3 bucket while the server is busy resizing
  photos: each of the bucket's addresses now gets 5 seconds to connect instead
  of Node's 250 ms (500 ms on newer Node versions). This applies to every
  outgoing connection. `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=…`
  still sets another value.
- Chrome for Android opens the camera on events that take videos: it showed
  the photo library instead, with no camera, and never asked for camera
  access. Chrome 132 or later is needed for the **Record a video** button;
  older Chromium-based browsers may still show the library there.
- Admin: "Load more" in the photos and guestbook tabs reaches every item.
  Photos uploaded in the same millisecond (parallel uploads, the photographer
  import) were skipped at page boundaries. The admin API adds `nextCursorId`.
- Admin: bulk actions on more than 500 photos or messages go through in full,
  and the result says how many changed, or where it stopped. A list that fails
  to load says so, with a retry, instead of showing "No photos here.".
- Admin: failures are no longer silent. Deleting an event that the server
  refused no longer leaves the page as if it worked, and "Copied" only shows
  when the clipboard accepted the text.

## [0.6.2] - 2026-10-22

### Added

- German (`de`): the guest page, the admin and the emails.

## [0.6.1] - 2026-10-17

### Security

- A video's length is measured from what actually plays, not from the length
  its header announces: an edited header could slip a video of several
  minutes past `MAX_VIDEO_SECONDS`.
- The limit of 4 videos received at once holds for the whole server, however
  many times its code is loaded.

## [0.6.0] - 2026-10-17

### Added

- Videos, per event and off by default: guests film or pick short clips
  (`MAX_VIDEO_SECONDS`, 60 s by default, and `MAX_VIDEO_MB`, 200 MB), kept as
  filmed. The phone draws the poster frame and checks the length before
  sending; the server checks the container and the length again, and streams
  the video to disk instead of memory. Videos play in the album, the shared
  album and gallery links, muted on the wall, and go in the ZIP and the cloud
  export with their own extension. With moderation on, a pending video is
  approved once the host has watched it: its poster comes from the guest's
  phone and may not match.
- Photos still waiting to be sent are kept in the guest's browser: a phone
  locked, an app switched or a tab closed mid-upload sends them on the next
  visit, from the table they were taken at, instead of losing them.

### Upgrading

- If your events will accept videos, raise your reverse proxy's body size
  limit above `MAX_VIDEO_MB` (200 MB by default).

## [0.5.0] - 2026-10-15

### Added

- Shared album, per event and off by default: guests can also see the others'
  approved photos, during and after the event or only once it is over. Never
  pending or hidden photos, never the others' originals.
- QR codes per table or place: each with the event's design and the place's
  name, photos sent after scanning one are tagged with it, with a filter in the
  Photos tab and a count per place in Stats.
- Photo booth: a link for a tablet on a stand, with the live camera full
  screen, a countdown and the event's frame; the photo goes straight into the
  album. Revocable, no per-guest limit.
- Blurry photos and duplicates are spotted on the server from the pixels (no
  outside service) and shown as filters in moderation; photos already in the
  album are analysed in the background.
- Invite co-organizers by email: a single-use link, valid 7 days, where they
  pick their own username and password; revocable, and shown to copy when
  email isn't set up.
- Printable album: a PDF with a cover and the photos (or the favorites), 1, 2
  or 4 per A4 page with credits, from the originals for one per page.
- Cloud export over WebDAV (Nextcloud, ownCloud, Synology, kDrive…): one
  folder per event, sent in the background with its progress, by hand or
  automatically when the event ends.
- Single sign-on with any OpenID Connect provider (Authentik, Authelia,
  Keycloak…): `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`.
- Prometheus metrics at `/api/metrics`, behind `METRICS_TOKEN`.

### Changed

- An event's settings tab: an outline that follows the page, what each section
  is for, the frame picked from previews, the save bar only when something
  changed (with *Discard*, and a warning before leaving), and duplicating and
  deleting laid out like the rest.

### Fixed

- The live wall's mosaic and grid showed photos cropped to a square (frames
  and edges cut off): they are now shown whole, over a blurred copy that fills
  the tile.

## [0.4.0] - 2026-10-15

### Upgrading

- Webhooks to an address on your own network (ntfy, Home Assistant) now need
  `WEBHOOK_ALLOW_PRIVATE=true`.
- An SMTP server with a user and no TLS at all now needs
  `SMTP_ALLOW_PLAIN=true`.

### Added

- Guests can delete their own photos, from the photo itself, at any time.
- The documentation website: every release's docs with a version switcher and
  search, and the wiki generated from the same files.

- Two-step verification (authenticator app codes) for admin accounts, with
  recovery codes; owners can reset it for a lost phone.

- Scheduled backups (node-cron) to a folder or an S3 bucket, with rotation,
  a list to download or restore from, and an alert when one fails.

- Update notifications: the admin shows new releases with their notes; owners
  get an email and a webhook once per version.
- One-click updates from the admin with the optional updater container: a
  backup, the new image, a health check, automatic rollback, and an update
  history listing the migrations each update applied.

- Demo mode (`DEMO_MODE=true`): seeded events, a shared account, a nightly
  reset, nothing sent out. `docker-compose.demo.yml` runs one.

### Changed

- Settings are split into five areas (account, team, notifications, data,
  system), each a page of its own; the list says which area needs attention:
  two-step verification off, no automatic backups, no email server, an update
  waiting.
- The language picker lists each language under its own name with its name in
  the current language beside it ("Italiano, italien"), works from the
  keyboard, and opens upwards near the bottom of the screen. The event form's
  default language reads the same way.
- The events list is paged (20 per page) with a search that filters as you
  type; photo counts are only computed for the events on screen, so the
  dashboard and the list stay fast with hundreds of events.
  `GET /api/admin/events` takes `page`, `perPage` and `q`.

### Security

- A HEIC photo is refused above `MAX_IMAGE_MEGAPIXELS` before it is decoded: a
  small crafted file could declare a huge image and exhaust the server's memory.
  HEIC is decoded straight into sharp, without a JPEG round trip.
- Guest uploads and guestbook messages are also limited per event and per
  address, uploads being received share a memory budget counted in bytes,
  at most 3 images are decoded at once with 12 waiting (guests' phones retry
  on their own) and uploads stop when the disk has less than
  512 MB free: a script dropping its cookie was a new guest with a fresh
  budget every time.
- Wrong access codes, gallery passwords and admin passwords are counted before
  they are checked, so parallel guesses can't slip past the limits; a
  successful sign-in no longer clears the limit for other accounts.
- Webhooks can't reach private, loopback or link-local addresses, however
  they are written and whatever a name resolves to at connection time, unless
  `WEBHOOK_ALLOW_PRIVATE=true`.
- The saved SMTP password is dropped when the server or account changes, and
  the login is only sent over TLS (`SMTP_ALLOW_PLAIN=true` for a local relay).
- An owner's own password changes only from their account page, with the
  current one.
- A demo instance sends no email or webhook, whatever triggers it.
- `Strict-Transport-Security` when `PUBLIC_URL` is `https://`.
- Account email addresses are checked with a bounded pattern: the previous one
  could be made to backtrack for minutes.
- Every page carries a nonce-based Content-Security-Policy.
- Photo compression no longer loads a worker script from a CDN: guests'
  browsers never contact a third party.

## [0.3.0] - 2026-10-15

### Added

- **Several admin accounts.** Owners run the instance; organizers only see the
  events assigned to them and can't delete them. Accounts get a generated
  password, shown once.
- **S3-compatible storage** for photos, logos and voice notes (AWS, R2, B2,
  Garage, RustFS…), next to the local folder.
- **Favorites**: star photos, download the favorites as a ZIP, share a gallery
  link limited to them.
- **Photo challenges** guests pick before shooting, with their progress and
  per-challenge stats.
- **Guestbook**: written messages and voice notes for the hosts, moderated,
  exported as a ZIP.
- **Live wall layouts**: one print, a mosaic or a grid, with names, challenges,
  guestbook messages and the QR code in a corner.
- **Duplicate an event** with its settings, look, logo and organizers.
- **Import the photographer's photos** at full quality.
- **Webhooks**: alerts to ntfy, Discord, Slack or a signed JSON endpoint.
- **Backup and restore** from the admin, and automatic deletion of ended events
  after a chosen delay.
- **Frames and filters** drawn on the phone before sending.
- **Slideshow video**: an MP4 of the album, made in the browser.

### Fixed

- Emails and webhooks queued in the same second kept no order.

### Security

- Guest text reaching Slack and Discord notices is escaped: no mentions or
  disguised links.

### Upgrading

- Sign-in now asks for a username. Your existing password becomes the `admin`
  account (or `ADMIN_USERNAME`); signing in with the password alone still works.
- Events, photos and settings are kept; new tables are created at startup.

## [0.2.0] - 2026-10-15

### Added

- **Email** through your SMTP server, set by environment variables or in the
  admin with an encrypted password and a test button.
- **Admin alerts**: photos waiting for approval, an event's summary, failed
  sign-ins, disk almost full.
- **End of the event**: guests who left their address get a gallery link; you
  get a summary. On schedule or with *End the event now*.
- **Gallery links** protected by a password, with an expiry and a downloads
  switch.

### Upgrading

- Events that had already closed are marked as ended, so no end-of-event email
  goes out for past parties.
- New optional variables: `SMTP_*`, `ADMIN_EMAIL`, `SCHEDULER_INTERVAL_SECONDS`.

## [0.1.1] - 2026-10-15

Tagged but never published as an image (its release build stalled and was
cancelled): these changes reached Docker Hub and GHCR with 0.2.0.

### Added

- An install kit (`docker-compose.yml` and `.env.example`) attached to every
  release.

### Security

- The image drops the system font packages and their expat vulnerabilities:
  no known CVE left in the image.

## [0.1.0] - 2026-10-15

First release.

- Guests scan a QR code, the camera opens, photos upload over weak connections
  and only their author sees them.
- Admin: events, moderation, ZIP download, stats, a live wall, a printable
  table card.
- QR code designer with scan-tested presets, logo and caption.
- English, French, Italian and Spanish; light and dark themes.
- One multi-arch Docker image with a `/data` volume.

[Unreleased]: https://github.com/achedon12/guestroll/compare/v0.7.0...develop
[0.7.0]: https://github.com/achedon12/guestroll/compare/v0.6.2...v0.7.0
[0.6.2]: https://github.com/achedon12/guestroll/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/achedon12/guestroll/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/achedon12/guestroll/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/achedon12/guestroll/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/achedon12/guestroll/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/achedon12/guestroll/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/achedon12/guestroll/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/achedon12/guestroll/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/achedon12/guestroll/releases/tag/v0.1.0
