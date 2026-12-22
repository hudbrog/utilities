package main

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync"
	"time"
)

type object map[string]any

type requestError struct {
	status  int
	message string
}

func (e *requestError) Error() string { return e.message }

func problem(status int, message string) error {
	return &requestError{status, message}
}

var (
	invalid   = problem(422, "Проверьте данные.")
	forbidden = problem(403, "Доступ запрещён")
)

type pairingCode struct {
	hash    []byte
	mode    string
	expires time.Time
}

type server struct {
	db           *sql.DB
	now          func() time.Time
	publicOrigin string
	appOrigin    string
	passwordHash []byte
	dashboard    fs.FS
	apps         fs.FS

	mu       sync.Mutex // protects sessions, pairing codes and failed login counts
	sessions map[string]time.Time
	codes    map[string]pairingCode
	failed   int
	reset    time.Time
}

func digest(s string) []byte {
	hash := sha256.Sum256([]byte(s))
	return hash[:]
}

func randomHex(n int) (string, error) {
	buf := make([]byte, n)
	_, err := rand.Read(buf)
	return hex.EncodeToString(buf), err
}

func validOrigin(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || u.Scheme+"://"+u.Host != raw {
		return false
	}
	return u.Scheme == "https" || (u.Scheme == "http" && (u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost"))
}

func newServer(db *sql.DB, password, publicOrigin, appOrigin string) (*server, error) {
	if len(password) < 20 {
		return nil, errors.New("set PARENT_PASSWORD to a random password of at least 20 characters")
	}
	if !validOrigin(publicOrigin) || (appOrigin != "" && !validOrigin(appOrigin)) {
		return nil, errors.New("use exact HTTPS origins without paths for PUBLIC_ORIGIN and APP_ORIGIN")
	}
	return &server{
		db: db, now: time.Now, publicOrigin: publicOrigin, appOrigin: appOrigin,
		passwordHash: digest(password), sessions: make(map[string]time.Time), codes: make(map[string]pairingCode),
		dashboard: os.DirFS("dist"), apps: os.DirFS("../dist"),
	}, nil
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Frame-Options", "DENY")
	route, api := strings.CutPrefix(r.URL.Path, "/api/")
	if !api {
		s.serveAsset(w, r)
		return
	}
	data, err := s.api(w, r, route)
	if err == nil && data == nil { // CORS preflight
		w.WriteHeader(http.StatusNoContent)
		return
	}
	status := http.StatusOK
	if err != nil {
		var e *requestError
		if !errors.As(err, &e) {
			log.Printf("parent request failed: %T", err)
			e = &requestError{500, "Ошибка сервера"}
		}
		status, data = e.status, object{"error": e.message}
	}
	h.Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func (s *server) serveAsset(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	root := s.dashboard
	name := strings.TrimPrefix(r.URL.Path, "/")
	if rest, ok := strings.CutPrefix(name, "utilities/"); ok {
		root, name = s.apps, rest
	} else {
		w.Header().Set("Content-Security-Policy", "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'")
	}
	if name == "" || strings.HasSuffix(name, "/") {
		name += "index.html"
	}
	// fs.ReadFile rejects absolute paths and dot components. Never list directories.
	content, err := fs.ReadFile(root, name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	switch {
	case strings.HasSuffix(name, ".js"):
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	case strings.HasSuffix(name, ".webmanifest"):
		w.Header().Set("Content-Type", "application/manifest+json")
	case strings.HasSuffix(name, ".pack"):
		w.Header().Set("Content-Type", "application/octet-stream")
	default:
		if i := strings.LastIndexByte(name, '.'); i >= 0 {
			w.Header().Set("Content-Type", mime.TypeByExtension(name[i:]))
		}
	}
	_, _ = w.Write(content)
}

func readRequest(w http.ResponseWriter, r *http.Request, dst any) error {
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media != "application/json" {
		return problem(415, "Ожидается JSON")
	}
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 8<<20))
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return problem(413, "Слишком много данных")
	}
	if err != nil || !json.Valid(b) {
		return problem(400, "Неверный JSON")
	}
	if err := json.Unmarshal(b, dst); err != nil {
		return invalid
	}
	return nil
}

type command struct {
	Subject  string `json:"subject"`
	Mode     string `json:"mode"`
	Code     string `json:"code"`
	Password string `json:"password"`
	Base     int64  `json:"base"`
	Plan     plan   `json:"plan"`
}

func (s *server) api(w http.ResponseWriter, r *http.Request, route string) (any, error) {
	from := r.Header.Get("Origin")
	device := route == "sync" || route == "pair"
	if device {
		if from != "" && from != s.publicOrigin {
			if from != s.appOrigin {
				return nil, forbidden
			}
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", from)
			h.Set("Vary", "Origin")
			h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			h.Set("Access-Control-Allow-Methods", "POST")
		}
		if r.Method == http.MethodOptions {
			return nil, nil
		}
	} else if from != s.publicOrigin || r.Header.Get("X-Parent") != "1" {
		return nil, forbidden
	}
	if r.Method != http.MethodPost {
		return nil, problem(405, "Ожидается POST")
	}
	if route == "sync" {
		token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok {
			return nil, problem(401, "Подключение отозвано.")
		}
		var packet upload
		if err := readRequest(w, r, &packet); err != nil {
			return nil, err
		}
		return s.sync(r.Context(), token, packet)
	}
	if !device && route != "login" {
		cookie, err := r.Cookie("parent")
		if err != nil || !s.session(cookie.Value, route == "logout") {
			return nil, problem(401, "Войдите снова.")
		}
	}
	var c command
	if err := readRequest(w, r, &c); err != nil {
		return nil, err
	}
	switch route {
	case "reports":
		return s.reports(r.Context())
	case "login":
		return s.login(w, c.Password)
	case "logout":
		s.setCookie(w, "", -1)
		return object{}, nil
	}
	if !slices.Contains(subjects, c.Subject) {
		return nil, invalid
	}
	if route == "publish" {
		return s.publish(r.Context(), c.Subject, c.Base, c.Plan)
	}
	return s.pairing(r, route, c)
}

func (s *server) setCookie(w http.ResponseWriter, value string, age int) {
	http.SetCookie(w, &http.Cookie{
		Name: "parent", Value: value, Path: "/api/", HttpOnly: true,
		Secure: strings.HasPrefix(s.publicOrigin, "https://"), SameSite: http.SameSiteStrictMode, MaxAge: age,
	})
}

func (s *server) session(id string, logout bool) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	valid := s.now().Before(s.sessions[id])
	if logout || !valid {
		delete(s.sessions, id)
	}
	return valid
}

