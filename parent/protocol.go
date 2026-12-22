package main

import (
	"encoding/json"
	"slices"
	"time"
	"unicode/utf8"
)

// Mirror src/sync/protocol.ts. Persist the typed projection, never the original
// request body. Extra fields such as speech transcripts stay out of SQLite.
var subjects = []string{"english", "russian", "multiplication"}

const maxSafeInteger = 1<<53 - 1

type answer struct {
	ID          string `json:"id"`
	Session     string `json:"session"`
	Item        string `json:"item"`
	At          *int64 `json:"at"`
	Day         string `json:"day"`
	Correct     *bool  `json:"correct"`
	Kind        string `json:"kind"`
	Format      string `json:"format"`
	Direction   string `json:"direction,omitempty"`
	Prompt      string `json:"prompt,omitempty"`
	Expected    string `json:"expected,omitempty"`
	Picked      string `json:"picked,omitempty"`
	Helped      *bool  `json:"helped,omitempty"`
	SpeechIssue *bool  `json:"speechIssue,omitempty"`
	Revision    *int64 `json:"revision,omitempty"`
	Build       string `json:"build,omitempty"`
	Question    string `json:"question,omitempty"`
}

type aliases struct {
	ID string   `json:"id"`
	En []string `json:"en"`
	Ru []string `json:"ru"`
}

type approval struct {
	ID          string   `json:"id"`
	Fingerprint string   `json:"fingerprint"`
	Omit        []string `json:"omit"`
}

type flag struct {
	Key string `json:"key"`
	At  int64  `json:"at"`
}

type plan struct {
	Groups      []string   `json:"groups"`
	Include     []string   `json:"include"`
	Exclude     []string   `json:"exclude"`
	Suspend     []string   `json:"suspend"`
	NewPerDay   *int       `json:"newPerDay"`
	SessionSize int        `json:"sessionSize"`
	Backlog     *int       `json:"backlog"`
	Overrides   []aliases  `json:"overrides"`
	Approvals   []approval `json:"approvals"`
	Resolved    []flag     `json:"resolved"`
}

type memory struct {
	Direction   string `json:"direction,omitempty"`
	Stage       int64  `json:"stage"`
	Failures    int64  `json:"failures"`
	Due         *int64 `json:"due"`
	Seen        int64  `json:"seen"`
	SpeechIssue *bool  `json:"speechIssue,omitempty"`
}

type item struct {
	ID         string   `json:"id"`
	Label      string   `json:"label"`
	Introduced string   `json:"introduced,omitempty"`
	Memory     []memory `json:"memory"`
	En         []string `json:"en,omitempty"`
	Ru         []string `json:"ru,omitempty"`
}

type group struct {
	ID          string   `json:"id"`
	Label       string   `json:"label"`
	Items       []string `json:"items"`
	Fingerprint string   `json:"fingerprint,omitempty"`
	Attention   []string `json:"attention,omitempty"`
}

type snapshot struct {
	Build  string  `json:"build"`
	Day    string  `json:"day"`
	Due    int64   `json:"due"`
	Active string  `json:"active,omitempty"`
	Items  []item  `json:"items"`
	Groups []group `json:"groups"`
	Plan   plan    `json:"plan"`
	Flags  []flag  `json:"flags"`
}

type upload struct {
	Subject    string    `json:"subject"`
	Serial     int64     `json:"serial"`
	Applied    *int64    `json:"applied"`
	Downloaded *int64    `json:"downloaded"`
	Remaining  *int64    `json:"remaining"`
	Problem    string    `json:"problem"`
	Events     []answer  `json:"events"`
	Snapshot   *snapshot `json:"snapshot"`
}

type published struct {
	Revision int64           `json:"revision"`
	Plan     json.RawMessage `json:"plan"`
}

type report struct {
	Subject    string            `json:"subject"`
	Mode       string            `json:"mode"`
	Connected  bool              `json:"connected"`
	Last       *int64            `json:"last"`
	Applied    int64             `json:"applied"`
	Downloaded int64             `json:"downloaded"`
	Remaining  int64             `json:"remaining"`
	Problem    string            `json:"problem,omitempty"`
	Snapshot   json.RawMessage   `json:"snapshot"`
	Current    *published        `json:"current"`
	Previous   *published        `json:"previous"`
	Events     []json.RawMessage `json:"events"`
}

func dayOK(day string) bool {
	_, err := time.Parse(time.DateOnly, day)
	return err == nil
}

func countOK(n int64) bool { return n >= 0 && n <= maxSafeInteger }
func idOK(id string) bool  { return id != "" && utf8.RuneCountInString(id) <= 1024 }

func textsOK(values ...string) bool {
	for _, s := range values {
		if utf8.RuneCountInString(s) > 4096 {
			return false
		}
	}
	return true
}

func idsOK(ids []string) bool {
	if ids == nil || len(ids) > 20000 {
		return false
	}
	for _, id := range ids {
		if !idOK(id) {
			return false
		}
	}
	return true
}

func flagsOK(flags []flag) bool {
	for _, f := range flags {
		if !idOK(f.Key) || !countOK(f.At) {
			return false
		}
	}
	return true
}

