# Security policy

Guestroll stores other people's photos, so security reports are taken seriously.

## Reporting a vulnerability

**Please don't open a public issue.** Use GitHub's
[private vulnerability reporting](https://github.com/achedon12/guestroll/security/advisories/new)
instead. Include the version, a description of the impact, and the steps to reproduce.

You'll get an acknowledgement within 72 hours. Fixes ship as a patch release, and
reporters are credited in the advisory unless they prefer otherwise.

What to expect after that, as targets for a project run in spare time rather
than guarantees:

| Step | Target |
|---|---|
| Acknowledgement | 72 hours |
| First assessment (confirmed or not, severity) | 7 days |
| Fix released, critical or high severity | 14 days |
| Fix released, medium or low severity | the next release, within 90 days |

You'll be kept informed at each step, and the advisory is published once the
fix is out.

## Supported versions

| Version | Security fixes |
|---|---|
| Latest 1.x minor (e.g. 1.2 once it is out) | Yes, as a patch release (1.2.1) |
| Older 1.x minors | No: update to the latest minor, which never breaks what the [stability promise](docs/stability.md) covers |
| 0.x | No, from the release of 1.0.0 on: update to 1.x, which upgrades any 0.x instance on its own |

Only the latest minor release receives security fixes. Updating within 1.x is
meant to be safe without reading the code: see the
[stability promise](docs/stability.md).

## Scope

In scope: anything that lets someone read, download, modify or delete photos or
events they shouldn't, bypass the admin login or an event access code, or take
the instance down with little effort.

Out of scope: attacks that need the admin password or shell access to the host,
and missing hardening on deployments that ignore [docs/security.md](docs/security.md)
(for example, serving over plain HTTP).

The threat model and every protection in place are documented in
[docs/security.md](docs/security.md).
