// Package push sends Web Push notifications using only the standard
// library: payloads are encrypted per RFC 8291 (aes128gcm, RFC 8188) and
// requests are authenticated with VAPID (RFC 8292).
package push

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"crypto/hkdf"

	"github.com/pruthvipanchal/accretion/backend/internal/store"
)

var (
	// ErrGone means the subscription is no longer valid and should be deleted.
	ErrGone = errors.New("push: subscription gone")
	// ErrHostNotAllowed protects the server from being used to reach
	// arbitrary URLs (SSRF) through user-supplied endpoints.
	ErrHostNotAllowed = errors.New("push: endpoint host is not a known push service")

	b64 = base64.RawURLEncoding
)

// DefaultAllowedHosts are the push services of Chrome/Android, Firefox,
// Safari and Edge. Subdomains are allowed.
var DefaultAllowedHosts = []string{
	"fcm.googleapis.com",
	"android.googleapis.com",
	"push.services.mozilla.com",
	"push.apple.com",
	"notify.windows.com",
}

// MaxPayload keeps the encrypted body within the 4096-byte record limit.
const MaxPayload = 3800

const recordSize = 4096

// Options tune one delivery.
type Options struct {
	TTL     time.Duration // how long the push service may hold the message
	Urgency string        // very-low | low | normal | high
	Topic   string        // replaces an undelivered message with the same topic
}

// Sender delivers notifications on behalf of one VAPID identity.
type Sender struct {
	PublicKey    string // base64url, uncompressed P-256 point
	Subject      string // mailto: or https: contact for push services
	Client       *http.Client
	AllowedHosts []string
	Now          func() time.Time
	key          *ecdsa.PrivateKey
}

// GenerateVAPIDKeys returns a new base64url key pair.
func GenerateVAPIDKeys() (publicKey, privateKey string, err error) {
	k, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return "", "", err
	}
	return b64.EncodeToString(k.PublicKey().Bytes()), b64.EncodeToString(k.Bytes()), nil
}

// DeriveVAPIDKeys returns the key pair that belongs to a server secret, so a
// deployment gets Web Push without generating and storing keys. The same
// secret always yields the same pair, which keeps existing subscriptions
// valid across restarts; a different secret yields an unrelated pair.
func DeriveVAPIDKeys(secret []byte) (publicKey, privateKey string, err error) {
	if len(secret) < 32 {
		return "", "", errors.New("push: secret is too short to derive VAPID keys")
	}
	// A 32-byte candidate is a valid P-256 scalar unless it is zero or not
	// below the group order (odds about 2^-32); try the next counter then.
	for i := byte(0); i < 16; i++ {
		d, err := hkdf.Key(sha256.New, secret, []byte("accretion"), "vapid-p256/"+string(rune('a'+i)), 32)
		if err != nil {
			return "", "", err
		}
		k, err := ecdh.P256().NewPrivateKey(d)
		if err != nil {
			continue
		}
		return b64.EncodeToString(k.PublicKey().Bytes()), b64.EncodeToString(k.Bytes()), nil
	}
	return "", "", errors.New("push: could not derive VAPID keys")
}

// NewSender loads a VAPID key pair.
func NewSender(publicKey, privateKey, subject string) (*Sender, error) {
	d, err := b64.DecodeString(privateKey)
	if err != nil {
		return nil, fmt.Errorf("push: private key: %w", err)
	}
	ek, err := ecdh.P256().NewPrivateKey(d)
	if err != nil {
		return nil, fmt.Errorf("push: private key: %w", err)
	}
	pub := ek.PublicKey().Bytes()
	if b64.EncodeToString(pub) != publicKey {
		return nil, errors.New("push: VAPID public key does not match the private key")
	}
	if !strings.HasPrefix(subject, "mailto:") && !strings.HasPrefix(subject, "https://") {
		return nil, errors.New("push: VAPID subject must be a mailto: or https: URL")
	}
	key := &ecdsa.PrivateKey{
		PublicKey: ecdsa.PublicKey{Curve: elliptic.P256(), X: new(big.Int).SetBytes(pub[1:33]), Y: new(big.Int).SetBytes(pub[33:65])},
		D:         new(big.Int).SetBytes(d),
	}
	return &Sender{PublicKey: publicKey, Subject: subject, key: key, AllowedHosts: DefaultAllowedHosts,
		Client: &http.Client{Timeout: 15 * time.Second}}, nil
}

// CheckEndpoint validates a subscription endpoint URL.
func CheckEndpoint(endpoint string, allowed []string) (*url.URL, error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
		return nil, errors.New("push: endpoint must be an https URL")
	}
	host := strings.ToLower(u.Hostname())
	for _, a := range allowed {
		if host == a || strings.HasSuffix(host, "."+a) {
			return u, nil
		}
	}
	return nil, ErrHostNotAllowed
}

