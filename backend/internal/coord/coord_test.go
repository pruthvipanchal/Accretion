package coord

import (
	"context"
	"fmt"
	"net"
	"os"
	"os/exec"
	"testing"
	"time"

	"github.com/pruthvipanchal/accretion/backend/internal/redisx"
)

func exercise(t *testing.T, c Coordinator, now *time.Time) {
	t.Helper()
	ctx := context.Background()
	key := fmt.Sprintf("login:%d", time.Now().UnixNano())
	for i := 0; i < 3; i++ {
		if ok, _, err := c.Allow(ctx, key, 3, time.Minute); err != nil || !ok {
			t.Fatalf("hit %d rejected: %v", i, err)
		}
	}
	ok, retry, err := c.Allow(ctx, key, 3, time.Minute)
	if err != nil || ok || retry <= 0 || retry > time.Minute {
		t.Fatalf("4th hit: ok=%v retry=%v err=%v", ok, retry, err)
	}
	*now = now.Add(time.Minute)
	if ok, _, _ := c.Allow(ctx, key, 3, time.Minute); !ok {
		t.Fatal("next window should allow")
	}

	lock := fmt.Sprintf("reminders:%d", time.Now().UnixNano())
	if ok, err := c.TryLock(ctx, lock, 200*time.Millisecond); err != nil || !ok {
		t.Fatalf("first lock: %v %v", ok, err)
	}
	if ok, _ := c.TryLock(ctx, lock, 200*time.Millisecond); ok {
		t.Fatal("second lock must fail while leased")
	}
}

func TestMemory(t *testing.T) {
	now := time.Date(2026, 12, 9, 10, 0, 30, 0, time.UTC)
	m := NewMemory()
	m.Now = func() time.Time { return now }
	exercise(t, m, &now)
	now = now.Add(time.Second)
	if ok, _ := m.TryLock(context.Background(), "x", time.Millisecond); !ok {
		t.Fatal("fresh key should lock")
	}
}

// redisAddr returns ACCRETION_TEST_REDIS_ADDR, or starts a throwaway
// redis-server when one is installed.
func redisAddr(t *testing.T) string {
	if addr := os.Getenv("ACCRETION_TEST_REDIS_ADDR"); addr != "" {
		return addr
	}
	bin, err := exec.LookPath("redis-server")
	if err != nil {
		t.Skip("no redis-server and ACCRETION_TEST_REDIS_ADDR unset")
	}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	cmd := exec.Command(bin, "--port", fmt.Sprint(port), "--save", "", "--appendonly", "no", "--bind", "127.0.0.1")
	if err := cmd.Start(); err != nil {
		t.Skip("cannot start redis-server:", err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _, _ = cmd.Process.Wait() })
	addr := fmt.Sprintf("127.0.0.1:%d", port)
	for i := 0; i < 50; i++ {
		if c, err := net.Dial("tcp", addr); err == nil {
			c.Close()
			return addr
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("redis-server did not start")
	return ""
}

func TestRedis(t *testing.T) {
	addr := redisAddr(t)
	client := redisx.New(addr, "", 0, 4)
	defer client.Close()
	ctx := context.Background()
	if err := client.Ping(ctx); err != nil {
		t.Fatal(err)
	}
	// Protocol round trips.
	if v, err := client.Do(ctx, "SET", "accretion:test", "hello\r\nworld"); err != nil || v != "OK" {
		t.Fatalf("SET = %v %v", v, err)
	}
	if v, err := client.Do(ctx, "GET", "accretion:test"); err != nil || v != "hello\r\nworld" {
		t.Fatalf("GET = %q %v", v, err)
	}
	if v, err := client.Do(ctx, "GET", "accretion:missing"); err != nil || v != nil {
		t.Fatalf("GET missing = %v %v", v, err)
	}
	if v, err := client.Do(ctx, "MGET", "accretion:test", "accretion:missing"); err != nil || len(v.([]any)) != 2 || v.([]any)[1] != nil {
		t.Fatalf("MGET = %v %v", v, err)
	}
	if _, err := client.Do(ctx, "NOSUCHCOMMAND"); err == nil {
		t.Fatal("expected error reply")
	}
	// The connection survives an error reply.
	if err := client.Ping(ctx); err != nil {
		t.Fatal(err)
	}

	now := time.Now()
	r := &Redis{C: client, Prefix: "accretion:test:", Now: func() time.Time { return now }}
	exercise(t, r, &now)
	ttl, err := client.Int(ctx, "PTTL", "accretion:test:rl:nonexistent")
	if err != nil || ttl != -2 {
		t.Fatalf("PTTL = %d %v", ttl, err)
	}
}
