// Command api serves the Accretion HTTP API.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata" // embed the timezone database for minimal container images

	"github.com/pruthvipanchal/accretion/backend/internal/app"
	"github.com/pruthvipanchal/accretion/backend/internal/auth"
	"github.com/pruthvipanchal/accretion/backend/internal/config"
	"github.com/pruthvipanchal/accretion/backend/internal/httpapi"
	"github.com/pruthvipanchal/accretion/backend/internal/reminders"
	"github.com/pruthvipanchal/accretion/backend/internal/syncsvc"
	"github.com/pruthvipanchal/accretion/backend/internal/webapp"
)

var version = "dev"

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "accretion api:", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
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
	signer, err := auth.NewSigner([]byte(cfg.JWTSecret))
	if err != nil {
		return err
	}
	coachSvc := app.NewCoach(cfg)

	srv := &httpapi.Server{
		Auth:  &auth.Service{Store: st, Signer: signer, Hasher: auth.Hasher{Iterations: cfg.PasswordIterations}},
		Sync:  &syncsvc.Service{Store: st},
		Store: st,
		Coach: coachSvc,
		Push:  sender,
		Coord: co,
		Log:   log,
		Config: httpapi.Config{
			CORSOrigins:   cfg.CORSOrigins,
			TrustProxy:    cfg.TrustProxy,
			AIDailyLimit:  cfg.AIDailyLimit,
			AuthPerMinute: cfg.AuthPerMinute,
			Version:       version,
		},
	}

	if cfg.RunWorker && sender != nil {
		d := &reminders.Dispatcher{Store: st, Push: sender, Locker: co, Log: log.With("component", "reminders")}
		go d.Run(ctx)
	}

	handler := srv.Handler()
	if cfg.WebDir != "" {
		site, err := webapp.New(cfg.WebDir)
		if err != nil {
			return err
		}
		handler = webapp.Mount(handler, site)
	}

	httpServer := &http.Server{
		Addr:              cfg.Addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       20 * time.Second,
		WriteTimeout:      120 * time.Second, // AI reviews can take a while
		IdleTimeout:       120 * time.Second,
		ErrorLog:          slog.NewLogLogger(log.Handler(), slog.LevelWarn),
	}
	log.Info("accretion api starting", "addr", cfg.Addr, "version", version, "env", cfg.Env, "store", storeKind,
		"coordination", coordKind, "ai", coachSvc.Enabled(), "push", sender != nil, "reminders_in_process", cfg.RunWorker && sender != nil, "web_app", cfg.WebDir)
	if cfg.GeneratedSecret {
		log.Warn("ACCRETION_JWT_SECRET not set: using a random secret, sessions end when the server restarts")
	}

	errc := make(chan error, 1)
	go func() { errc <- httpServer.ListenAndServe() }()
	select {
	case err := <-errc:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		log.Info("shutting down")
		sctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(sctx); err != nil {
			return err
		}
	}
	return nil
}
