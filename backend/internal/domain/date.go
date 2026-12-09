// Package domain holds Accretion's pure habit engine: schedules, day
// evaluation, streaks, strength, XP, achievements and analytics.
//
// Everything in this package is deterministic and free of I/O so the same
// rules can be mirrored by the offline-first web client (see web/src/engine)
// and verified against the shared fixtures in spec/fixtures.
package domain

import (
	"encoding/json"
	"fmt"
	"time"
)

// Date is a civil calendar day with no time-of-day and no timezone, stored
// as the number of days since 1970-01-01. Habits are tracked per local day,
// so the client decides which Date "today" is and the server never guesses.
type Date int32

const dateLayout = "2006-01-02"

// NewDate builds a Date from a year, month and day (normalising overflow the
// same way time.Date does).
func NewDate(year int, month time.Month, day int) Date {
	return Date(time.Date(year, month, day, 0, 0, 0, 0, time.UTC).Unix() / 86400)
}

// ParseDate parses a YYYY-MM-DD string.
func ParseDate(s string) (Date, error) {
	t, err := time.Parse(dateLayout, s)
	if err != nil {
		return 0, fmt.Errorf("invalid date %q: want YYYY-MM-DD", s)
	}
	return NewDate(t.Date()), nil
}

// MustDate parses a YYYY-MM-DD string and panics on error. Intended for tests.
func MustDate(s string) Date {
	d, err := ParseDate(s)
	if err != nil {
		panic(err)
	}
	return d
}

// DateOf returns the calendar day of instant t in location loc.
func DateOf(t time.Time, loc *time.Location) Date {
	if loc == nil {
		loc = time.UTC
	}
	return NewDate(t.In(loc).Date())
}

// Time returns midnight UTC of the day.
func (d Date) Time() time.Time { return time.Unix(int64(d)*86400, 0).UTC() }

func (d Date) String() string { return d.Time().Format(dateLayout) }

// AddDays returns the day n days after d (n may be negative).
func (d Date) AddDays(n int) Date { return d + Date(n) }

// Weekday returns 0 for Sunday through 6 for Saturday, matching both Go's
// time.Weekday and JavaScript's Date.getDay().
func (d Date) Weekday() int {
	// 1970-01-01 was a Thursday (4).
	return ((int(d) % 7) + 7 + 4) % 7
}

// MonthStart returns the first day of d's month.
func (d Date) MonthStart() Date {
	y, m, _ := d.Time().Date()
	return NewDate(y, m, 1)
}

// NextMonthStart returns the first day of the month after d's month.
func (d Date) NextMonthStart() Date {
	y, m, _ := d.Time().Date()
	return NewDate(y, m+1, 1)
}

// WeekStartOf returns the first day of the week containing d, where
// weekStart is 0 (Sunday) or 1 (Monday).
func WeekStartOf(d Date, weekStart int) Date {
	return d - Date((d.Weekday()-weekStart+7)%7)
}

// MinDate returns the earlier of two dates.
func MinDate(a, b Date) Date {
	if a < b {
		return a
	}
	return b
}

// MaxDate returns the later of two dates.
func MaxDate(a, b Date) Date {
	if a > b {
		return a
	}
	return b
}

// MarshalText implements encoding.TextMarshaler (used for JSON and map keys).
func (d Date) MarshalText() ([]byte, error) { return []byte(d.String()), nil }

// UnmarshalText implements encoding.TextUnmarshaler.
func (d *Date) UnmarshalText(b []byte) error {
	v, err := ParseDate(string(b))
	if err != nil {
		return err
	}
	*d = v
	return nil
}

// MarshalJSON encodes the date as "YYYY-MM-DD".
func (d Date) MarshalJSON() ([]byte, error) { return json.Marshal(d.String()) }

// UnmarshalJSON decodes a "YYYY-MM-DD" string.
func (d *Date) UnmarshalJSON(b []byte) error {
	var s string
	if err := json.Unmarshal(b, &s); err != nil {
		return fmt.Errorf("date must be a YYYY-MM-DD string")
	}
	return d.UnmarshalText([]byte(s))
}
