package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func run() error {
	path := env("DATABASE", "../parent.sqlite")
	if len(os.Args) == 2 && os.Args[1] == "backup" {
		return backup(path, os.Stdout)
	}
	if len(os.Args) != 1 {
		return fmt.Errorf("usage: %s [backup]", os.Args[0])
	}
	db, err := openDB(path)
	if err != nil {
		return err
	}
	defer db.Close()
	s, err := newServer(db, os.Getenv("PARENT_PASSWORD"), os.Getenv("PUBLIC_ORIGIN"), os.Getenv("APP_ORIGIN"))
	if err != nil {
		return err
	}
	h := &http.Server{
		Addr: net.JoinHostPort(env("HOST", "127.0.0.1"), env("PORT", "8787")), Handler: s,
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second,
		WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	result := make(chan error, 1)
	go func() { result <- h.ListenAndServe() }()
	select {
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		return h.Shutdown(shutdown)
	case err := <-result:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	}
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
