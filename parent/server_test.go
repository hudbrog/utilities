package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

const (
	origin   = "https://learning.home.arpa"
	pages    = "https://hudbrog.github.io"
	password = "a-long-local-test-password"
)

type fixture struct {
	t      *testing.T
	s      *server
	path   string
	now    time.Time
	cookie *http.Cookie
}

func setup(t *testing.T) *fixture {
	t.Helper()
	f := &fixture{t: t, path: filepath.Join(t.TempDir(), "history.sqlite"), now: time.Now()}
	f.start()
	t.Cleanup(func() { f.s.db.Close() })
	return f
}

func (f *fixture) start() {
	f.t.Helper()
	db, err := openDB(f.path)
	if err != nil {
		f.t.Fatal(err)
	}
	f.s, err = newServer(db, password, origin, pages)
	if err != nil {
		f.t.Fatal(err)
	}
	f.s.now = func() time.Time { return f.now }
	login := f.request("login", object{"password": password}, "", origin)
	cookies := login.Result().Cookies()
	if login.Code != 200 || len(cookies) != 1 || !cookies[0].Secure || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode {
		f.t.Fatal("expected a secure session", login.Code)
	}
	f.cookie = cookies[0]
}

func (f *fixture) request(route string, body any, bearer, from string) *httptest.ResponseRecorder {
	buf, err := json.Marshal(body)
	if err != nil {
		panic(err)
	}
	req := httptest.NewRequest("POST", "/api/"+route, bytes.NewReader(buf))
	req.Header.Set("Origin", from)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Parent", "1")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	} else if from == origin && f.cookie != nil {
		req.AddCookie(f.cookie)
	}
	w := httptest.NewRecorder()
	f.s.ServeHTTP(w, req)
	return w
}

func (f *fixture) check(w *httptest.ResponseRecorder, status int) []byte {
	f.t.Helper()
	if w.Code != status {
		f.t.Fatalf("expected %d, got %d: %s", status, w.Code, w.Body)
	}
	return w.Body.Bytes()
}

func (f *fixture) code(mode string) object {
	f.t.Helper()
	c := object{"subject": "russian", "mode": mode}
	result := f.check(f.request("code", c, "", origin), 200)
	if err := json.Unmarshal(result, &c); err != nil {
		f.t.Fatal(err)
	}
	return c
}

func (f *fixture) pair(mode string) string {
	f.t.Helper()
	c := f.code(mode)
	w := f.request("pair", c, "", pages)
	if w.Header().Get("Access-Control-Allow-Origin") != pages {
		f.t.Fatal("missing origin")
	}
	var result struct{ Token string }
	err := json.Unmarshal(f.check(w, 200), &result)
	if err != nil || len(result.Token) != 64 {
		f.t.Fatal("missing device credential", err)
	}
	f.check(f.request("pair", c, "", pages), 401)
	return result.Token
}

func packet(serial int) object {
	return object{
		"subject": "russian", "serial": serial, "applied": 0, "downloaded": 0, "remaining": 0,
		"snapshot": object{
			"build": "test", "day": "2026-12-22", "due": 1, "parentPinHash": "private",
			"items":  []object{{"id": "дом", "label": "дом", "memory": []any{}}},
			"groups": []object{{"id": "1", "label": "1 класс", "items": []string{"дом"}}},
			"plan":   object{"groups": []string{"1"}, "newPerDay": 3, "sessionSize": 5, "include": []string{}, "exclude": []string{}, "suspend": []string{}},
		},
		"events": []object{{
			"id": "a", "session": "s", "item": "дом", "at": 10, "day": "2026-12-22", "correct": false,
			"kind": "review", "format": "spelling", "picked": "дам", "sttTranscripts": []string{"private"},
		}},
	}
}

func (f *fixture) report() report {
	f.t.Helper()
	var rows []report
	err := json.Unmarshal(f.check(f.request("reports", object{}, "", origin), 200), &rows)
	if err != nil || len(rows) != 3 || rows[1].Subject != "russian" {
		f.t.Fatal("bad reports", err)
	}
	return rows[1]
}

func TestPairingAndRevocation(t *testing.T) {
	f := setup(t)
	c := f.code("managed")
	f.check(f.request("pair", c, "", "https://example.org"), 403)
	f.now = f.now.Add(11 * time.Minute)
	f.check(f.request("pair", c, "", pages), 401)
	token := f.pair("managed")
	f.check(f.request("reports", object{}, token, origin), 401)
	f.check(f.request("reports", object{}, "", pages), 403)
	wrong := packet(1)
	wrong["subject"] = "english"
	f.check(f.request("sync", wrong, token, pages), 401)
	f.check(f.request("revoke", object{"subject": "russian"}, "", origin), 200)
	f.check(f.request("sync", packet(1), token, pages), 401)
	f.check(f.request("logout", object{}, "", origin), 200)
	f.check(f.request("reports", object{}, "", origin), 401)
}

