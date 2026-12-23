package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/mail"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/pruthvipanchal/accretion/backend/internal/ids"
	"github.com/pruthvipanchal/accretion/backend/internal/store"
)

// Errors surfaced to API clients.
var (
	ErrInvalidEmail       = errors.New("enter a valid email address")
	ErrWeakPassword       = errors.New("password must be 8-128 characters")
	ErrEmailTaken         = errors.New("an account with this email already exists")
	ErrInvalidCredentials = errors.New("incorrect email or password")
	ErrInvalidTimezone    = errors.New("unknown timezone")
	ErrSessionExpired     = errors.New("session expired, please sign in again")
	ErrInvalidNextToken   = errors.New("nextToken must be 32 random bytes in unpadded base64url")
)

// Session is what a successful sign-in returns.
type Session struct {
	AccessToken  string     `json:"accessToken"`
	ExpiresIn    int        `json:"expiresIn"`
	RefreshToken string     `json:"refreshToken"`
	User         store.User `json:"user"`
}

// Service implements registration, login and session rotation.
type Service struct {
	Store      store.Store
	Signer     *Signer
	Hasher     Hasher
	AccessTTL  time.Duration
	RefreshTTL time.Duration
	Now        func() time.Time

	dummyOnce sync.Once
	dummy     string
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now().UTC()
	}
	return time.Now().UTC()
}

func (s *Service) accessTTL() time.Duration {
	if s.AccessTTL > 0 {
		return s.AccessTTL
	}
	return 15 * time.Minute
}

func (s *Service) refreshTTL() time.Duration {
	if s.RefreshTTL > 0 {
		return s.RefreshTTL
	}
	return 60 * 24 * time.Hour
}

// NormalizeEmail trims and lower-cases an address after validating it.
func NormalizeEmail(email string) (string, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	if len(email) > 254 {
		return "", ErrInvalidEmail
	}
	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Address != email || !strings.Contains(email[strings.LastIndex(email, "@")+1:], ".") {
		return "", ErrInvalidEmail
	}
	return email, nil
}

// ValidTimezone reports whether tz is a loadable IANA zone.
func ValidTimezone(tz string) bool {
	if tz == "" || len(tz) > 64 {
		return false
	}
	_, err := time.LoadLocation(tz)
	return err == nil
}

// RegisterInput is the sign-up form.
type RegisterInput struct {
	Email       string
	Password    string
	DisplayName string
	Timezone    string
	WeekStart   int
	UserAgent   string
}

// Register creates an account and signs it in.
func (s *Service) Register(ctx context.Context, in RegisterInput) (Session, error) {
	email, err := NormalizeEmail(in.Email)
	if err != nil {
		return Session{}, err
	}
	if n := utf8.RuneCountInString(in.Password); n < 8 || n > 128 {
		return Session{}, ErrWeakPassword
	}
	tz := strings.TrimSpace(in.Timezone)
	if tz == "" {
		tz = "UTC"
	}
	if !ValidTimezone(tz) {
		return Session{}, ErrInvalidTimezone
	}
	if in.WeekStart != 0 {
		in.WeekStart = 1
	}
	name := strings.TrimSpace(in.DisplayName)
	if utf8.RuneCountInString(name) > 60 {
		name = string([]rune(name)[:60])
	}
	hash, err := s.Hasher.Hash(in.Password)
	if err != nil {
		return Session{}, err
	}
	now := s.now()
	u := store.User{ID: ids.New(), Email: email, PasswordHash: hash, DisplayName: name, Timezone: tz, WeekStart: in.WeekStart, CreatedAt: now, UpdatedAt: now}
	if err := s.Store.CreateUser(ctx, u); err != nil {
		if errors.Is(err, store.ErrConflict) {
			return Session{}, ErrEmailTaken
		}
		return Session{}, err
	}
	return s.startSession(ctx, u, ids.New(), in.UserAgent)
}

