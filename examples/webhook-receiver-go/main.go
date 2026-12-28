// A minimal receiver for Guestroll's JSON webhooks: it checks the timestamped
// signature, refuses anything else with 401, and prints the notice.
//
//	GUESTROLL_WEBHOOK_SECRET=... go run .
//
// Standard library only. See README.md and docs/security.md.
package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"
)

// How far the X-Guestroll-Timestamp header may be from this machine's clock,
// either way: a captured request sent again later falls outside it.
const window = 5 * time.Minute

// Guestroll's bodies are a few kilobytes: anything much larger isn't one.
const maxBody = 1 << 20

// verify reports whether a request was signed with secret less than window
// ago. rawBody must be the bytes received, before any JSON parsing.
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
	return age <= window && age >= -window
}

// notice is the part of the body this example prints; the body has more
// (format, app, message, event, data, sentAt) and may gain fields: unknown
// ones are ignored.
type notice struct {
	Kind  string `json:"kind"`
	Title string `json:"title"`
	URL   string `json:"url"`
}

func handler(secret string, now func() time.Time, out io.Writer) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", http.MethodPost)
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
		if err != nil {
			http.Error(w, "body too large or unreadable", http.StatusBadRequest)
			return
		}
		if !verify(body, r.Header, secret, now()) {
			http.Error(w, "invalid or expired signature", http.StatusUnauthorized)
			return
		}
		var n notice
		if err := json.Unmarshal(body, &n); err != nil {
			http.Error(w, "invalid JSON", http.StatusBadRequest)
			return
		}
		fmt.Fprintf(out, "kind=%s title=%q url=%s\n", n.Kind, n.Title, n.URL)
		w.WriteHeader(http.StatusNoContent)
	}
}

func main() {
	secret := os.Getenv("GUESTROLL_WEBHOOK_SECRET")
	if secret == "" {
		log.Fatal("set GUESTROLL_WEBHOOK_SECRET to the secret of the webhook in Guestroll")
	}
	addr := os.Getenv("ADDR")
	if addr == "" {
		addr = ":8080"
	}
	http.Handle("/", handler(secret, time.Now, os.Stdout))
	server := &http.Server{Addr: addr, ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 30 * time.Second}
	log.Printf("listening on %s", addr)
	log.Fatal(server.ListenAndServe())
}
