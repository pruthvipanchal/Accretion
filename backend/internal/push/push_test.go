package push

import (
	"context"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pruthvipanchal/accretion/backend/internal/store"
)

// Test vector from RFC 8291, Section 5 and Appendix A.
const (
	rfcPlaintext = "V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24"
	rfcASPrivate = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"
	rfcASPublic  = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"
	rfcUAPublic  = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
	rfcAuth      = "BTBZMqHH6r4Tts7J_aSIgg"
	rfcSalt      = "DGv6ra1nlYgDCS1FRnbzlw"
	rfcHeader    = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"
	rfcCipher    = "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ"
)

func mustB64(t *testing.T, s string) []byte {
	t.Helper()
	b, err := b64.DecodeString(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestEncryptMatchesRFC8291(t *testing.T) {
	as, err := ecdh.P256().NewPrivateKey(mustB64(t, rfcASPrivate))
	if err != nil {
		t.Fatal(err)
	}
	if got := b64.EncodeToString(as.PublicKey().Bytes()); got != rfcASPublic {
		t.Fatalf("derived as_public = %s", got)
	}
	body, err := Encrypt(mustB64(t, rfcPlaintext), mustB64(t, rfcUAPublic), mustB64(t, rfcAuth), as, mustB64(t, rfcSalt))
	if err != nil {
		t.Fatal(err)
	}
	header := mustB64(t, rfcHeader)
	if got := b64.EncodeToString(body[:len(header)]); got != rfcHeader {
		t.Fatalf("header = %s", got)
	}
	if got := b64.EncodeToString(body[len(header):]); got != rfcCipher {
		t.Fatalf("ciphertext = %s\nwant       %s", got, rfcCipher)
	}
}

func TestVAPIDAndSend(t *testing.T) {
	pub, priv, err := GenerateVAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	s, err := NewSender(pub, priv, "mailto:hello@accretion.app")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewSender(rfcASPublic, priv, "mailto:x@y.z"); err == nil {
		t.Fatal("mismatched key pair accepted")
	}

	// A browser-side subscription key pair.
	ua, _ := ecdh.P256().GenerateKey(rand.Reader)
	sub := store.PushSubscription{Endpoint: "", P256dh: b64.EncodeToString(ua.PublicKey().Bytes()), Auth: b64.EncodeToString([]byte("0123456789abcdef"))}

	var gotAuth, gotEnc string
	var bodyLen int
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth, gotEnc = r.Header.Get("Authorization"), r.Header.Get("Content-Encoding")
		b, _ := io.ReadAll(r.Body)
		bodyLen = len(b)
		if strings.HasSuffix(r.URL.Path, "/gone") {
			w.WriteHeader(http.StatusGone)
			return
		}
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()
	s.Client = srv.Client()
	s.AllowedHosts = []string{"127.0.0.1"}

	sub.Endpoint = srv.URL + "/push/abc"
	if err := s.Send(context.Background(), sub, []byte(`{"title":"Read"}`), Options{Urgency: "normal"}); err != nil {
		t.Fatal(err)
	}
	if gotEnc != "aes128gcm" || bodyLen != 86+len(`{"title":"Read"}`)+1+16 {
		t.Fatalf("encoding %q, body %d bytes", gotEnc, bodyLen)
	}
	// Verify the VAPID JWT signature with the public key.
	parts := strings.SplitN(strings.TrimPrefix(gotAuth, "vapid t="), ", k=", 2)
	if len(parts) != 2 || parts[1] != pub {
		t.Fatalf("authorization = %s", gotAuth)
	}
	segs := strings.Split(parts[0], ".")
	var claims map[string]any
	_ = json.Unmarshal(mustB64(t, segs[1]), &claims)
	if claims["aud"] != srv.URL || claims["sub"] != "mailto:hello@accretion.app" {
		t.Fatalf("claims = %v", claims)
	}
	raw := mustB64(t, pub)
	key := &ecdsa.PublicKey{Curve: elliptic.P256(), X: new(big.Int).SetBytes(raw[1:33]), Y: new(big.Int).SetBytes(raw[33:])}
	sig := mustB64(t, segs[2])
	digest := sha256.Sum256([]byte(segs[0] + "." + segs[1]))
	if !ecdsa.Verify(key, digest[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		t.Fatal("VAPID signature does not verify")
	}

	sub.Endpoint = srv.URL + "/push/gone"
	if err := s.Send(context.Background(), sub, []byte("x"), Options{}); !errors.Is(err, ErrGone) {
		t.Fatalf("gone: %v", err)
	}
}

func TestEndpointAllowList(t *testing.T) {
	for _, ok := range []string{"https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/Q1", "https://wns2-par02p.notify.windows.com/w/?token=1"} {
		if _, err := CheckEndpoint(ok, DefaultAllowedHosts); err != nil {
			t.Errorf("%s rejected: %v", ok, err)
		}
	}
	for _, bad := range []string{"http://fcm.googleapis.com/x", "https://169.254.169.254/latest/meta-data", "https://evil.com/fcm.googleapis.com", "https://fcm.googleapis.com.evil.com/x", "https://user@fcm.googleapis.com/x"} {
		if _, err := CheckEndpoint(bad, DefaultAllowedHosts); err == nil {
			t.Errorf("%s accepted", bad)
		}
	}
}

func TestDeriveVAPIDKeys(t *testing.T) {
	secret := []byte("a-server-secret-that-is-long-enough-1234")
	pub, priv, err := DeriveVAPIDKeys(secret)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewSender(pub, priv, "https://accretion.example"); err != nil {
		t.Fatalf("derived keys are not a usable pair: %v", err)
	}
	pub2, priv2, _ := DeriveVAPIDKeys(append([]byte(nil), secret...))
	if pub2 != pub || priv2 != priv {
		t.Error("the same secret derived different keys; subscriptions would break on restart")
	}
	other, _, _ := DeriveVAPIDKeys([]byte("another-server-secret-that-is-long-enough"))
	if other == pub {
		t.Error("different secrets derived the same keys")
	}
	if _, _, err := DeriveVAPIDKeys([]byte("short")); err == nil {
		t.Error("a short secret was accepted")
	}
}
