package auth

import (
	"context"
	"encoding/base64"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/ids"
	"github.com/pruthvipanchal/accretion/backend/internal/store/memstore"
)

var secret = []byte("0123456789abcdef0123456789abcdef")

func TestJWT(t *testing.T) {
	s, err := NewSigner(secret)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Unix(1_800_000_000, 0)
	tok, err := s.Sign("user-1", now, 15*time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	c, err := s.Verify(tok, now.Add(time.Minute))
	if err != nil || c.Subject != "user-1" {
		t.Fatalf("verify = %+v %v", c, err)
	}
	if _, err := s.Verify(tok, now.Add(16*time.Minute)); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("expired token accepted: %v", err)
	}
	parts := strings.Split(tok, ".")
	// Tampered payload.
	forged := parts[0] + "." + base64.RawURLEncoding.EncodeToString([]byte(`{"sub":"admin","iss":"accretion","aud":"accretion-api","iat":1800000000,"exp":1900000000}`)) + "." + parts[2]
	if _, err := s.Verify(forged, now); err == nil {
		t.Fatal("forged payload accepted")
	}
	// alg=none.
	none := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"none","typ":"JWT"}`)) + "." + parts[1] + "."
	if _, err := s.Verify(none, now); err == nil {
		t.Fatal("alg=none accepted")
	}
	other, _ := NewSigner([]byte("another-secret-another-secret-123"))
	if _, err := other.Verify(tok, now); err == nil {
		t.Fatal("token verified with wrong key")
	}
	if _, err := NewSigner([]byte("short")); err == nil {
		t.Fatal("short secret accepted")
	}
}

func TestPassword(t *testing.T) {
	h := Hasher{Iterations: 1000}
	enc, err := h.Hash("correct horse battery staple")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(enc, "pbkdf2-sha256$1000$") {
		t.Fatalf("format = %s", enc)
	}
	if ok, rehash, err := h.Verify("correct horse battery staple", enc); !ok || rehash || err != nil {
		t.Fatalf("verify = %v %v %v", ok, rehash, err)
	}
	if ok, _, _ := h.Verify("wrong", enc); ok {
		t.Fatal("wrong password accepted")
	}
	if _, rehash, _ := (Hasher{Iterations: 2000}).Verify("correct horse battery staple", enc); !rehash {
		t.Fatal("cheaper hash should ask for rehash")
	}
	if _, _, err := h.Verify("x", "md5$abc"); err == nil {
		t.Fatal("malformed hash accepted")
	}
	other, _ := h.Hash("correct horse battery staple")
	if other == enc {
		t.Fatal("salt not random")
	}
}

func newService(now *time.Time) *Service {
	signer, _ := NewSigner(secret)
	return &Service{Store: memstore.New(), Signer: signer, Hasher: Hasher{Iterations: 1000}, Now: func() time.Time { return *now }}
}

func TestServiceFlow(t *testing.T) {
	ctx := context.Background()
	now := time.Now()
	s := newService(&now)

	if _, err := s.Register(ctx, RegisterInput{Email: "bad", Password: "longenough"}); !errors.Is(err, ErrInvalidEmail) {
		t.Fatalf("bad email: %v", err)
	}
	if _, err := s.Register(ctx, RegisterInput{Email: "a@b.co", Password: "short"}); !errors.Is(err, ErrWeakPassword) {
		t.Fatalf("weak password: %v", err)
	}
	if _, err := s.Register(ctx, RegisterInput{Email: "a@b.co", Password: "longenough", Timezone: "Mars/Olympus"}); !errors.Is(err, ErrInvalidTimezone) {
		t.Fatalf("bad tz: %v", err)
	}
	sess, err := s.Register(ctx, RegisterInput{Email: " Pruthvi@Example.com ", Password: "longenough", DisplayName: "Pruthvi", Timezone: "Asia/Kolkata", WeekStart: 1})
	if err != nil {
		t.Fatal(err)
	}
	if sess.User.Email != "pruthvi@example.com" || sess.AccessToken == "" || sess.RefreshToken == "" {
		t.Fatalf("session = %+v", sess)
	}
	if uid, err := s.Authenticate(sess.AccessToken); err != nil || uid != sess.User.ID {
		t.Fatalf("authenticate = %s %v", uid, err)
	}
	if _, err := s.Register(ctx, RegisterInput{Email: "PRUTHVI@example.com", Password: "longenough"}); !errors.Is(err, ErrEmailTaken) {
		t.Fatalf("duplicate: %v", err)
	}
	if _, err := s.Login(ctx, "pruthvi@example.com", "wrong-password", ""); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("wrong password: %v", err)
	}
	if _, err := s.Login(ctx, "nobody@example.com", "whatever1", ""); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("unknown user: %v", err)
	}
	login, err := s.Login(ctx, "Pruthvi@example.com", "longenough", "test")
	if err != nil {
		t.Fatal(err)
	}

	// Rotation: the old token dies, the new one works.
	now = now.Add(time.Hour)
	r1, err := s.Refresh(ctx, login.RefreshToken, "", "test")
	if err != nil || r1.RefreshToken == login.RefreshToken {
		t.Fatalf("refresh = %+v %v", r1, err)
	}
	// Replaying the old token is treated as theft and kills the family.
	if _, err := s.Refresh(ctx, login.RefreshToken, "", "test"); !errors.Is(err, ErrSessionExpired) {
		t.Fatalf("replay: %v", err)
	}
	if _, err := s.Refresh(ctx, r1.RefreshToken, "", "test"); !errors.Is(err, ErrSessionExpired) {
		t.Fatalf("family should be revoked after replay: %v", err)
	}
	// The registration session is a separate family and still works.
	r2, err := s.Refresh(ctx, sess.RefreshToken, "", "test")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Logout(ctx, r2.RefreshToken); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Refresh(ctx, r2.RefreshToken, "", "test"); !errors.Is(err, ErrSessionExpired) {
		t.Fatalf("after logout: %v", err)
	}
	if err := s.Logout(ctx, "never-issued"); err != nil {
		t.Fatalf("logout unknown token should be a no-op: %v", err)
	}
}

// A phone that loses the answer to a refresh asks again. That must not look
// like theft, while a stolen token still has to.
func TestRefreshAfterALostAnswer(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	s := newService(&now)
	first, err := s.Register(ctx, RegisterInput{Email: "phone@example.com", Password: "longenough"})
	if err != nil {
		t.Fatal(err)
	}
	next := func(c string) string { return strings.Repeat(c, 42) + "A" }
	for i := range 3 { // the same request, however often and however late
		again, err := s.Refresh(ctx, first.RefreshToken, next("b"), "phone")
		if err != nil || again.RefreshToken != next("b") || again.User.ID != first.User.ID {
			t.Fatalf("try %d = %+v, %v", i, again, err)
		}
		if uid, err := s.Authenticate(again.AccessToken); err != nil || uid != first.User.ID {
			t.Fatalf("try %d: access token for %s, %v", i, uid, err)
		}
		now = now.Add(5 * time.Hour)
	}
	if _, err := s.Refresh(ctx, next("b"), next("c"), "phone"); err != nil {
		t.Fatalf("carrying on from the chosen token: %v", err)
	}
	// Once the chosen token has been used, sending the old pair is a replay.
	if _, err := s.Refresh(ctx, first.RefreshToken, next("b"), "thief"); !errors.Is(err, ErrSessionExpired) {
		t.Fatalf("replay of a finished request: %v", err)
	}
	if _, err := s.Refresh(ctx, next("c"), "", "phone"); !errors.Is(err, ErrSessionExpired) {
		t.Fatalf("the replay should have ended the session: %v", err)
	}

	// Only the old token, without the one the phone chose: theft.
	login, err := s.Login(ctx, "phone@example.com", "longenough", "phone")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Refresh(ctx, login.RefreshToken, next("d"), "phone"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Refresh(ctx, login.RefreshToken, next("e"), "thief"); !errors.Is(err, ErrSessionExpired) {
		t.Fatalf("thief: %v", err)
	}
	if _, err := s.Refresh(ctx, next("d"), "", "phone"); !errors.Is(err, ErrSessionExpired) {
		t.Fatalf("the theft should have ended the session: %v", err)
	}

	for _, weak := range []string{"short", strings.Repeat("b", 43) + "=", strings.Repeat("b", 64), strings.Repeat("!", 43)} {
		if _, err := s.Refresh(ctx, "anything", weak, "phone"); !errors.Is(err, ErrInvalidNextToken) {
			t.Errorf("next token %q: %v", weak, err)
		}
	}
}

func TestUUIDv7(t *testing.T) {
	a, b := ids.New(), ids.New()
	if len(a) != 36 || a[14] != '7' || !strings.ContainsAny(string(a[19]), "89ab") {
		t.Fatalf("not a v7 uuid: %s", a)
	}
	if a == b {
		t.Fatal("ids collide")
	}
	early := ids.NewAt(time.Unix(1_700_000_000, 0))
	late := ids.NewAt(time.Unix(1_800_000_000, 0))
	if early[:13] >= late[:13] {
		t.Fatalf("v7 ids must sort by time: %s %s", early, late)
	}
}