func (a answer) valid() bool {
	switch a.Kind {
	case "new", "review", "retry", "endless", "legacy":
	default:
		return false
	}
	return idOK(a.ID) && idOK(a.Item) && idOK(a.Session) && dayOK(a.Day) &&
		a.Correct != nil && a.At != nil && countOK(*a.At) &&
		(a.Direction == "" || a.Direction == "en-ru" || a.Direction == "ru-en") &&
		(a.Revision == nil || countOK(*a.Revision)) &&
		textsOK(a.Format, a.Prompt, a.Expected, a.Picked, a.Build, a.Question)
}

func (u *upload) validate() error {
	if !slices.Contains(subjects, u.Subject) || u.Serial < 1 || !countOK(u.Serial) ||
		u.Applied == nil || !countOK(*u.Applied) || u.Downloaded == nil || !countOK(*u.Downloaded) ||
		u.Remaining == nil || !countOK(*u.Remaining) || u.Events == nil || len(u.Events) > 200 || !textsOK(u.Problem) {
		return invalid
	}
	for _, a := range u.Events {
		if !a.valid() {
			return invalid
		}
	}
	s := u.Snapshot
	if s == nil {
		return nil
	}
	if s.Flags == nil {
		s.Flags = []flag{}
	}
	if !dayOK(s.Day) || !countOK(s.Due) || !textsOK(s.Build) || !flagsOK(s.Flags) ||
		s.Groups == nil || s.Items == nil || (s.Active != "" && !idOK(s.Active)) {
		return invalid
	}
	for _, i := range s.Items {
		if !idOK(i.ID) || !textsOK(i.Label) || i.Memory == nil || !textsOK(i.En...) ||
			!textsOK(i.Ru...) || (i.Introduced != "" && !dayOK(i.Introduced)) {
			return invalid
		}
		for _, m := range i.Memory {
			if !textsOK(m.Direction) || !countOK(m.Stage) || !countOK(m.Failures) ||
				!countOK(m.Seen) || (m.Due != nil && !countOK(*m.Due)) {
				return invalid
			}
		}
	}
	for _, g := range s.Groups {
		if !idOK(g.ID) || !textsOK(g.Label) || !idsOK(g.Items) ||
			(g.Fingerprint != "" && !idOK(g.Fingerprint)) || (g.Attention != nil && !idsOK(g.Attention)) {
			return invalid
		}
	}
	// Historical local choices can refer to cards retired by a curriculum update.
	// Accept the snapshot for reporting. Check references when publishing changes.
	return s.Plan.validate(u.Subject, nil)
}

func (p *plan) validate(subject string, catalogue *snapshot) error {
	if p.NewPerDay == nil || *p.NewPerDay < 0 || *p.NewPerDay > 50 ||
		p.SessionSize < 1 || p.SessionSize > 100 || (p.Backlog != nil && (*p.Backlog < 0 || *p.Backlog > 500)) ||
		!idsOK(p.Groups) || !idsOK(p.Include) || !idsOK(p.Exclude) || !idsOK(p.Suspend) || !flagsOK(p.Resolved) {
		return invalid
	}
	if subject == "english" {
		if p.SessionSize < 2 || *p.NewPerDay > 20 {
			return invalid
		}
	} else if len(p.Approvals)+len(p.Overrides)+len(p.Resolved) > 0 {
		return invalid
	}
	if p.Approvals == nil {
		p.Approvals = []approval{}
	}
	if p.Overrides == nil {
		p.Overrides = []aliases{}
	}
	if p.Resolved == nil {
		p.Resolved = []flag{}
	}
	for _, a := range p.Overrides {
		if !idOK(a.ID) || a.En == nil || a.Ru == nil || len(a.En) > 100 ||
			len(a.Ru) > 100 || !textsOK(a.En...) || !textsOK(a.Ru...) {
			return invalid
		}
	}
	for _, a := range p.Approvals {
		if !idOK(a.ID) || !idOK(a.Fingerprint) || !idsOK(a.Omit) {
			return invalid
		}
	}
	if catalogue == nil {
		return nil
	}

	groups := make(map[string]group)
	available := make(map[string]bool)
	approved := make(map[string]bool)
	for _, g := range catalogue.Groups {
		groups[g.ID] = g
		if g.Fingerprint == "" {
			for _, id := range g.Items {
				available[id] = true
			}
		}
	}
	for _, a := range p.Approvals {
		g, ok := groups[a.ID]
		if !ok || approved[a.ID] || (g.Fingerprint != "" && g.Fingerprint != a.Fingerprint) {
			return problem(422, "Состав блока изменился. Проверьте слова ещё раз.")
		}
		approved[a.ID] = true
		if g.Fingerprint == "" {
			continue // Approval was already applied by the device.
		}
		omit := make(map[string]bool)
		for _, id := range a.Omit {
			omit[id] = true
		}
		kept := 0
		for _, id := range g.Items {
			if omit[id] {
				delete(omit, id)
			} else {
				available[id] = true
				kept++
			}
		}
		if len(omit) > 0 || kept == 0 {
			return problem(422, "Пустой или неизвестный блок.")
		}
	}
	for _, id := range p.Groups {
		if g, ok := groups[id]; !ok || (g.Fingerprint != "" && !approved[id]) {
			return problem(422, "Сначала проверьте и одобрите блок.")
		}
	}
	seen := make(map[string]bool)
	for _, list := range [][]string{p.Include, p.Exclude, p.Suspend} {
		for _, id := range list {
			if !available[id] || seen[id] {
				return problem(422, "Проверьте выбор слов и примеров.")
			}
			seen[id] = true
		}
	}
	for _, a := range p.Overrides {
		if !available[a.ID] {
			return invalid
		}
	}
	return nil
}
