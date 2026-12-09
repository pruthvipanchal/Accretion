// Package httpapi exposes Accretion over HTTP/JSON using the standard
// library router (Go 1.22+ method and wildcard patterns).
package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"runtime/debug"
	"slices"
	"strings"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/auth"
	"github.com/pruthvipanchal/accretion/backend/internal/coach"
	"github.com/pruthvipanchal/accretion/backend/internal/coord"
	"github.com/pruthvipanchal/accretion/backend/internal/ids"
	"github.com/pruthvipanchal/accretion/backend/internal/push"
	"github.com/pruthvipanchal/accretion/backend/internal/store"
	"github.com/pruthvipanchal/accretion/backend/internal/syncsvc"
)

// Config holds HTTP-level settings.
type Config struct {
	CORSOrigins    []string // exact origins, or "*" for any
	TrustProxy     bool     // use X-Forwarded-For for client IPs
	AIDailyLimit   int
	AuthPerMinute  int
	Version        string
	MaxRequestBody int64
}

// Server wires services to HTTP handlers.
type Server struct {
	Auth   *auth.Service
	Sync   *syncsvc.Service
	Store  store.Store
	Coach  *coach.Coach
	Push   *push.Sender // nil when Web Push is not configured
	Coord  coord.Coordinator
	Log    *slog.Logger
	Config Config
	Now    func() time.Time
}

type ctxKey int

const (
	userKey ctxKey = iota
	requestIDKey
)

func (s *Server) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s *Server) log() *slog.Logger {
	if s.Log != nil {
		return s.Log
	}
	return slog.Default()
}

// Handler returns the fully wrapped HTTP handler.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", s.root)
	mux.HandleFunc("GET /healthz", s.health)
	mux.HandleFunc("GET /readyz", s.ready)

	mux.HandleFunc("POST /v1/auth/register", s.register)
	mux.HandleFunc("POST /v1/auth/login", s.login)
	mux.HandleFunc("POST /v1/auth/refresh", s.refresh)
	mux.HandleFunc("POST /v1/auth/logout", s.logout)

	mux.Handle("GET /v1/me", s.authed(s.me))
	mux.Handle("PATCH /v1/me", s.authed(s.updateMe))
	mux.Handle("POST /v1/sync", s.authed(s.sync))
	mux.Handle("GET /v1/insights", s.authed(s.insights))
	mux.Handle("GET /v1/profile", s.authed(s.profile))
	mux.Handle("POST /v1/coach/review", s.authed(s.coachReview))
	mux.Handle("POST /v1/coach/suggest", s.authed(s.coachSuggest))
	mux.HandleFunc("GET /v1/push/key", s.pushKey)
	mux.Handle("POST /v1/push/subscriptions", s.authed(s.pushSubscribe))
	mux.Handle("DELETE /v1/push/subscriptions", s.authed(s.pushUnsubscribe))
	mux.Handle("POST /v1/push/test", s.authed(s.pushTest))
	mux.Handle("GET /v1/export", s.authed(s.export))

	var h http.Handler = mux
	h = s.cors(h)
	h = s.securityHeaders(h)
	h = s.logRequests(h)
	h = s.recoverPanics(h)
	h = s.requestID(h)
	return h
}

// --- middleware -------------------------------------------------------------

type statusWriter struct {
	http.ResponseWriter
	status int
	bytes  int
}

func (w *statusWriter) WriteHeader(code int) {
	if w.status == 0 {
		w.status = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	n, err := w.ResponseWriter.Write(b)
	w.bytes += n
	return n, err
}

func (s *Server) requestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get("X-Request-ID")
		if id == "" || len(id) > 64 {
			id = ids.New()
		}
		w.Header().Set("X-Request-ID", id)
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), requestIDKey, id)))
	})
}

