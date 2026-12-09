// Package reminders delivers habit reminders as Web Push notifications.
//
// Every minute the dispatcher finds habits whose reminder slot ("07:30")
// matches the current wall-clock minute in their owner's timezone, skips
// habits already done today, and notifies each of the user's devices. A
// distributed lock lets many worker replicas run safely; a per-slot log
// makes delivery idempotent across retries and restarts.
package reminders

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/coord"
	"github.com/pruthvipanchal/accretion/backend/internal/domain"
	"github.com/pruthvipanchal/accretion/backend/internal/push"
	"github.com/pruthvipanchal/accretion/backend/internal/store"
)

// Sender is the subset of push.Sender the dispatcher needs.
type Sender interface {
	Send(ctx context.Context, sub store.PushSubscription, payload []byte, opt push.Options) error
}

// Dispatcher sends due reminders.
type Dispatcher struct {
	Store  store.Store
	Push   Sender
	Locker coord.Locker
	Log    *slog.Logger
	Now    func() time.Time

	locMu sync.Mutex
	locs  map[string]*time.Location
}

// Notification is the JSON payload the service worker renders.
type Notification struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	Tag   string `json:"tag"`
	URL   string `json:"url"`
}

func (d *Dispatcher) log() *slog.Logger {
	if d.Log != nil {
		return d.Log
	}
	return slog.Default()
}

func (d *Dispatcher) location(tz string) *time.Location {
	d.locMu.Lock()
	defer d.locMu.Unlock()
	if d.locs == nil {
		d.locs = map[string]*time.Location{}
	}
	if l, ok := d.locs[tz]; ok {
		return l
	}
	l, err := time.LoadLocation(tz)
	if err != nil {
		l = time.UTC
	}
	d.locs[tz] = l
	return l
}

// Message builds the notification for a habit, or ok=false when no reminder
// should be sent (already done, not due, outside the habit's life).
func Message(h domain.Habit, status domain.DayStatus) (Notification, bool) {
	title := h.Name
	if h.Emoji != "" {
		title = h.Emoji + " " + h.Name
	}
	n := Notification{Title: title, Tag: "habit-" + h.ID, URL: "/?habit=" + h.ID}
	switch {
	case h.Kind == domain.KindQuit && status == domain.StatusDone:
		n.Body = "Still going strong today. One moment at a time."
	case h.Kind == domain.KindBuild && status == domain.StatusPending:
		n.Body = "Still open today. A two-minute version counts."
		if h.Measure != domain.MeasureCheck {
			n.Body = "Still open today. Even a small step adds up."
		}
	default:
		return n, false
	}
	return n, true
}

// RunOnce processes the minute containing now. It returns how many
// notifications were delivered.
func (d *Dispatcher) RunOnce(ctx context.Context) (int, error) {
	now := time.Now()
	if d.Now != nil {
		now = d.Now()
	}
	minute := now.UTC().Truncate(time.Minute)
	if d.Locker != nil {
		ok, err := d.Locker.TryLock(ctx, "reminders:"+minute.Format("200601021504"), 2*time.Minute)
		if err != nil {
			return 0, err
		}
		if !ok {
			return 0, nil // another replica owns this minute
		}
	}
	cands, err := d.Store.ReminderCandidates(ctx)
	if err != nil {
		return 0, err
	}
	sent := 0
	for _, c := range cands {
		loc := d.location(c.Timezone)
		local := minute.In(loc)
		slot := local.Format("15:04")
		if !slices.Contains(c.Habit.Reminders, slot) {
			continue
		}
		today := domain.DateOf(minute, loc)
		entries, err := d.Store.EntriesOn(ctx, c.UserID, c.Habit.ID, today)
		if err != nil {
			return sent, err
		}
		status := c.Habit.StatusOn(today, today, domain.BuildLogs(entries)[c.Habit.ID])
		msg, ok := Message(c.Habit, status)
		if !ok {
			continue
		}
		first, err := d.Store.MarkReminderSent(ctx, c.Habit.ID, today, slot)
		if err != nil {
			return sent, err
		}
		if !first {
			continue
		}
		payload, _ := json.Marshal(msg)
		subs, err := d.Store.PushSubscriptions(ctx, c.UserID)
		if err != nil {
			return sent, err
		}
		for _, sub := range subs {
			err := d.Push.Send(ctx, sub, payload, push.Options{TTL: 30 * time.Minute, Urgency: "normal", Topic: "habit" + c.Habit.ID[:8]})
			switch {
			case err == nil:
				sent++
			case errors.Is(err, push.ErrGone):
				_ = d.Store.DeletePushSubscription(ctx, "", sub.Endpoint)
			default:
				d.log().Warn("reminder delivery failed", "habit", c.Habit.ID, "err", err)
			}
		}
	}
	return sent, nil
}

// Run calls RunOnce at the start of every minute until ctx ends.
func (d *Dispatcher) Run(ctx context.Context) {
	for {
		now := time.Now()
		wait := now.Truncate(time.Minute).Add(time.Minute + time.Second).Sub(now)
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		n, err := d.RunOnce(ctx)
		switch {
		case err != nil:
			d.log().Error("reminder run failed", "err", err)
		case n > 0:
			d.log().Info("reminders sent", "count", n)
		}
	}
}