// Send encrypts payload for sub and posts it to the push service.
func (s *Sender) Send(ctx context.Context, sub store.PushSubscription, payload []byte, opt Options) error {
	if len(payload) > MaxPayload {
		return fmt.Errorf("push: payload larger than %d bytes", MaxPayload)
	}
	endpoint, err := CheckEndpoint(sub.Endpoint, s.AllowedHosts)
	if err != nil {
		return err
	}
	uaPublic, err := b64.DecodeString(strings.TrimRight(sub.P256dh, "="))
	if err != nil {
		return fmt.Errorf("push: p256dh: %w", err)
	}
	authSecret, err := b64.DecodeString(strings.TrimRight(sub.Auth, "="))
	if err != nil {
		return fmt.Errorf("push: auth: %w", err)
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return err
	}
	ephemeral, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return err
	}
	body, err := Encrypt(payload, uaPublic, authSecret, ephemeral, salt)
	if err != nil {
		return err
	}
	now := time.Now()
	if s.Now != nil {
		now = s.Now()
	}
	jwt, err := s.vapidJWT(endpoint.Scheme+"://"+endpoint.Host, now)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint.String(), bytes.NewReader(body))
	if err != nil {
		return err
	}
	ttl := opt.TTL
	if ttl <= 0 {
		ttl = 12 * time.Hour
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("TTL", strconv.Itoa(int(ttl.Seconds())))
	req.Header.Set("Authorization", "vapid t="+jwt+", k="+s.PublicKey)
	if opt.Urgency != "" {
		req.Header.Set("Urgency", opt.Urgency)
	}
	if opt.Topic != "" {
		req.Header.Set("Topic", opt.Topic)
	}
	resp, err := s.Client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	switch {
	case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone:
		return ErrGone
	case resp.StatusCode >= 300:
		return fmt.Errorf("push: service answered %s", resp.Status)
	}
	return nil
}

// vapidJWT signs an ES256 token for the push service origin.
func (s *Sender) vapidJWT(aud string, now time.Time) (string, error) {
	header := b64.EncodeToString([]byte(`{"typ":"JWT","alg":"ES256"}`))
	claims, err := json.Marshal(map[string]any{"aud": aud, "exp": now.Add(12 * time.Hour).Unix(), "sub": s.Subject})
	if err != nil {
		return "", err
	}
	unsigned := header + "." + b64.EncodeToString(claims)
	digest := sha256.Sum256([]byte(unsigned))
	r, sv, err := ecdsa.Sign(rand.Reader, s.key, digest[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	sv.FillBytes(sig[32:])
	return unsigned + "." + b64.EncodeToString(sig), nil
}

// Encrypt produces an RFC 8291 aes128gcm body (header + single record).
// The ephemeral key and salt are parameters so the RFC's test vector can be
// reproduced exactly; Send always uses fresh random values.
func Encrypt(plaintext, uaPublic, authSecret []byte, asPrivate *ecdh.PrivateKey, salt []byte) ([]byte, error) {
	if len(salt) != 16 {
		return nil, errors.New("push: salt must be 16 bytes")
	}
	if len(authSecret) != 16 {
		return nil, errors.New("push: auth secret must be 16 bytes")
	}
	uaKey, err := ecdh.P256().NewPublicKey(uaPublic)
	if err != nil {
		return nil, fmt.Errorf("push: p256dh: %w", err)
	}
	shared, err := asPrivate.ECDH(uaKey)
	if err != nil {
		return nil, err
	}
	asPublic := asPrivate.PublicKey().Bytes()

	// IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info" || 0x00 || ua_public || as_public, 32)
	prkKey, err := hkdf.Extract(sha256.New, shared, authSecret)
	if err != nil {
		return nil, err
	}
	keyInfo := "WebPush: info\x00" + string(uaPublic) + string(asPublic)
	ikm, err := hkdf.Expand(sha256.New, prkKey, keyInfo, 32)
	if err != nil {
		return nil, err
	}
	// CEK and nonce per RFC 8188.
	prk, err := hkdf.Extract(sha256.New, ikm, salt)
	if err != nil {
		return nil, err
	}
	cek, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		return nil, err
	}
	nonce, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	// Single final record: plaintext followed by the 0x02 delimiter.
	record := append(append([]byte(nil), plaintext...), 0x02)
	if len(record)+gcm.Overhead() > recordSize {
		return nil, errors.New("push: payload too large for one record")
	}
	header := make([]byte, 0, 21+len(asPublic))
	header = append(header, salt...)
	header = binary.BigEndian.AppendUint32(header, recordSize)
	header = append(header, byte(len(asPublic)))
	header = append(header, asPublic...)
	return gcm.Seal(header, nonce, record, nil), nil
}
