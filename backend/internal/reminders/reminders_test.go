package reminders

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/coord"
	"github.com/pruthvipanchal/accretion/backend/internal/domain"
	"github.com/pruthvipanchal/accretion/backend/internal/push"
	"github.com/pruthvipanchal/accretion/backend/internal/store"
	"github.com/pruthvipanchal/accretion/backend/internal/store/memstore"
)

type fakeSender struct {
	sent []Notification
	gone map[string]bool
}

func (f *fakeSender) Send(_ context.Context, sub store.PushSubscription, payload []byte, _ push.Options) error {
	if f.gone[sub.Endpoint] {
		return push.ErrGone
	}
	var n Notification
	_ = json.Unmarshal(payload, &n)
	f.sent = append(f.sent, n)
	return nil
}

func TestDispatch(t *testing.T) {
	ctx := context.Background()
	st := memstore.New()
	user := "aaaaaaaa-0000-4000-8000-000000000001"
	_ = st.CreateUser(ctx, store.User{ID: user, Email: "a@b.co", Timezone: "Asia/Kolkata"})
	mk := func(id, name string, kind domain.Kind, reminders ...string) {
		h := domain.Habit{ID: id, Name: name, Kind: kind, Measure: domain.MeasureCheck, Schedule: domain.Schedule{Type: domain.ScheduleDaily},
			StartDate: domain.MustDate("2026-12-01"), Reminders: reminders}
		h.Normalize()
		b, _ := json.Marshal(h)
		if _, err := st.ApplyMutations(ctx, user, []store.Mutation{{Entity: store.EntityHabit, ID: id, Op: store.OpUpsert, HLC: "0000000000001-0000-t", Data: b}}); err != nil {
			t.Fatal(err)
		}
	}
	read := "bbbbbbbb-0000-4000-8000-000000000001"
	done := "bbbbbbbb-0000-4000-8000-000000000002"
	quit := "bbbbbbbb-0000-4000-8000-000000000003"
	other := "bbbbbbbb-0000-4000-8000-000000000004"
	mk(read, "Read", domain.KindBuild, "07:30")
	mk(done, "Stretch", domain.KindBuild, "07:30")
	mk(quit, "No sugar", domain.KindQuit, "07:30")
	mk(other, "Journal", domain.KindBuild, "21:00")
	day := domain.MustDate("2026-12-09")
	e, _ := json.Marshal(domain.Entry{ID: "cccccccc-0000-4000-8000-000000000001", HabitID: done, Date: day, Value: 1})
	_, _ = st.ApplyMutations(ctx, user, []store.Mutation{{Entity: store.EntityEntry, ID: "cccccccc-0000-4000-8000-000000000001", Op: store.OpUpsert, HLC: "0000000000002-0000-t", Data: e, HabitID: done, Day: day}})
	for i, ep := range []string{"https://fcm.googleapis.com/a", "https://fcm.googleapis.com/gone"} {
		_ = st.SavePushSubscription(ctx, store.PushSubscription{UserID: user, Endpoint: ep, P256dh: fmt.Sprint(i), Auth: "x"})
	}

	sender := &fakeSender{gone: map[string]bool{"https://fcm.googleapis.com/gone": true}}
	// 02:00 UTC is 07:30 in Kolkata.
	now := time.Date(2026, 12, 9, 2, 0, 20, 0, time.UTC)
	d := &Dispatcher{Store: st, Push: sender, Locker: coord.NewMemory(), Now: func() time.Time { return now }}
	n, err := d.RunOnce(ctx)
	if err != nil {
		t.Fatal(err)
	}
	// Read (open) and No sugar (clean so far) notify; Stretch is done; Journal is 21:00.
	if n != 2 || len(sender.sent) != 2 {
		t.Fatalf("sent %d: %+v", n, sender.sent)
	}
	titles := map[string]bool{}
	for _, s := range sender.sent {
		titles[s.Title] = true
	}
	if !titles["Read"] || !titles["No sugar"] {
		t.Fatalf("titles = %v", titles)
	}
	if subs, _ := st.PushSubscriptions(ctx, user); len(subs) != 1 {
		t.Fatalf("gone subscription should be pruned: %+v", subs)
	}
	// Same minute again (another replica, or a retry) sends nothing.
	if n, _ := d.RunOnce(ctx); n != 0 {
		t.Fatalf("lock should block duplicate run, sent %d", n)
	}
	d.Locker = coord.NewMemory()
	if n, _ := d.RunOnce(ctx); n != 0 {
		t.Fatalf("idempotency log should block duplicates, sent %d", n)
	}
}
