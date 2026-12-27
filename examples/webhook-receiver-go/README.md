# Guestroll webhook receiver (Go)

A small HTTP server that receives Guestroll's **JSON** webhooks, checks they
were signed with your secret less than 5 minutes ago, and prints each notice's
`kind`, `title` and `url`. Anything else gets `401`. Standard library only:
copy `main.go` and replace the `fmt.Fprintf` line with what you want done.

How the signature works is in
[Verifying a JSON webhook](../../docs/security.md#verifying-a-json-webhook).

## Run it

Go 1.22 or later:

```sh
GUESTROLL_WEBHOOK_SECRET='the secret set on the webhook' go run .
```

It listens on `:8080`; set `ADDR` (for example `ADDR=127.0.0.1:9000`) to
change it.

In Guestroll, **Admin → Settings → Notifications**: add a webhook of type
**JSON** with the receiver's URL (`http://<host>:8080/`) and the same secret,
then **Test**. The receiver prints something like:

```
kind=test title="Guestroll: test notification" url=https://photos.example.com/admin/settings/notifications#webhooks
```

A receiver on your own network (a private or loopback address) needs
`WEBHOOK_ALLOW_PRIVATE=true` on the Guestroll server, which refuses such
addresses otherwise. Put the receiver behind HTTPS when it's reached over the
internet: the signature proves who sent a request, it doesn't hide what's in it.

## What it refuses

- A missing or wrong `X-Guestroll-Signature-Timestamped` (wrong secret, a body
  or timestamp changed on the way): `401`.
- A request whose `X-Guestroll-Timestamp` is more than 5 minutes from the
  receiver's clock, either way, such as a captured request sent again later:
  `401`. Keep the receiver's clock in sync (NTP).
- Anything but `POST` (`405`), a body over 1 MB or invalid JSON (`400`).

## Tests

```sh
go test ./...
```

`main_test.go` checks `verify` against the signature Guestroll's own tests
compute (same secret, timestamp and body), plus replayed, old-timestamp,
changed-body and wrong-secret requests.