// Called under mu. Share a bounded failure counter across this household.
func (s *server) throttle() error {
	if !s.now().Before(s.reset) {
		s.failed, s.reset = 0, s.now().Add(time.Minute)
	}
	if s.failed >= 20 {
		return problem(429, "Слишком много попыток. Подождите минуту.")
	}
	return nil
}

func (s *server) login(w http.ResponseWriter, password string) (object, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.throttle(); err != nil {
		return nil, err
	}
	if subtle.ConstantTimeCompare(s.passwordHash, digest(password)) != 1 {
		s.failed++
		return nil, problem(401, "Неверный пароль.")
	}
	token, err := randomHex(32)
	if err != nil {
		return nil, err
	}
	now := s.now()
	for key, expires := range s.sessions {
		if !now.Before(expires) {
			delete(s.sessions, key)
		}
	}
	s.sessions[token] = now.Add(12 * time.Hour)
	s.setCookie(w, token, 0)
	return object{}, nil
}

func (s *server) pairing(r *http.Request, route string, c command) (object, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if route == "revoke" {
		delete(s.codes, c.Subject)
		_, err := s.db.ExecContext(r.Context(), "UPDATE devices SET secret=NULL WHERE subject=?", c.Subject)
		return object{}, err
	}
	if c.Mode != "managed" && c.Mode != "report" {
		return nil, invalid
	}
	switch route {
	case "code":
		code, err := randomHex(6)
		if err != nil {
			return nil, err
		}
		code = strings.ToUpper(code)
		s.codes[c.Subject] = pairingCode{digest(code), c.Mode, s.now().Add(10 * time.Minute)}
		return object{"code": code}, nil
	case "pair":
		if err := s.throttle(); err != nil {
			return nil, err
		}
		entry := s.codes[c.Subject]
		if c.Mode != entry.mode || !s.now().Before(entry.expires) || subtle.ConstantTimeCompare(entry.hash, digest(c.Code)) != 1 {
			s.failed++
			return nil, problem(401, "Проверьте предмет, режим и срок действия кода.")
		}
		token, err := randomHex(32)
		if err != nil {
			return nil, err
		}
		if err := s.register(r.Context(), c.Subject, c.Mode, token); err != nil {
			return nil, err
		}
		delete(s.codes, c.Subject)
		return object{"token": token}, nil
	default:
		return nil, problem(404, "Нет такого действия")
	}
}
