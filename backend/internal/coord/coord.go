// Package coord provides cross-instance coordination: rate limits and
// best-effort mutual exclusion. Redis backs it in production; the in-memory
// implementation serves single-instance development.
package coord

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"strconv"
	"sync"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/redisx"
)

// Limiter is a fixed-window rate limiter.
type Limiter interface {
	// Allow counts one hit for key and reports whether it is within limit
	// per window, and if not, how long until the window resets.
	Allow(ctx context.Context, key string, limit int, window time.Duration) (bool, time.Duration, error)
}

// Locker grants a lease on a key for ttl to at most one caller.
type Locker interface {
	TryLock(ctx context.Context, key string, ttl time.Duration) (bool, error)
}

// Coordinator bundles both capabilities.
type Coordinator interface {
	Limiter
	Locker
	Ping(ctx context.Context) error
}

func windowStart(now time.Time, window time.Duration) (int64, time.Duration) {
	w := window.Milliseconds()
	ms := now.UnixMilli()
	idx := ms / w
	return idx, time.Duration((idx+1)*w-ms) * time.Millisecond
}

// Memory is an in-process Coordinator.
type Memory struct {
	mu       sync.Mutex
	counters map[string]int
	expires  map[string]time.Time
	locks    map[string]time.Time
	Now      func() time.Time
}

// NewMemory returns an empty in-process coordinator.
func NewMemory() *Memory {
	return &Memory{counters: map[string]int{}, expires: map[string]time.Time{}, locks: map[string]time.Time{}}
}

func (m *Memory) now() time.Time {
	if m.Now != nil {
		return m.Now()
	}
	return time.Now()
}

// Allow implements Limiter.
func (m *Memory) Allow(_ context.Context, key string, limit int, window time.Duration) (bool, time.Duration, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := m.now()
	idx, reset := windowStart(now, window)
	k := key + ":" + strconv.FormatInt(idx, 10)
	if len(m.counters) > 10000 {
		for ck, exp := range m.expires {
			if now.After(exp) {
				delete(m.counters, ck)
				delete(m.expires, ck)
			}
		}
	}
	m.counters[k]++
	m.expires[k] = now.Add(reset)
	if m.counters[k] > limit {
		return false, reset, nil
	}
	return true, 0, nil
}

// TryLock implements Locker.
func (m *Memory) TryLock(_ context.Context, key string, ttl time.Duration) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := m.now()
	if until, ok := m.locks[key]; ok && now.Before(until) {
		return false, nil
	}
	m.locks[key] = now.Add(ttl)
	return true, nil
}

// Ping always succeeds.
func (m *Memory) Ping(context.Context) error { return nil }

// Redis is a Coordinator shared by every API and worker replica.
type Redis struct {
	C      *redisx.Client
	Prefix string
	Now    func() time.Time
}

// incrWithTTL is atomic, so a crash can never leave a counter without expiry.
const incrWithTTL = `local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return n`

func (r *Redis) now() time.Time {
	if r.Now != nil {
		return r.Now()
	}
	return time.Now()
}

// Allow implements Limiter.
func (r *Redis) Allow(ctx context.Context, key string, limit int, window time.Duration) (bool, time.Duration, error) {
	idx, reset := windowStart(r.now(), window)
	k := r.Prefix + "rl:" + key + ":" + strconv.FormatInt(idx, 10)
	n, err := r.C.Int(ctx, "EVAL", incrWithTTL, "1", k, strconv.FormatInt(window.Milliseconds(), 10))
	if err != nil {
		return false, 0, err
	}
	if n > int64(limit) {
		return false, reset, nil
	}
	return true, 0, nil
}

// TryLock implements Locker with SET NX PX.
func (r *Redis) TryLock(ctx context.Context, key string, ttl time.Duration) (bool, error) {
	token := make([]byte, 8)
	_, _ = rand.Read(token)
	v, err := r.C.Do(ctx, "SET", r.Prefix+"lock:"+key, hex.EncodeToString(token), "NX", "PX", strconv.FormatInt(ttl.Milliseconds(), 10))
	if err != nil {
		return false, err
	}
	return v == "OK", nil
}

// Ping checks the connection.
func (r *Redis) Ping(ctx context.Context) error { return r.C.Ping(ctx) }
