# Stability promise

From 1.0.0 on, Guestroll follows [Semantic Versioning](https://semver.org/)
for everything listed on this page. Whoever runs an instance can update within
a major version (`1.x`) without reading the code: if a release would break
something below, it is a new major version (`2.0.0`), not a minor or a patch.

This page is the contract. What it doesn't list is not covered, and may change
in any release (see [Not covered](#not-covered)).

## The rules

- **No breaking change without a major version.** A minor release (`1.1.0`)
  adds things; a patch release (`1.0.1`) fixes things. Neither removes or
  renames a covered item, changes its default in a way that changes what an
  existing instance does, or refuses a value that used to be accepted.
- **Deprecation before removal.** A covered item that is going away is first
  deprecated, for at least one minor release: it keeps working, the
  [CHANGELOG](../CHANGELOG.md) says so under **Upgrading**, and, for an
  environment variable, the server logs a `[config]` warning at every start
  that names the replacement. It is removed only in the next major version.
- **Renamed variables keep their old name** as an alias during the
  deprecation: the old name is read when the new one is unset, with the
  warning above. When both are set, the new one wins and the warning says the
  old one is ignored.
- **Upgrades from any 0.x release.** An instance on any release since 0.1.0
  can go straight to the latest 1.x: the database migrations run on their own
  at start, in order, from wherever the instance stopped. Every release is
  tested that way, starting on the data of each earlier release
  (`tests/integration/upgrade.test.ts`, see
  [Development](development.md#upgrades)). Take a backup first all the same.
- **No downgrades.** Going back to an older version is not supported: an
  older release doesn't know the newer migrations. Restore the backup taken
  before the upgrade instead.
- **Security comes first.** A fix for a vulnerability may change a covered
  behaviour in a patch release when there is no other way; the CHANGELOG then
  says so under **Security** and **Upgrading**. Supported versions are in
  [SECURITY.md](../SECURITY.md).

## What is covered

### Environment variables

Every variable listed in [Configuration](configuration.md): its name, what it
does, its default and the values it accepts. That includes the ones read by
the container and `docker-compose.yml` (`PORT`, `HOSTNAME`, `PUID`, `PGID`,
`DATA_PATH`, `HOST_PORT`, `HOST_BIND`, `GUESTROLL_IMAGE`, `CONTAINER_NAME`,
`KEEP_ALIVE_TIMEOUT`, `TZ`) and the updater's (`UPDATER_TOKEN`,
`UPDATER_CONTAINER`, `UPDATER_PORT`).

The rule for invalid values is covered too: a value that a variable refuses
stops the server at start with a `[config]` line naming it. Switches accept
`true`/`false`, `1`/`0`, `yes`/`no` and `on`/`off`, in any case, and nothing
else.

Two variables are deliberate exceptions, and stay so within 1.x: an invalid
`HOME_PAGE` shows the showcase page and an invalid `ADMIN_EMAIL` is ignored as
if unset, each with a `[config]` warning instead of stopping the server.
`HOME_PAGE` only changes what the root address looks like, and must not take
every guest's page down with it; `ADMIN_EMAIL` was only where alerts went
before it became a sign-in address, and instances ran with values that are
not addresses.

Some names look alike without meaning the same thing. They are kept as they
are, because renaming them would break existing `.env` files:

- `*_ALLOW_PRIVATE` (`WEBHOOK_ALLOW_PRIVATE`, `CLOUD_ALLOW_PRIVATE`) is one
  switch, off by default, for features that send to addresses an owner
  types in: every private, loopback and link-local address at once.
  `LIBRARY_ALLOW_LAN` and `LIBRARY_ALLOW_LOOPBACK` are two switches for the
  photo library sync, whose servers (Immich, Nextcloud) usually live on the
  local network: the LAN is on by default, the machine itself is not, and
  link-local addresses stay refused whatever they say.
- `UPDATE_CHECK` is the instance asking GitHub whether a release is out;
  `UPDATER_*` configures the optional updater container that installs it.
- `ANONYMOUS_STATS` turns the statistics on or off; `STATS_URL` is only where
  they go.

Not covered: variables that are not in Configuration. `GUESTROLL_DEPLOY` is
set by the official image for the anonymous statistics, `GUESTROLL_BUILD_DIR`,
`BASE_URL` and `CHROME_PATH` are for development and scripts, and
`UPDATER_ALLOW_LOCAL_IMAGE` is for the updater's tests.

### Public addresses

The addresses guests, emails and other software rely on keep working, because
some of them are printed on paper weeks before the event:

| Address | Who uses it |
|---|---|
| `/e/:slug`, with `?at=<place id>` | The QR codes, printed on table cards and posters |
| `/e/:slug/booth?key=<key>` | The photo booth's link |
| `/g/:token` | Gallery links and the souvenir album, sent by email |
| `/unsubscribe/:token` | The unsubscribe link in guests' emails |
| `/admin/invite/:token`, `/admin/confirm-email/:token` | Invitation and email confirmation links |
| `/admin` | The admin's entry point |
| `/admin/events/:id/wall` | The live wall, bookmarked on the event's TV or projector (signed in) |
| `/admin/events/:id/poster`, with `?spot=<place id>` | The printable table card, bookmarked or printed again (signed in) |
| `/api/admin/oidc/callback` | The redirect URL registered at the [single sign-on](configuration.md#single-sign-on) provider |

What the pages behind these addresses look like is not covered (see below).

### HTTP API

The [HTTP API](api.md) is the one the interface uses, made for it, not an
integration API. Only these routes are covered:

| Route | Contract |
|---|---|
| `GET /api/health` | `200 {"status":"ok"}`, `503` when the database can't be read. The image's `HEALTHCHECK` uses it. |
| `GET /api/metrics` | Prometheus text format behind `Authorization: Bearer <METRICS_TOKEN>`, `404` without it. The metric names (`guestroll_*`) and their labels: a metric may be added, not renamed or removed. |
| `GET /api/admin/backup?download=1` | The backup ZIP, with an owner's session, for scripted backups (see [Deployment](deployment.md#backups)). |

Every other route under `/api` is **internal**: it may change in any release,
along with the interface that calls it. The error format (`{ "error": "<code>" }`)
and the codes in the API page's first table are covered for the three routes
above only.

### Data folder

- **Layout.** Everything lives in `DATA_DIR` (`/data` in Docker): the SQLite
  database `guestroll.db` (with its `-wal` and `-shm` files), `faces.db` (the
  face descriptions of *Find my photos*, only when it is on), `uploads/` (photos,
  logos, voice notes, photo books; empty with `STORAGE_DRIVER=s3`),
  `.session-secret` (when `SESSION_SECRET` isn't set) and `backups/` (the
  scheduled backups, unless `BACKUP_DIR` points elsewhere). A 1.x release
  reads the folder any earlier release wrote.
- **The database schema changes only through migrations** that run on their
  own at start (`drizzle/`), upstream's only: a database a fork migrated on
  its own is not covered. Its tables and columns are not an interface:
  tools that read or write the database directly may break in any release.
- **Backups.** A backup made by Admin → Settings → Data, by the schedule or by
  `GET /api/admin/backup?download=1` is a ZIP with `manifest.json`,
  `guestroll.db`, `uploads/` and, when generated, `session-secret`. Any 1.x
  release restores a backup made by the same or an earlier release, 0.x
  included, and the database it holds is migrated on the way. A backup made
  by a newer release is refused before anything changes: update first, then
  restore. `faces.db` is
  left out on purpose: after a restore, the hosts index faces again.
- **Storage.** A bucket written by `STORAGE_DRIVER=s3` keeps its key layout
  (`<S3_PREFIX>/<event id>/…`); moving between `local` and `s3` stays a backup
  and a restore.

### Docker image

- **Names.** `ghcr.io/achedon12/guestroll` and `achedon12/guestroll` on Docker
  Hub, with the same tags.
- **Tags.** `X.Y.Z` (an exact release, never moved), `X.Y` (the newest patch
  of that minor), `X` (the newest release of that major) and `latest` (the
  newest release). From 1.0.0, `1` follows the 1.x releases and `0` stays on
  the last 0.x release for good.
- **Architectures.** `linux/amd64` and `linux/arm64`. Dropping one is a major
  change.
- **Runtime.** The data volume at `/data`, the port given by `PORT` (`3000`),
  the `HEALTHCHECK` on `/api/health`, and the `PUID`/`PGID` entrypoint that
  hands `/data` to that user.

### Webhooks

The JSON webhook (see [Admin guide](admin-guide.md#notifications-owners)):

- a `POST` with a JSON body `{ format, app, kind, title, message, url, event, data, sentAt }`;
  fields may be added, none removed or renamed; `format` is `1` and only
  changes with a major version;
- the `kind` values: `event_ended`, `souvenir_published`, `photos_pending`,
  `guestbook_message`, `failed_logins`, `storage`, `backup_failed`,
  `library_sync_failed`, `update_available` and `test`; kinds may be added,
  so ignore the ones you don't know;
- with a secret, the `X-Guestroll-Signature: sha256=<hex>` header, an HMAC-SHA256
  of the exact body with that secret, and the `X-Guestroll-Timestamp` and
  `X-Guestroll-Signature-Timestamped` headers, an HMAC-SHA256 of
  `<timestamp>.<body>` (see
  [Verifying a JSON webhook](security.md#verifying-a-json-webhook)).

`title` and `message` are text for people, in the instance's language: their
wording is not covered. The ntfy, Discord and Slack formats follow those
services and are not covered either.

### Capture component

The contract for [replacing the capture component](customization.md#replace-the-capture-component):
`CaptureProps` in `src/components/capture/types.ts` (`onFiles`, `disabled`,
`remaining`, `event`), the registry in `src/components/capture/registry.ts`,
and the helpers it documents (`useFileInput`, `ShutterButton`). Props may be
added, as optional ones; none are removed or change meaning within 1.x. Files
handed to `onFiles()` keep being compressed, filtered, framed and uploaded by
the host component. The rest of the code is not an extension point.

A new capture mode needs no database migration (the column is plain text).
A fork that adds migrations of its own is outside the promise: upstream's
migrations are numbered in one sequence, and a fork's would collide with the
next release's (see [Customization](customization.md#forks-and-database-migrations)).

### Anonymous statistics

What the [anonymous statistics](security.md#anonymous-statistics) send: the
fields listed there and nothing else, at most once a day. A new field is
announced in the CHANGELOG and shown again to owners before it is sent, as
0.10.0 did. The off switches stay: `ANONYMOUS_STATS=false`, the switch in
Admin → Settings → System, and an owner's "off" kept across upgrades. Never
in a public demo.

## Not covered

These may change in any release, minor or patch:

- **The interface**: layout, screens, colors, the order of things, what the
  admin, the guest page, the wall, the poster and the booth look like.
- **Texts**: every sentence of the interface, emails and notifications, in
  every language. Translations improve all the time.
- **Internal routes**: every `/api` route not listed above, and every page
  address not listed above (other admin pages, `?tab=` parameters…).
- **The database schema** and the files' internal formats, beyond the
  automatic migrations and the backup ZIP described above.
- **The source code**: modules, function names, React components (except the
  capture component's contract), npm scripts, the test suite.
- **Logs**: the wording of log lines, except the `[config]` prefix of setting
  errors and warnings.
- **Performance and resource use**: memory, CPU, image size. Big changes are
  noted in the CHANGELOG.
- **Third-party services' formats**: what ntfy, Discord, Slack, Immich,
  Nextcloud or an analytics tool receive follows those services.
- **Features marked experimental** in the CHANGELOG or the docs, if any.
