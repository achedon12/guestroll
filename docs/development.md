# Development

## Run locally

```bash
git clone https://github.com/achedon12/guestroll && cd guestroll
nvm use            # Node 22, see .nvmrc
npm ci
echo "ADMIN_PASSWORD=dev-password-123" > .env.local
npm run dev        # http://localhost:3000
```

[Anonymous statistics](security.md#anonymous-statistics) are off under
`npm run dev` (and in tests and scripts: anything but `NODE_ENV=production`),
unless `ANONYMOUS_STATS=true`. A production build you start yourself
(`npm run build && npm start`, the Docker image) has them on like any
instance: add `ANONYMOUS_STATS=false` to `.env.local` (or the container's
environment) so your test instances aren't counted. The Playwright suite
points every server it starts at an address that answers nothing.

Fill it with demo events and photos (through the public API, in another
terminal):

```bash
BASE_URL=http://localhost:3000 ADMIN_PASSWORD=dev-password-123 npm run seed:demo
```

To try the camera on a real phone, the page must be HTTPS. The quickest way is
a tunnel (`cloudflared tunnel --url http://localhost:3000`) or
`next dev --experimental-https` on your LAN.

To open the dev server from a phone on the same network
(`http://<your computer's address>:3000`), list that address in
`DEV_ALLOWED_ORIGINS` in `.env.local` and restart `npm run dev`: `next dev`
serves its scripts to localhost only, so without it the page loads but
nothing works (forms reload the page instead of sending).

```bash
echo "DEV_ALLOWED_ORIGINS=192.168.1.20" >> .env.local
```

Phones often switch to `https://` on their own, and the camera needs it anyway.
Serve the dev server over HTTPS with a certificate for that address, and point
`PUBLIC_URL` at it so QR codes and links use it too:

```bash
openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj "/CN=guestroll-dev" \
  -addext "subjectAltName=IP:192.168.1.20,DNS:localhost" \
  -keyout ~/.config/guestroll-dev-key.pem -out ~/.config/guestroll-dev-cert.pem
echo "PUBLIC_URL=https://192.168.1.20:3000" >> .env.local
npx next dev --hostname 0.0.0.0 --experimental-https \
  --experimental-https-key ~/.config/guestroll-dev-key.pem \
  --experimental-https-cert ~/.config/guestroll-dev-cert.pem
```

The phone warns once that the certificate is unknown: continue to the site.

## Checks

```bash
npm run lint
npm run typecheck      # generates Next's route types first
npm test               # unit + integration (Vitest)
npm run test:coverage  # the same, with a coverage report in coverage/
npm run build
npm run test:e2e       # functional tests on the production build (Playwright)
```

`npm run test:e2e` starts the production build on port 3210 with a temporary
data folder, so it never touches your data. Locally it uses your installed
Chrome; in CI, the Chromium installed by `npx playwright install`.

With `npm run dev` running, build into another folder: a build replaces files
under the dev server and breaks it. `GUESTROLL_BUILD_DIR` sets the folder for
both the build and the e2e server:

```bash
GUESTROLL_BUILD_DIR=.next-e2e npm run build
GUESTROLL_BUILD_DIR=.next-e2e npm run test:e2e
```

### Three layers of tests

| Layer | Where | What it runs against |
|---|---|---|
| Unit | `tests/unit/` | Pure modules: access policy, validation, rate limiter, QR rendering… |
| Integration | `tests/integration/` | Real SQLite in a temp folder, real images through sharp, real ZIPs, QR codes decoded by ZXing |
| Functional | `tests/e2e/api/` | The HTTP API of a running production build: guest and admin scenarios, security, quotas |
| Browser | `tests/e2e/browser/` | Real journeys: a guest on a phone, an admin on a desktop |

Unit-level files:

| File | What it locks |
|---|---|
| `policy.test.ts` | Every access rule: who sees which photo, in which size |
| `routeGuards.test.ts` | Every admin page and route checks the session; every guest mutation checks the origin |
| `qrScan.test.ts` | Every QR preset and shape is rendered and decoded with ZXing |
| `qr.test.ts` | Style parsing, escaping, logo excavation |
| `request.test.ts` | Client IP and origin rules, the streaming body cap |
| `rateLimit.test.ts`, `validation.test.ts`, `ids.test.ts`, `negotiate.test.ts`, `translate.test.ts` | The rest of the pure modules |

## Branches and CI

`develop` is the default branch, where pull requests land; `main` is
production. Every change on either branch runs:

| Workflow | What it does |
|---|---|
| Quality | Lint, types, production build |
| Tests | Vitest with coverage, then Playwright on a production build |
| Security | CodeQL (code and workflows) and `npm audit` on production dependencies, plus a weekly run |
| Docker image | Builds the image, runs it on a custom port and user, uploads a photo end to end, then **upgrades**: the latest release fills a data folder and the new image must start on it with every event and photo intact |
| Workflows | actionlint and zizmor on `.github/` |

**Publish to production** (manual) fast-forwards `main` to `develop` once
Quality and Tests passed there; **Align develop** carries anything that lands on
`main` back to `develop`. Tagging `main` with `vX.Y.Z` runs **Release**: the
multi-arch image on GHCR (and Docker Hub when its secrets are set) and a GitHub
release with generated notes. **Docs** builds the website and the wiki from
`docs/` (see below) when `develop` changes them and when a release is tagged.

## Upgrades

`tests/integration/upgrade.test.ts` rebuilds the database of every release from
the migrations it shipped, fills it the way that version did, and opens it with
today's code. When a release adds migrations, add it to `SHIPPED_MIGRATIONS`.
Never edit a migration once it's released: instances already applied it.

## Releasing

1. Move the **Unreleased** entries of `CHANGELOG.md` under a new
   `## [X.Y.Z] - date` heading, with an **Upgrading** list when something
   needs the admin's attention, and update the compare links at the bottom.
2. Bump `version` in `package.json`, push to `develop`, wait for the checks.
3. Run **Publish to production**, then tag `main` with `vX.Y.Z`.

The release notes are that changelog section (the release fails without
one), and the admin's update page shows it to everyone running an older
version.

## Documentation website

`docs/` is both the documentation read on GitHub and the source of the website
(VitePress) and of the wiki. Write Markdown there, nowhere else: the wiki is
regenerated by the **Docs** workflow, edits made on it are lost.

```bash
cd docs
npm install
npm run dev        # http://localhost:5173/guestroll/
```

`.github/scripts/build-docs.py` builds every release's docs (the latest at the
root, `develop` under `/next/` once it differs, older ones under `/vX.Y.Z/`),
with today's configuration and theme so they all share the version switcher.
`.github/scripts/build-wiki.py` does the same for the wiki, with a page per
release under `vX.Y.Z-Page`. Links to files outside `docs/` (like
`../SECURITY.md`) point at GitHub on the website.

