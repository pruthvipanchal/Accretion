package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/pruthvipanchal/accretion/backend/internal/auth"
	"github.com/pruthvipanchal/accretion/backend/internal/coach"
	"github.com/pruthvipanchal/accretion/backend/internal/domain"
	"github.com/pruthvipanchal/accretion/backend/internal/push"
	"github.com/pruthvipanchal/accretion/backend/internal/store"
	"github.com/pruthvipanchal/accretion/backend/internal/syncsvc"
)

// --- auth -------------------------------------------------------------------

type registerRequest struct {
	Email       string `json:"email"`
	Password    string `json:"password"`
	DisplayName string `json:"displayName"`
	Timezone    string `json:"timezone"`
	WeekStart   int    `json:"weekStart"`
}

func (s *Server) authLimit(w http.ResponseWriter, r *http.Request) bool {
	n := s.Config.AuthPerMinute
	if n == 0 {
		n = 20
	}
	return s.limit(w, r, "auth:"+s.clientIP(r), n, time.Minute)
}

func (s *Server) register(w http.ResponseWriter, r *http.Request) {
	if !s.authLimit(w, r) {
		return
	}
	var req registerRequest
	if !s.decode(w, r, &req) {
		return
	}
	sess, err := s.Auth.Register(r.Context(), auth.RegisterInput{Email: req.Email, Password: req.Password, DisplayName: req.DisplayName,
		Timezone: req.Timezone, WeekStart: req.WeekStart, UserAgent: r.UserAgent()})
	switch {
	case errors.Is(err, auth.ErrInvalidEmail), errors.Is(err, auth.ErrWeakPassword), errors.Is(err, auth.ErrInvalidTimezone):
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
	case errors.Is(err, auth.ErrEmailTaken):
		writeError(w, http.StatusConflict, "email_taken", err.Error())
	case err != nil:
		s.internal(w, r, err)
	default:
		writeJSON(w, http.StatusCreated, sess)
	}
}

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	if !s.authLimit(w, r) {
		return
	}
	var req loginRequest
	if !s.decode(w, r, &req) {
		return
	}
	// A per-account limit slows down distributed password guessing.
	if !s.limit(w, r, "login:"+strings.ToLower(strings.TrimSpace(req.Email)), 10, 15*time.Minute) {
		return
	}
	sess, err := s.Auth.Login(r.Context(), req.Email, req.Password, r.UserAgent())
	switch {
	case errors.Is(err, auth.ErrInvalidCredentials):
		writeError(w, http.StatusUnauthorized, "invalid_credentials", err.Error())
	case err != nil:
		s.internal(w, r, err)
	default:
		writeJSON(w, http.StatusOK, sess)
	}
}

type tokenRequest struct {
	RefreshToken string `json:"refreshToken"`
}

type refreshRequest struct {
	RefreshToken string `json:"refreshToken"`
	NextToken    string `json:"nextToken"` // optional, see auth.Service.Refresh
}

