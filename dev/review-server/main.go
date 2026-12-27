// rtc-reviewd stores dev-only page review edits and comments.
//
// The dev site's browser script saves a JSON document per page build via
// PUT /api/review/<build>. Carl reads those documents back from the dev
// server, applies them to the site, and the next image build starts a fresh
// page build (so old items are ignored by the page).
//
// Dev/LAN only: no authentication, no HTML, one small JSON file per build.
package main

import (
	"encoding/json"
	"errors"
	"flag"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

const maxBody = 2 << 20 // 2 MiB

var buildPattern = regexp.MustCompile(`^[A-Za-z0-9._-]{1,40}$`)

type store struct {
	dir string
}

func (s *store) path(build string) string {
	return filepath.Join(s.dir, build+".json")
}

func (s *store) read(build string) ([]byte, error) {
	data, err := os.ReadFile(s.path(build))
	if errors.Is(err, os.ErrNotExist) {
		return []byte(`{"version":1,"build":"` + build + `","items":[],"tombstones":[]}`), nil
	}
	return data, err
}

func (s *store) write(build string, body []byte) error {
	if err := os.MkdirAll(s.dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(s.dir, "."+build+"-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, err := tmp.Write(body); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmpName, s.path(build))
}

func (s *store) list() ([]string, error) {
	entries, err := os.ReadDir(s.dir)
	if errors.Is(err, os.ErrNotExist) {
		return []string{}, nil
	}
	if err != nil {
		return nil, err
	}
	builds := []string{}
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".json") || strings.HasPrefix(name, ".") {
			continue
		}
		build := strings.TrimSuffix(name, ".json")
		if buildPattern.MatchString(build) {
			builds = append(builds, build)
		}
	}
	sort.Strings(builds)
	return builds, nil
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func main() {
	addr := flag.String("addr", "127.0.0.1:9001", "listen address")
	dir := flag.String("store", "/data/review", "directory for per-build review JSON")
	flag.Parse()

	s := &store{dir: *dir}
	if err := os.MkdirAll(s.dir, 0o755); err != nil {
		log.Fatalf("reviewd: store dir: %v", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/api/review", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
			return
		}
		builds, err := s.list()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list builds"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"builds": builds})
	})

	mux.HandleFunc("/api/review/", func(w http.ResponseWriter, r *http.Request) {
		build := strings.TrimPrefix(r.URL.Path, "/api/review/")
		if !buildPattern.MatchString(build) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid build id"})
			return
		}

		switch r.Method {
		case http.MethodGet:
			data, err := s.read(build)
			if err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not read review"})
				return
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(data)
		case http.MethodPut, http.MethodPost:
			body, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
			if err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "could not read body"})
				return
			}
			if len(body) > maxBody {
				writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "review document too large"})
				return
			}
			var parsed map[string]json.RawMessage
			if err := json.Unmarshal(body, &parsed); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON"})
				return
			}
			if err := s.write(build, body); err != nil {
				log.Printf("reviewd: write %s: %v", build, err)
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not save review"})
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "build": build, "savedAt": time.Now().UTC().Format(time.RFC3339)})
		case http.MethodDelete:
			err := os.Remove(s.path(build))
			if err != nil && !errors.Is(err, os.ErrNotExist) {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not delete review"})
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "build": build})
		default:
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		}
	})

	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
	})

	server := &http.Server{
		Addr:              *addr,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      15 * time.Second,
	}
	log.Printf("reviewd listening on %s, store %s", *addr, s.dir)
	if err := server.ListenAndServe(); err != nil {
		log.Fatalf("reviewd: %v", err)
	}
}
