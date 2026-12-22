package main

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"

	_ "github.com/mattn/go-sqlite3"
)

// Keep the original database layout, including token digests and plan revisions.
const schema = `
CREATE TABLE IF NOT EXISTS devices(
  subject TEXT PRIMARY KEY, secret BLOB, mode TEXT, serial INTEGER DEFAULT 0,
  last INTEGER, snapshot TEXT, applied INTEGER DEFAULT 0, downloaded INTEGER DEFAULT 0,
  remaining INTEGER DEFAULT 0, problem TEXT
);
CREATE TABLE IF NOT EXISTS answers(
  subject TEXT, id TEXT, at INTEGER, event TEXT, PRIMARY KEY(subject,id)
);
CREATE INDEX IF NOT EXISTS answers_time ON answers(subject, at DESC);
CREATE TABLE IF NOT EXISTS plans(
  subject TEXT, revision INTEGER, plan TEXT, PRIMARY KEY(subject,revision)
);`

func openDB(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite3", path+"?_journal_mode=WAL&_synchronous=FULL&_busy_timeout=5000&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	// One household. Serialize transactions, including concurrent publish/revoke
	// operations, and keep an in-memory test database on a single connection.
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

// Write a consistent copy to stdout. The temporary file lives on the writable
// data volume, so the container needs no writable root or external SQLite tools.
func backup(path string, out io.Writer) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return errors.New("DATABASE must be a regular file")
	}
	db, err := sql.Open("sqlite3", path+"?mode=ro&_busy_timeout=5000")
	if err != nil {
		return err
	}
	defer db.Close()
	tmp, err := os.CreateTemp(filepath.Dir(path), ".backup-*.sqlite")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err := tmp.Close(); err != nil {
		return err
	}
	if _, err := db.Exec("VACUUM INTO ?", tmp.Name()); err != nil {
		return err
	}
	f, err := os.Open(tmp.Name())
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = io.Copy(out, f)
	return err
}