func (s *Server) refresh(w http.ResponseWriter, r *http.Request) {
	if !s.authLimit(w, r) {
		return
	}
	var req refreshRequest
	if !s.decode(w, r, &req) {
		return
	}
	sess, err := s.Auth.Refresh(r.Context(), req.RefreshToken, req.NextToken, r.UserAgent())
	switch {
	case errors.Is(err, auth.ErrInvalidNextToken):
		writeError(w, http.StatusBadRequest, "invalid_next_token", err.Error())
	case errors.Is(err, auth.ErrSessionExpired):
		writeError(w, http.StatusUnauthorized, "session_expired", err.Error())
	case err != nil:
		s.internal(w, r, err)
	default:
		writeJSON(w, http.StatusOK, sess)
	}
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	var req tokenRequest
	if !s.decode(w, r, &req) {
		return
	}
	if err := s.Auth.Logout(r.Context(), req.RefreshToken); err != nil {
		s.internal(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- account ----------------------------------------------------------------

func (s *Server) me(w http.ResponseWriter, r *http.Request, userID string) {
	u, err := s.Store.UserByID(r.Context(), userID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusUnauthorized, "unauthorized", "account no longer exists")
		return
	}
	if err != nil {
		s.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": u})
}

type updateMeRequest struct {
	DisplayName *string `json:"displayName"`
	Timezone    *string `json:"timezone"`
	WeekStart   *int    `json:"weekStart"`
}

func (s *Server) updateMe(w http.ResponseWriter, r *http.Request, userID string) {
	var req updateMeRequest
	if !s.decode(w, r, &req) {
		return
	}
	u, err := s.Store.UserByID(r.Context(), userID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	if req.DisplayName != nil {
		name := strings.TrimSpace(*req.DisplayName)
		if utf8.RuneCountInString(name) > 60 {
			writeError(w, http.StatusBadRequest, "invalid_request", "display name must be at most 60 characters")
			return
		}
		u.DisplayName = name
	}
	if req.Timezone != nil {
		if !auth.ValidTimezone(*req.Timezone) {
			writeError(w, http.StatusBadRequest, "invalid_request", auth.ErrInvalidTimezone.Error())
			return
		}
		u.Timezone = *req.Timezone
	}
	if req.WeekStart != nil {
		if *req.WeekStart != 0 && *req.WeekStart != 1 {
			writeError(w, http.StatusBadRequest, "invalid_request", "weekStart must be 0 (Sunday) or 1 (Monday)")
			return
		}
		u.WeekStart = *req.WeekStart
	}
	u.UpdatedAt = s.now().UTC()
	if err := s.Store.UpdateUser(r.Context(), u); err != nil {
		s.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": u})
}

// --- sync -------------------------------------------------------------------

func (s *Server) sync(w http.ResponseWriter, r *http.Request, userID string) {
	if !s.limit(w, r, "sync:"+userID, 120, time.Minute) {
		return
	}
	var req syncsvc.Request
	if !s.decode(w, r, &req) {
		return
	}
	resp, err := s.Sync.Sync(r.Context(), userID, req)
	if errors.Is(err, syncsvc.ErrTooManyMutations) {
		writeError(w, http.StatusRequestEntityTooLarge, "too_many_mutations", err.Error())
		return
	}
	if err != nil {
		s.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

// --- insights, profile, export ---------------------------------------------

// today resolves the user's current calendar day. Clients may pass their
// own local date (?today=YYYY-MM-DD); it is honoured within ±1 day of the
// server's view of the user's timezone.
func (s *Server) today(r *http.Request, u store.User) domain.Date {
	loc, err := time.LoadLocation(u.Timezone)
	if err != nil {
		loc = time.UTC
	}
	server := domain.DateOf(s.now(), loc)
	if q := r.URL.Query().Get("today"); q != "" {
		if d, err := domain.ParseDate(q); err == nil && d >= server-1 && d <= server+1 {
			return d
		}
	}
	return server
}

type userData struct {
	user    store.User
	habits  []domain.Habit
	entries []domain.Entry
	moods   []domain.Mood
	today   domain.Date
}

func (d userData) analytics() domain.Analytics {
	return domain.ComputeAnalytics(d.habits, d.entries, d.moods, d.today, d.user.WeekStart)
}

func (d userData) profile() domain.Profile {
	return domain.ComputeProfile(d.habits, d.entries, d.today, d.user.WeekStart)
}

func (s *Server) load(w http.ResponseWriter, r *http.Request, userID string) (userData, bool) {
	u, err := s.Store.UserByID(r.Context(), userID)
	if err != nil {
		s.internal(w, r, err)
		return userData{}, false
	}
	snap, err := s.Store.Snapshot(r.Context(), userID)
	if err != nil {
		s.internal(w, r, err)
		return userData{}, false
	}
	return userData{user: u, habits: snap.Habits, entries: snap.Entries, moods: snap.Moods, today: s.today(r, u)}, true
}

func (s *Server) insights(w http.ResponseWriter, r *http.Request, userID string) {
	d, ok := s.load(w, r, userID)
	if !ok {
		return
	}
	an := d.analytics()
	insights := coach.Rules(an, d.profile())
	if an.Heatmap == nil {
		an.Heatmap = []domain.HeatCell{}
	}
	if an.Habits == nil {
		an.Habits = []domain.HabitStats{}
	}
	if an.Correlations == nil {
		an.Correlations = []domain.Correlation{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"today":     d.today,
		"analytics": an,
		"insights":  insights,
		"ai":        map[string]any{"enabled": s.Coach.Enabled(), "model": s.Coach.Model()},
	})
}

func (s *Server) profile(w http.ResponseWriter, r *http.Request, userID string) {
	d, ok := s.load(w, r, userID)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"today": d.today, "profile": d.profile()})
}

func (s *Server) export(w http.ResponseWriter, r *http.Request, userID string) {
	d, ok := s.load(w, r, userID)
	if !ok {
		return
	}
	if d.habits == nil {
		d.habits = []domain.Habit{}
	}
	if d.entries == nil {
		d.entries = []domain.Entry{}
	}
	if d.moods == nil {
		d.moods = []domain.Mood{}
	}
	w.Header().Set("Content-Disposition", `attachment; filename="accretion-export-`+d.today.String()+`.json"`)
	writeJSON(w, http.StatusOK, map[string]any{
		"format":     "accretion-export/v1",
		"exportedAt": s.now().UTC(),
		"user":       d.user,
		"habits":     d.habits,
		"entries":    d.entries,
		"moods":      d.moods,
	})
}

// --- coach ------------------------------------------------------------------

func (s *Server) aiLimit(w http.ResponseWriter, r *http.Request, userID string) bool {
	n := s.Config.AIDailyLimit
	if n == 0 {
		n = 20
	}
	return s.limit(w, r, "ai:"+userID, n, 24*time.Hour)
}

type reviewRequest struct {
	Refresh bool `json:"refresh"`
}

func (s *Server) coachReview(w http.ResponseWriter, r *http.Request, userID string) {
	if !s.Coach.Enabled() {
		writeError(w, http.StatusServiceUnavailable, "ai_disabled", coach.ErrDisabled.Error())
		return
	}
	// The body is optional: an empty POST means "give me this week's review".
	var req reviewRequest
	if body, _ := io.ReadAll(io.LimitReader(r.Body, 4096)); len(bytes.TrimSpace(body)) > 0 {
		if err := json.Unmarshal(body, &req); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_json", "request body must be valid JSON")
			return
		}
	}
	d, ok := s.load(w, r, userID)
	if !ok {
		return
	}
	week := domain.WeekStartOf(d.today, d.user.WeekStart)
	if !req.Refresh {
		if cached, err := s.Store.CoachReview(r.Context(), userID, week); err == nil {
			writeJSON(w, http.StatusOK, map[string]any{"review": cached, "cached": true})
			return
		} else if !errors.Is(err, store.ErrNotFound) {
			s.internal(w, r, err)
			return
		}
	}
	if !s.aiLimit(w, r, userID) {
		return
	}
	text, err := s.Coach.WeeklyReview(r.Context(), d.user.DisplayName, d.habits, d.entries, d.analytics(), d.profile(), d.today)
	if err != nil {
		s.log().Warn("weekly review failed", "err", err)
		writeError(w, http.StatusBadGateway, "ai_failed", "the coach could not write a review right now")
		return
	}
	review := store.CoachReview{UserID: userID, WeekStart: week, Content: text, Model: s.Coach.Model(), CreatedAt: s.now().UTC()}
	if err := s.Store.SaveCoachReview(r.Context(), review); err != nil {
		s.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"review": review, "cached": false})
}

type suggestRequest struct {
	Goal string `json:"goal"`
}

func (s *Server) coachSuggest(w http.ResponseWriter, r *http.Request, userID string) {
	if !s.Coach.Enabled() {
		writeError(w, http.StatusServiceUnavailable, "ai_disabled", coach.ErrDisabled.Error())
		return
	}
	var req suggestRequest
	if !s.decode(w, r, &req) {
		return
	}
	if n := utf8.RuneCountInString(strings.TrimSpace(req.Goal)); n < 3 || n > 200 {
		writeError(w, http.StatusBadRequest, "invalid_request", "describe your goal in 3-200 characters")
		return
	}
	d, ok := s.load(w, r, userID)
	if !ok {
		return
	}
	if !s.aiLimit(w, r, userID) {
		return
	}
	suggestions, err := s.Coach.Suggest(r.Context(), req.Goal, d.habits, d.today)
	if err != nil {
		s.log().Warn("suggest failed", "err", err)
		writeError(w, http.StatusBadGateway, "ai_failed", "the coach could not suggest habits right now")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"suggestions": suggestions})
}

// --- push -------------------------------------------------------------------

func (s *Server) pushKey(w http.ResponseWriter, _ *http.Request) {
	if s.Push == nil {
		writeJSON(w, http.StatusOK, map[string]any{"enabled": false})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"enabled": true, "publicKey": s.Push.PublicKey})
}

type subscribeRequest struct {
	Endpoint       string  `json:"endpoint"`
	ExpirationTime *int64  `json:"expirationTime"`
	Keys           subKeys `json:"keys"`
}

type subKeys struct {
	P256dh string `json:"p256dh"`
	Auth   string `json:"auth"`
}

func (s *Server) pushSubscribe(w http.ResponseWriter, r *http.Request, userID string) {
	if s.Push == nil {
		writeError(w, http.StatusServiceUnavailable, "push_disabled", "push notifications are not configured on this server")
		return
	}
	var req subscribeRequest
	if !s.decode(w, r, &req) {
		return
	}
	if _, err := push.CheckEndpoint(req.Endpoint, s.Push.AllowedHosts); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	if req.Keys.P256dh == "" || req.Keys.Auth == "" || len(req.Keys.P256dh) > 200 || len(req.Keys.Auth) > 100 {
		writeError(w, http.StatusBadRequest, "invalid_request", "subscription keys are missing")
		return
	}
	sub := store.PushSubscription{UserID: userID, Endpoint: req.Endpoint, P256dh: req.Keys.P256dh, Auth: req.Keys.Auth, CreatedAt: s.now().UTC()}
	if err := s.Store.SavePushSubscription(r.Context(), sub); err != nil {
		s.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"subscribed": true})
}