// Login verifies credentials and starts a new token family.
func (s *Service) Login(ctx context.Context, email, password, userAgent string) (Session, error) {
	u, err := s.Store.UserByEmail(ctx, strings.TrimSpace(email))
	if errors.Is(err, store.ErrNotFound) {
		// Burn the same CPU as a real check so response time does not
		// reveal which emails have accounts.
		s.dummyOnce.Do(func() { s.dummy, _ = s.Hasher.Hash("accretion-dummy-password") })
		_, _, _ = s.Hasher.Verify(password, s.dummy)
		return Session{}, ErrInvalidCredentials
	}
	if err != nil {
		return Session{}, err
	}
	ok, _, err := s.Hasher.Verify(password, u.PasswordHash)
	if err != nil || !ok {
		return Session{}, ErrInvalidCredentials
	}
	return s.startSession(ctx, u, ids.New(), userAgent)
}

// Refresh rotates a refresh token and issues a fresh access token. A client
// may choose the next token itself. It writes that down before asking, so
// when the answer gets lost it can send the same request again, which a
// thief holding only the old token cannot.
func (s *Service) Refresh(ctx context.Context, refreshToken, nextToken, userAgent string) (Session, error) {
	now := s.now()
	raw, hash := nextToken, hashToken(nextToken)
	if nextToken == "" {
		var err error
		if raw, hash, err = newRefreshSecret(); err != nil {
			return Session{}, err
		}
	} else if b, err := base64.RawURLEncoding.Strict().DecodeString(nextToken); err != nil || len(b) != refreshSecretLen {
		return Session{}, ErrInvalidNextToken
	}
	next := store.RefreshToken{ID: ids.New(), Hash: hash, ExpiresAt: now.Add(s.refreshTTL()), CreatedAt: now, UserAgent: truncate(userAgent, 200)}
	rotated, err := s.Store.RotateRefreshToken(ctx, hashToken(refreshToken), next, now)
	switch {
	case errors.Is(err, store.ErrNotFound), errors.Is(err, store.ErrTokenInactive), errors.Is(err, store.ErrTokenReused):
		return Session{}, ErrSessionExpired
	case err != nil:
		return Session{}, err
	}
	u, err := s.Store.UserByID(ctx, rotated.UserID)
	if err != nil {
		return Session{}, ErrSessionExpired
	}
	access, err := s.Signer.Sign(u.ID, now, s.accessTTL())
	if err != nil {
		return Session{}, err
	}
	return Session{AccessToken: access, ExpiresIn: int(s.accessTTL().Seconds()), RefreshToken: raw, User: u}, nil
}

// Logout revokes every token descended from the presented one.
func (s *Service) Logout(ctx context.Context, refreshToken string) error {
	err := s.Store.RevokeRefreshFamily(ctx, hashToken(refreshToken), s.now())
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	return err
}

// Authenticate validates an access token and returns the user id.
func (s *Service) Authenticate(token string) (string, error) {
	c, err := s.Signer.Verify(token, s.now())
	if err != nil {
		return "", err
	}
	return c.Subject, nil
}

func (s *Service) startSession(ctx context.Context, u store.User, family, userAgent string) (Session, error) {
	now := s.now()
	raw, hash, err := newRefreshSecret()
	if err != nil {
		return Session{}, err
	}
	t := store.RefreshToken{ID: ids.New(), UserID: u.ID, FamilyID: family, Hash: hash, ExpiresAt: now.Add(s.refreshTTL()), CreatedAt: now, UserAgent: truncate(userAgent, 200)}
	if err := s.Store.CreateRefreshToken(ctx, t); err != nil {
		return Session{}, err
	}
	access, err := s.Signer.Sign(u.ID, now, s.accessTTL())
	if err != nil {
		return Session{}, err
	}
	return Session{AccessToken: access, ExpiresIn: int(s.accessTTL().Seconds()), RefreshToken: raw, User: u}, nil
}

const refreshSecretLen = 32

func newRefreshSecret() (string, []byte, error) {
	b := make([]byte, refreshSecretLen)
	if _, err := rand.Read(b); err != nil {
		return "", nil, err
	}
	raw := base64.RawURLEncoding.EncodeToString(b)
	return raw, hashToken(raw), nil
}

func hashToken(raw string) []byte {
	sum := sha256.Sum256([]byte(raw))
	return sum[:]
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