func TestReplaysAndRestart(t *testing.T) {
	f := setup(t)
	token := f.pair("managed")
	f.check(f.request("sync", packet(1), token, pages), 200)
	f.s.db.Close()
	f.start()
	f.check(f.request("sync", packet(1), token, pages), 200)
	newer := packet(3)
	newer["snapshot"].(object)["due"] = 0
	f.check(f.request("sync", newer, token, pages), 200)
	f.check(f.request("sync", packet(2), token, pages), 200)
	r := f.report()
	if !bytes.Contains(r.Snapshot, []byte(`"due":0`)) || len(r.Events) != 1 || !bytes.Contains(r.Events[0], []byte("дам")) {
		t.Fatal("history or snapshot regressed")
	}
	raw := f.check(f.request("reports", object{}, "", origin), 200)
	for _, private := range []string{"private", "parentPinHash", "sttTranscripts", token} {
		if bytes.Contains(raw, []byte(private)) {
			t.Fatal("private data leaked")
		}
	}
	replacement := f.pair("report")
	f.check(f.request("sync", packet(4), token, pages), 401)
	resp := f.check(f.request("sync", packet(1), replacement, pages), 200)
	if bytes.Contains(resp, []byte("update")) || len(f.report().Events) != 1 {
		t.Fatal("replacement lost history or got a managed plan")
	}
	f.check(f.request("publish", object{"subject": "russian", "base": 1}, "", origin), 409)
}

func TestPlanDeliveryAndConcurrentPublication(t *testing.T) {
	f := setup(t)
	token := f.pair("managed")
	f.check(f.request("sync", packet(1), token, pages), 200)
	p := packet(1)["snapshot"].(object)["plan"].(object)
	cmd := object{"subject": "russian", "base": 1, "plan": p}
	p["include"] = []string{"unknown"}
	f.check(f.request("publish", cmd, "", origin), 422)
	p["include"], p["newPerDay"] = []string{}, -1
	f.check(f.request("publish", cmd, "", origin), 422)
	p["newPerDay"] = 2
	done := make(chan int, 2)
	for range 2 {
		go func() { done <- f.request("publish", cmd, "", origin).Code }()
	}
	codes := []int{<-done, <-done}
	slices.Sort(codes)
	if !slices.Equal(codes, []int{200, 409}) {
		t.Fatal(codes)
	}
	next := packet(2)
	delete(next, "snapshot")
	next["applied"], next["downloaded"] = 1, 2
	data := f.check(f.request("sync", next, token, pages), 200)
	row := f.report()
	if !bytes.Contains(data, []byte(`"newPerDay":2`)) || row.Applied != 1 || row.Downloaded != 2 || row.Previous.Revision != 1 {
		t.Fatal("download and application were conflated")
	}
	next["serial"], next["applied"] = 3, 2
	data = f.check(f.request("sync", next, token, pages), 200)
	if bytes.Contains(data, []byte("update")) || f.report().Applied != 2 {
		t.Fatal("applied plan resent")
	}
}

func TestReportingAndRollback(t *testing.T) {
	f := setup(t)
	token := f.pair("report")
	_, err := f.s.db.Exec(`CREATE TRIGGER fail_write BEFORE INSERT ON answers
		BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`)
	if err != nil {
		t.Fatal(err)
	}
	f.check(f.request("sync", packet(1), token, pages), 500)
	if row := f.report(); row.Last != nil || len(row.Events) != 0 || string(row.Snapshot) != "null" {
		t.Fatal("failed write was partially committed")
	}
	if _, err := f.s.db.Exec("DROP TRIGGER fail_write"); err != nil {
		t.Fatal(err)
	}
	f.check(f.request("sync", packet(1), token, pages), 200)
	if row := f.report(); row.Current != nil || len(row.Events) != 1 {
		t.Fatal("unexpected reporting state")
	}
}

func TestOnlineBackup(t *testing.T) {
	f := setup(t)
	token := f.pair("managed")
	f.check(f.request("sync", packet(1), token, pages), 200)
	var buf bytes.Buffer
	if err := backup(f.path, &buf); err != nil {
		t.Fatal(err)
	}
	f.s.db.Close()
	f.path = filepath.Join(t.TempDir(), "restored.sqlite")
	if err := os.WriteFile(f.path, buf.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	f.start()
	f.check(f.request("sync", packet(2), token, pages), 200)
	var result string
	err := f.s.db.QueryRow("PRAGMA integrity_check").Scan(&result)
	if err != nil || result != "ok" || len(f.report().Events) != 1 {
		t.Fatal("bad backup", err)
	}
}

func TestStaticRootsAndPreflight(t *testing.T) {
	f := setup(t)
	f.s.dashboard = fstest.MapFS{"index.html": {Data: []byte("dashboard")}}
	f.s.apps = fstest.MapFS{"russian/index.html": {Data: []byte("russian")}}
	for path, expected := range map[string]string{"/": "dashboard", "/utilities/russian/": "russian"} {
		w := httptest.NewRecorder()
		f.s.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if string(f.check(w, 200)) != expected {
			t.Fatal(path)
		}
	}
	for _, path := range []string{"/utilities/%2e%2e/index.html", "/server.go", "/utilities/"} {
		w := httptest.NewRecorder()
		f.s.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		f.check(w, 404)
	}
	w := httptest.NewRecorder()
	req := httptest.NewRequest("OPTIONS", "/api/sync", nil)
	req.Header.Set("Origin", pages)
	f.s.ServeHTTP(w, req)
	f.check(w, 204)
	if !strings.Contains(w.Header().Get("Access-Control-Allow-Headers"), "Authorization") {
		t.Fatal("missing preflight headers")
	}
}
