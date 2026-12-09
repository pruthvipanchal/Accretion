// Package auth implements accounts and sessions: PBKDF2 password hashing,
// short-lived HS256 access tokens, and rotating refresh tokens with reuse
// detection. Everything is standard library.
package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// ErrInvalidToken covers every malformed, forged or expired token.
var ErrInvalidToken = errors.New("invalid or expired token")

// Claims are the access-token claims Accretion uses.
type Claims struct {
	Subject   string `json:"sub"`
	Issuer    string `json:"iss"`
	Audience  string `json:"aud"`
	IssuedAt  int64  `json:"iat"`
	ExpiresAt int64  `json:"exp"`
	ID        string `json:"jti,omitempty"`
}

var (
	b64        = base64.RawURLEncoding
	jwtHeader  = b64.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))
	issuer     = "accretion"
	audience   = "accretion-api"
	clockSkew  = 30 * time.Second
	minKeySize = 32
)

// Signer issues and verifies HS256 JWTs.
type Signer struct{ key []byte }

// NewSigner requires a secret of at least 32 bytes.
func NewSigner(secret []byte) (*Signer, error) {
	if len(secret) < minKeySize {
		return nil, errors.New("auth: JWT secret must be at least 32 bytes")
	}
	return &Signer{key: append([]byte(nil), secret...)}, nil
}

func (s *Signer) mac(msg string) []byte {
	m := hmac.New(sha256.New, s.key)
	m.Write([]byte(msg))
	return m.Sum(nil)
}

// Sign issues a token for subject valid for ttl.
func (s *Signer) Sign(subject string, now time.Time, ttl time.Duration) (string, error) {
	c := Claims{Subject: subject, Issuer: issuer, Audience: audience, IssuedAt: now.Unix(), ExpiresAt: now.Add(ttl).Unix()}
	payload, err := json.Marshal(c)
	if err != nil {
		return "", err
	}
	unsigned := jwtHeader + "." + b64.EncodeToString(payload)
	return unsigned + "." + b64.EncodeToString(s.mac(unsigned)), nil
}

// Verify checks signature, algorithm, issuer, audience and expiry.
func (s *Signer) Verify(token string, now time.Time) (Claims, error) {
	var c Claims
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return c, ErrInvalidToken
	}
	// Pin the header byte-for-byte: this rules out "alg":"none" and
	// algorithm-confusion attacks without parsing attacker JSON.
	if subtle.ConstantTimeCompare([]byte(parts[0]), []byte(jwtHeader)) != 1 {
		return c, ErrInvalidToken
	}
	sig, err := b64.DecodeString(parts[2])
	if err != nil || !hmac.Equal(sig, s.mac(parts[0]+"."+parts[1])) {
		return c, ErrInvalidToken
	}
	payload, err := b64.DecodeString(parts[1])
	if err != nil || json.Unmarshal(payload, &c) != nil {
		return c, ErrInvalidToken
	}
	if c.Issuer != issuer || c.Audience != audience || c.Subject == "" {
		return c, ErrInvalidToken
	}
	if now.Add(-clockSkew).Unix() >= c.ExpiresAt || now.Add(clockSkew).Unix() < c.IssuedAt {
		return c, ErrInvalidToken
	}
	return c, nil
}