type unsubscribeRequest struct {
	Endpoint string `json:"endpoint"`
}

func (s *Server) pushUnsubscribe(w http.ResponseWriter, r *http.Request, userID string) {
	var req unsubscribeRequest
	if !s.decode(w, r, &req) {
		return
	}
	if err := s.Store.DeletePushSubscription(r.Context(), userID, req.Endpoint); err != nil {
		s.internal(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) pushTest(w http.ResponseWriter, r *http.Request, userID string) {
	if s.Push == nil {
		writeError(w, http.StatusServiceUnavailable, "push_disabled", "push notifications are not configured on this server")
		return
	}
	if !s.limit(w, r, "pushtest:"+userID, 5, time.Hour) {
		return
	}
	subs, err := s.Store.PushSubscriptions(r.Context(), userID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	payload := []byte(`{"title":"✨ Accretion","body":"Notifications are working. Small steps, every day.","tag":"accretion-test","url":"/"}`)
	sent, failed := 0, 0
	for _, sub := range subs {
		switch err := s.Push.Send(r.Context(), sub, payload, push.Options{TTL: time.Hour, Urgency: "normal"}); {
		case err == nil:
			sent++
		case errors.Is(err, push.ErrGone):
			_ = s.Store.DeletePushSubscription(r.Context(), "", sub.Endpoint)
			failed++
		default:
			s.log().Warn("test push failed", "err", err)
			failed++
		}
	}
	writeJSON(w, http.StatusOK, map[string]int{"sent": sent, "failed": failed})
}