func (s *Server) recoverPanics(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				s.log().Error("panic", "err", v, "stack", string(debug.Stack()), "request_id", r.Context().Value(requestIDKey))
				writeError(w, http.StatusInternalServerError, "internal_error", "something went wrong")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func (s *Server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(sw, r)
		if r.URL.Path == "/healthz" || r.URL.Path == "/readyz" {
			return
		}
		level := slog.LevelInfo
		if sw.status >= 500 {
			level = slog.LevelError
		}
		s.log().Log(r.Context(), level, "request", "method", r.Method, "path", r.URL.Path, "status", sw.status,
			"bytes", sw.bytes, "duration_ms", time.Since(start).Milliseconds(), "request_id", r.Context().Value(requestIDKey))
	})
}

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && (slices.Contains(s.Config.CORSOrigins, "*") || slices.Contains(s.Config.CORSOrigins, origin)) {
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", origin)
			h.Add("Vary", "Origin")
			h.Set("Access-Control-Expose-Headers", "X-Request-ID, Retry-After")
			if r.Method == http.MethodOptions && r.Header.Get("Access-Control-Request-Method") != "" {
				h.Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
				h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Request-ID")
				h.Set("Access-Control-Max-Age", "600")
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) authed(h func(http.ResponseWriter, *http.Request, string)) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		header := r.Header.Get("Authorization")
		token, ok := strings.CutPrefix(header, "Bearer ")
		if !ok || token == "" {
			writeError(w, http.StatusUnauthorized, "unauthorized", "sign in required")
			return
		}
		userID, err := s.Auth.Authenticate(token)
		if err != nil {
			writeError(w, http.StatusUnauthorized, "token_expired", "access token is invalid or expired")
			return
		}
		h(w, r.WithContext(context.WithValue(r.Context(), userKey, userID)), userID)
	})
}

// clientIP returns the caller's address for rate limiting.
func (s *Server) clientIP(r *http.Request) string {
	if s.Config.TrustProxy {
		if fwd := r.Header.Get("X-Forwarded-For"); fwd != "" {
			return strings.TrimSpace(strings.Split(fwd, ",")[0])
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// limit applies a rate limit and writes a 429 when exceeded. Limiter
// failures fail open: availability beats strictness for these limits.
func (s *Server) limit(w http.ResponseWriter, r *http.Request, key string, n int, window time.Duration) bool {
	if s.Coord == nil || n <= 0 {
		return true
	}
	ok, retry, err := s.Coord.Allow(r.Context(), key, n, window)
	if err != nil {
		s.log().Warn("rate limiter unavailable", "err", err)
		return true
	}
	if !ok {
		w.Header().Set("Retry-After", itoa(int(retry.Seconds())+1))
		writeError(w, http.StatusTooManyRequests, "rate_limited", "too many requests, try again later")
		return false
	}
	return true
}

// --- helpers ----------------------------------------------------------------

type apiError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]apiError{"error": {Code: code, Message: msg}})
}

func (s *Server) internal(w http.ResponseWriter, r *http.Request, err error) {
	s.log().Error("internal error", "err", err, "path", r.URL.Path, "request_id", r.Context().Value(requestIDKey))
	writeError(w, http.StatusInternalServerError, "internal_error", "something went wrong")
}

var errBodyTooLarge = errors.New("request body too large")

func (s *Server) decode(w http.ResponseWriter, r *http.Request, v any) bool {
	limit := s.Config.MaxRequestBody
	if limit <= 0 {
		limit = 2 << 20
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "too_large", errBodyTooLarge.Error())
			return false
		}
		writeError(w, http.StatusBadRequest, "invalid_json", "request body must be valid JSON: "+err.Error())
		return false
	}
	if _, err := dec.Token(); err != io.EOF {
		writeError(w, http.StatusBadRequest, "invalid_json", "request body must contain a single JSON object")
		return false
	}
	return true
}

func itoa(n int) string {
	b, _ := json.Marshal(n)
	return string(b)
}

// --- system -----------------------------------------------------------------

func (s *Server) root(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"name": "accretion", "version": s.Config.Version})
}

func (s *Server) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) ready(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	checks := map[string]string{"store": "ok"}
	status := http.StatusOK
	if err := s.Store.Ping(ctx); err != nil {
		checks["store"], status = err.Error(), http.StatusServiceUnavailable
	}
	if s.Coord != nil {
		checks["coordination"] = "ok"
		if err := s.Coord.Ping(ctx); err != nil {
			checks["coordination"], status = err.Error(), http.StatusServiceUnavailable
		}
	}
	writeJSON(w, status, checks)
}