func (s *server) register(ctx context.Context, subject, mode, token string) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO devices(subject,secret,mode) VALUES(?,?,?)
		ON CONFLICT(subject) DO UPDATE SET secret=excluded.secret,mode=excluded.mode,serial=0,
		downloaded=0,applied=0,problem=NULL,remaining=0,last=NULL,snapshot=NULL`, subject, digest(token), mode)
	return err
}

func recentPlans(ctx context.Context, tx *sql.Tx, subject string) (current, previous *published, err error) {
	rows, err := tx.QueryContext(ctx, "SELECT revision,plan FROM plans WHERE subject=? ORDER BY revision DESC LIMIT 2", subject)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var rev int64
		var data []byte
		if err := rows.Scan(&rev, &data); err != nil {
			return nil, nil, err
		}
		p := &published{Revision: rev, Plan: data}
		if current == nil {
			current = p
		} else {
			previous = p
		}
	}
	return current, previous, rows.Err()
}

func savePlan(ctx context.Context, tx *sql.Tx, subject string, revision int64, p plan) (*published, error) {
	data, err := json.Marshal(p)
	if err != nil {
		return nil, err
	}
	_, err = tx.ExecContext(ctx, "INSERT INTO plans(subject,revision,plan) VALUES(?,?,?)", subject, revision, string(data))
	return &published{Revision: revision, Plan: data}, err
}

func (s *server) sync(ctx context.Context, token string, u upload) (object, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var stored []byte
	var mode string
	var serial int64
	var hasSnapshot bool
	err = tx.QueryRowContext(ctx, "SELECT secret,mode,serial,snapshot IS NOT NULL FROM devices WHERE subject=?", u.Subject).
		Scan(&stored, &mode, &serial, &hasSnapshot)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	if token == "" || subtle.ConstantTimeCompare(stored, digest(token)) != 1 {
		return nil, problem(401, "Подключение отозвано.")
	}
	if err := u.validate(); err != nil {
		return nil, err
	}
	current, _, err := recentPlans(ctx, tx, u.Subject)
	if err != nil {
		return nil, err
	}
	if u.Serial > serial {
		var data any
		if u.Snapshot != nil {
			b, err := json.Marshal(u.Snapshot)
			if err != nil {
				return nil, err
			}
			data = string(b)
			if mode == "managed" && current == nil {
				current, err = savePlan(ctx, tx, u.Subject, 1, u.Snapshot.Plan)
				if err != nil {
					return nil, err
				}
			}
		} else if !hasSnapshot {
			return nil, problem(409, "Нужен новый снимок")
		}
		_, err := tx.ExecContext(ctx, `UPDATE devices SET serial=?,last=?,snapshot=coalesce(?,snapshot),
			applied=?,downloaded=?,remaining=?,problem=? WHERE subject=?`,
			u.Serial, s.now().UnixMilli(), data, *u.Applied, *u.Downloaded, *u.Remaining, u.Problem, u.Subject)
		if err != nil {
			return nil, err
		}
	}
	// An old snapshot may still arrive with previously unseen answers.
	if len(u.Events) > 0 {
		stmt, err := tx.PrepareContext(ctx, `INSERT INTO answers(subject,id,at,event) VALUES(?,?,?,?)
			ON CONFLICT(subject,id) DO NOTHING`)
		if err != nil {
			return nil, err
		}
		defer stmt.Close()
		for _, event := range u.Events {
			data, err := json.Marshal(event)
			if err != nil {
				return nil, err
			}
			if _, err := stmt.ExecContext(ctx, u.Subject, event.ID, *event.At, string(data)); err != nil {
				return nil, err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	receipt := object{"serial": u.Serial}
	if mode == "managed" && current != nil && current.Revision > *u.Applied {
		receipt["update"] = current
	}
	return receipt, nil
}

func (s *server) publish(ctx context.Context, subject string, base int64, p plan) (object, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var raw []byte
	err = tx.QueryRowContext(ctx, `SELECT snapshot FROM devices
		WHERE subject=? AND secret IS NOT NULL AND mode='managed' AND snapshot IS NOT NULL`, subject).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, problem(409, "Дождитесь подключения устройства.")
	}
	if err != nil {
		return nil, err
	}
	current, _, err := recentPlans(ctx, tx, subject)
	if err != nil {
		return nil, err
	}
	if current == nil || current.Revision != base {
		return nil, problem(409, "План уже изменён. Обновите страницу и сравните изменения.")
	}
	var catalog snapshot
	if err := json.Unmarshal(raw, &catalog); err != nil {
		return nil, err
	}
	if err := p.validate(subject, &catalog); err != nil {
		return nil, err
	}
	if _, err := savePlan(ctx, tx, subject, base+1, p); err != nil {
		return nil, err
	}
	return object{"revision": base + 1}, tx.Commit()
}

func readReport(ctx context.Context, tx *sql.Tx, subject string) (report, error) {
	r := report{Subject: subject, Events: []json.RawMessage{}}
	var snapshotData []byte
	err := tx.QueryRowContext(ctx, `SELECT mode,secret IS NOT NULL,last,snapshot,applied,downloaded,
		remaining,coalesce(problem,'') FROM devices WHERE subject=?`, subject).
		Scan(&r.Mode, &r.Connected, &r.Last, &snapshotData, &r.Applied, &r.Downloaded, &r.Remaining, &r.Problem)
	if errors.Is(err, sql.ErrNoRows) {
		return r, nil
	}
	if err != nil {
		return r, err
	}
	r.Snapshot = snapshotData
	r.Current, r.Previous, err = recentPlans(ctx, tx, subject)
	if err != nil {
		return r, err
	}
	rows, err := tx.QueryContext(ctx, "SELECT event FROM answers WHERE subject=? ORDER BY at DESC,rowid DESC LIMIT 5000", subject)
	if err != nil {
		return r, err
	}
	defer rows.Close()
	for rows.Next() {
		var data []byte
		if err := rows.Scan(&data); err != nil {
			return r, err
		}
		r.Events = append(r.Events, data)
	}
	return r, rows.Err()
}

func (s *server) reports(ctx context.Context) ([]report, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	result := make([]report, 0, len(subjects))
	for _, subject := range subjects {
		r, err := readReport(ctx, tx, subject)
		if err != nil {
			return nil, err
		}
		result = append(result, r)
	}
	return result, tx.Commit()
}