The website's home page (`docs/index.md`) asks for the screenshots hero with
`hero.shots: true` (`theme/HomeHeroShots.vue`); the docs of older releases keep
their own image. Its pictures are under `docs/public/img/home/`: copies of the
app's screenshots, since older releases are built from their tag with today's
`docs/public/` and can't reach `src/`.

Housekeeping: Dependabot (grouped, one-week cooldown), stale issues, a welcome
message on first pull requests, a "merge conflict" label, and pull requests sent
back to draft when changes are requested.

## Screenshots of the home page

The app's home page (`src/app/page.tsx`) shows real screenshots, encoded once
as AVIF and WebP at the widths it asks for: the Docker image can't write
next/image's cache, so the optimizer would encode them on every request. Most
exist in both themes, and the page shows the one matching the visitor's. To
refresh them, seed an instance (above, with a few days of activity so the
dashboard's chart isn't a single bar), take the raw screenshots listed at the
top of `scripts/brand/home-shots.mjs` (2x or 3x, in English; the instance
started with `PUBLIC_URL=https://photos.example.com`, the gallery unlocked
before its shot), then:

```bash
node scripts/brand/home-shots.mjs <raw-dir>   # writes src/components/home/shots/
```

The website's home page (`docs/index.md`) has its own: the guest page, the
contact sheet, the QR code designer and the dashboard's figures, under
`docs/public/img/` in both themes. `capture-screenshots.mjs` takes them, with
the README's, from a production build seeded with `npm run seed:demo`. Use a
fresh data folder and any free port; the account's email is given to the owner
on the first run (until then it signs in with the password alone), and
`DATA_DIR` lets the script spread the demo's uploads over the last days for the
chart:

```bash
npm run build
PORT=3317 DATA_DIR=/tmp/shots-data PUBLIC_URL=https://photos.example.com \
  ADMIN_PASSWORD=dev-password-123 SECURE_COOKIES=false ANONYMOUS_STATS=false npm start
BASE_URL=http://localhost:3317 ADMIN_PASSWORD=dev-password-123 npm run seed:demo
DATA_DIR=/tmp/shots-data node scripts/brand/capture-screenshots.mjs \
  http://localhost:3317 host@example.com dev-password-123 /tmp/shots-raw
node scripts/brand/site-shots.mjs /tmp/shots-raw     # writes docs/public/img/
npm run screenshots -- /tmp/shots-raw docs/assets/screenshots   # the README's
```

`npm run screenshots` writes only the pictures the README and
`docs/docker-hub.md` show: `hero.png`, `guest.png`, `guest-dark.png`,
`guest-phone.png`, `moderation.png`, `share.png` and `wall.png`. To show another
screen there, add it to `scripts/brand/compose-screenshots.mjs` too.

Look at every picture before committing it: the right screen, nothing cut, no
error message, and `photos.example.com` wherever the guest link shows.

## Database changes

Edit `src/lib/db/schema.ts`, then:

```bash
npm run db:generate -- --name short_description
```

Commit the generated folder under `drizzle/`. Migrations run automatically on
startup. Never edit a migration that has been released.

## Renaming or removing a setting

Environment variables are covered by the [stability promise](stability.md):
within a major version, a variable is never renamed or removed outright. Read
the new name in `src/lib/config.ts`, then list the old one in
`src/lib/deprecatedEnv.ts`:

```ts
export const DEPRECATED_VARIABLES = [
  { name: "OLD_NAME", replacement: "NEW_NAME", since: "1.2.0" },
];
```

The old name keeps working as an alias while the new one is unset, and every
start logs a `[config]` warning naming the replacement and the major version
that removes it. A variable going away without a replacement gets a `hint`
instead. Say so in the CHANGELOG's **Upgrading** section and in
[Configuration](configuration.md); the entry is deleted, and the old name
stops working, in the next major version only.

## Conventions

- TypeScript strict, ESM, the `@/` alias for `src/`.
- Access rules go in `lib/policy.ts` with a test. Routes stay thin.
- UI text goes in `lib/i18n/messages.ts`, in all five languages.
- Colors only through the tokens in `globals.css` (`bg-surface`,
  `text-ink-muted`…), so both themes keep working.
- Comments explain *why*, not *what*.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org).

The visual direction is described in [design-prompt.md](design-prompt.md):
read it before changing the interface.
