// Command worker runs Accretion's background jobs (currently: habit
// reminders over Web Push). Run as many replicas as you like; a Redis lock
// ensures each minute is processed once.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata"

	"github.com/pruthvipanchal/accretion/backend/internal/app"
	"github.com/pruthvipanchal/accretion/backend/internal/config"
	"github.com/pruthvipanchal/accretion/backend/internal/reminders"
)

var version = "dev"

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "accretion worker:", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if cfg.DatabaseURL == "" {
		return errors.New("the standalone worker needs ACCRETION_DATABASE_URL; with the embedded store the API runs reminders in-process")
	}
	log := app.NewLogger(cfg)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	st, storeKind, err := app.OpenStore(ctx, cfg)
	if err != nil {
		return err
	}
	defer st.Close()
	co, coordKind, err := app.OpenCoord(ctx, cfg)
	if err != nil {
		return err
	}
	sender, err := app.NewPush(cfg)
	if err != nil {
		return err
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		status := http.StatusOK
		body := map[string]string{"status": "ok"}
		pctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := st.Ping(pctx); err != nil {
			status, body["status"] = http.StatusServiceUnavailable, err.Error()
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(body)
	})
	health := &http.Server{Addr: cfg.WorkerAddr, Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = health.ListenAndServe() }()
	defer health.Close()

	log.Info("accretion worker starting", "version", version, "store", storeKind, "coordination", coordKind, "push", sender != nil)
	if sender == nil {
		log.Warn("VAPID keys not configured: reminders are disabled (run `go run ./cmd/keygen`)")
		<-ctx.Done()
		return nil
	}
	d := &reminders.Dispatcher{Store: st, Push: sender, Locker: co, Log: log.With("component", "reminders")}
	d.Run(ctx)
	return nil
}
