package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// The same request as tests/unit/webhookFormat.test.ts in the Guestroll repo:
// secret "s3cret", sent at Date.UTC(2026, 9, 18, 12, 0, 30, 750). The
// signature is what Node's createHmac computes over "<timestamp>.<body>".
const (
	secret    = "s3cret"
	timestamp = "1792324830"
	body      = `{"format":1,"app":"Guestroll","kind":"photos_pending","title":"Fête d'été: 3 photos waiting","message":"Approve them.","url":"https://photos.example.com/admin/events/1","event":{"id":"1","name":"Fête d'été"},"data":{"pending":3},"sentAt":"2026-10-18T12:00:30.750Z"}`
	signature = "sha256=88f4bf0ea74ad388ff186460ded2f42972a9b742621a4e9396241a75a33a0b30"
)

var sentAt = time.Unix(1792324830, 750e6)

func headers(ts, sig string) http.Header {
	h := http.Header{}
	h.Set("Content-Type", "application/json")
	if ts != "" {
		h.Set("X-Guestroll-Timestamp", ts)
	}
	if sig != "" {
		h.Set("X-Guestroll-Signature-Timestamped", sig)
	}
	return h
}

// signWith signs like Guestroll does, for the cases that need a valid
// signature over another timestamp or with another secret.
func signWith(key, ts, b string) string {
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write([]byte(ts + "." + b))
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

func TestVerify(t *testing.T) {
	old := "1792324200" // 10.5 minutes before sentAt
	cases := []struct {
		name string
		body string
		h    http.Header
		now  time.Time
		want bool
	}{
		{"the Node.js test vector", body, headers(timestamp, signature), sentAt, true},
		{"received a little later", body, headers(timestamp, signature), sentAt.Add(4 * time.Minute), true},
		{"receiver's clock a little behind", body, headers(timestamp, signature), sentAt.Add(-4 * time.Minute), true},
		{"replayed after 5 minutes", body, headers(timestamp, signature), sentAt.Add(5*time.Minute + time.Second), false},
		{"timestamp too far ahead", body, headers(timestamp, signature), sentAt.Add(-6 * time.Minute), false},
		{"validly signed but old timestamp", body, headers(old, signWith(secret, old, body)), sentAt, false},
		{"changed body", strings.Replace(body, `"pending":3`, `"pending":4`, 1), headers(timestamp, signature), sentAt, false},
		{"timestamp header changed, signature kept", body, headers(old, signature), sentAt, false},
		{"wrong secret", body, headers(timestamp, signWith("other", timestamp, body)), sentAt, false},
		{"signature without its prefix", body, headers(timestamp, strings.TrimPrefix(signature, "sha256=")), sentAt, false},
		{"upper-case hex", body, headers(timestamp, "sha256="+strings.ToUpper(strings.TrimPrefix(signature, "sha256="))), sentAt, false},
		{"no signature", body, headers(timestamp, ""), sentAt, false},
		{"no timestamp", body, headers("", signWith(secret, "", body)), sentAt, false},
		{"signed non-numeric timestamp", body, headers("+1792324830", signWith(secret, "+1792324830", body)), sentAt, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := verify([]byte(c.body), c.h, secret, c.now); got != c.want {
				t.Errorf("verify = %v, want %v", got, c.want)
			}
		})
	}
}

func TestHandler(t *testing.T) {
	post := func(h http.Header, b string, now time.Time) (*httptest.ResponseRecorder, string) {
		var out bytes.Buffer
		req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(b))
		req.Header = h
		rec := httptest.NewRecorder()
		handler(secret, func() time.Time { return now }, &out).ServeHTTP(rec, req)
		return rec, out.String()
	}

	rec, out := post(headers(timestamp, signature), body, sentAt.Add(time.Second))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("valid request: status %d, want 204", rec.Code)
	}
	want := `kind=photos_pending title="Fête d'été: 3 photos waiting" url=https://photos.example.com/admin/events/1` + "\n"
	if out != want {
		t.Errorf("printed %q, want %q", out, want)
	}

	// The same request sent again later.
	if rec, out := post(headers(timestamp, signature), body, sentAt.Add(10*time.Minute)); rec.Code != http.StatusUnauthorized || out != "" {
		t.Errorf("replayed request: status %d, printed %q; want 401 and nothing", rec.Code, out)
	}
	if rec, out := post(headers(timestamp, signature), body+" ", sentAt); rec.Code != http.StatusUnauthorized || out != "" {
		t.Errorf("changed body: status %d, printed %q; want 401 and nothing", rec.Code, out)
	}
	if rec, _ := post(http.Header{}, body, sentAt); rec.Code != http.StatusUnauthorized {
		t.Errorf("unsigned request: status %d, want 401", rec.Code)
	}

	req := httptest.NewRequest(http.MethodGet, "/", nil)
	getRec := httptest.NewRecorder()
	handler(secret, time.Now, &bytes.Buffer{}).ServeHTTP(getRec, req)
	if getRec.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET: status %d, want 405", getRec.Code)
	}
}
