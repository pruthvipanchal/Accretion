// Package webapp serves the built PWA (web/dist) from the API process, so a
// single service can host all of Accretion: the app at "/" and the API under
// "/api", the path the PWA calls by default. Separate hosting (nginx in
// docker-compose, or a static host) does not use this package.
package webapp

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Site serves the files of one built web app.
type Site struct {
	root    fs.FS
	index   []byte
	csp     string
	gz      map[string][]byte // compressed copies of text files, by URL path
	modTime time.Time
}

// New loads the web app in dir. It fails when dir has no index.html, which
// catches a wrong ACCRETION_WEB_DIR at startup rather than at the first visit.
func New(dir string) (*Site, error) {
	s, err := NewFS(os.DirFS(dir))
	if err != nil {
		return nil, fmt.Errorf("web app in %s: %w", dir, err)
	}
	return s, nil
}

// NewFS loads the web app in root.
func NewFS(root fs.FS) (*Site, error) {
	index, err := fs.ReadFile(root, "index.html")
	if err != nil {
		return nil, err
	}
	s := &Site{root: root, index: index, csp: policy(index), gz: map[string][]byte{}, modTime: time.Now()}
	if err := s.compress(); err != nil {
		return nil, err
	}
	return s, nil
}

// Mount serves api under /api and the site everywhere else. Health checks
// also answer at the root, where hosting platforms probe them.
func Mount(api http.Handler, site *Site) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/api/", http.StripPrefix("/api", api))
	mux.Handle("GET /healthz", api)
	mux.Handle("GET /readyz", api)
	mux.Handle("/", site)
	return mux
}

var compressible = map[string]bool{".js": true, ".css": true, ".html": true, ".svg": true, ".json": true, ".webmanifest": true, ".txt": true}

// compress keeps a gzip copy of every text file worth compressing. Built
// assets never change while the process runs, so this happens once.
func (s *Site) compress() error {
	return fs.WalkDir(s.root, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !compressible[path.Ext(name)] {
			return err
		}
		raw, err := fs.ReadFile(s.root, name)
		if err != nil || len(raw) < 1024 {
			return err
		}
		var buf bytes.Buffer
		zw, _ := gzip.NewWriterLevel(&buf, gzip.BestCompression)
		if _, err := zw.Write(raw); err != nil {
			return err
		}
		if err := zw.Close(); err != nil {
			return err
		}
		if buf.Len() < len(raw) {
			s.gz["/"+name] = buf.Bytes()
		}
		return nil
	})
}

var inlineScript = regexp.MustCompile(`(?s)<script>(.*?)</script>`)

// policy is the Content-Security-Policy for the app. The inline script in
// index.html (it picks the theme before first paint) is allowed by hash;
// inline style attributes are allowed because React sets them.
func policy(index []byte) string {
	scripts := []string{"'self'"}
	for _, m := range inlineScript.FindAllSubmatch(index, -1) {
		sum := sha256.Sum256(m[1])
		scripts = append(scripts, "'sha256-"+base64.StdEncoding.EncodeToString(sum[:])+"'")
	}
	return strings.Join([]string{
		"default-src 'self'",
		"script-src " + strings.Join(scripts, " "),
		"style-src 'self' 'unsafe-inline'",
		"img-src 'self' data: blob:",
		"font-src 'self'",
		"connect-src 'self'",
		"manifest-src 'self'",
		"worker-src 'self'",
		"object-src 'none'",
		"base-uri 'self'",
		"form-action 'self'",
		"frame-ancestors 'none'",
	}, "; ")
}

func (s *Site) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
	h.Set("Content-Security-Policy", s.csp)

	p := path.Clean("/" + r.URL.Path)
	if p == "/" || p == "/index.html" {
		s.serveIndex(w, r)
		return
	}
	name := strings.TrimPrefix(p, "/")
	info, err := fs.Stat(s.root, name)
	if err != nil || info.IsDir() {
		if !errors.Is(err, fs.ErrNotExist) && err != nil {
			http.Error(w, "file unavailable", http.StatusInternalServerError)
			return
		}
		// A missing file is a 404; any other path is a route of the app.
		if path.Ext(p) != "" || strings.HasPrefix(p, "/assets/") {
			h.Set("Cache-Control", "no-store")
			http.NotFound(w, r)
			return
		}
		s.serveIndex(w, r)
		return
	}

	switch {
	case strings.HasPrefix(p, "/assets/"):
		h.Set("Cache-Control", "public, max-age=31536000, immutable") // content-hashed names
	case p == "/sw.js" || p == "/manifest.webmanifest":
		h.Set("Cache-Control", "no-cache") // installed apps must see updates
	default:
		h.Set("Cache-Control", "public, max-age=3600")
	}
	if ct := contentType(p); ct != "" {
		h.Set("Content-Type", ct)
	}
	if gz, ok := s.gz[p]; ok {
		h.Add("Vary", "Accept-Encoding")
		if acceptsGzip(r) && r.Header.Get("Range") == "" {
			h.Set("Content-Encoding", "gzip")
			http.ServeContent(w, r, name, s.modTime, bytes.NewReader(gz))
			return
		}
	}
	f, err := s.root.Open(name)
	if err != nil {
		http.Error(w, "file unavailable", http.StatusInternalServerError)
		return
	}
	defer f.Close()
	rs, ok := f.(io.ReadSeeker)
	if !ok {
		raw, err := io.ReadAll(f)
		if err != nil {
			http.Error(w, "file unavailable", http.StatusInternalServerError)
			return
		}
		rs = bytes.NewReader(raw)
	}
	http.ServeContent(w, r, name, info.ModTime(), rs)
}

// types fixes the Content-Type of every kind of file the PWA build makes.
// Go's built-in table lacks some of them (.webmanifest, .woff2), a distroless
// image has no /etc/mime.types to fill the gap, and a gzip copy must never be
// sniffed.
var types = map[string]string{
	".css":         "text/css; charset=utf-8",
	".html":        "text/html; charset=utf-8",
	".ico":         "image/x-icon",
	".js":          "text/javascript; charset=utf-8",
	".json":        "application/json",
	".map":         "application/json",
	".mjs":         "text/javascript; charset=utf-8",
	".png":         "image/png",
	".svg":         "image/svg+xml",
	".txt":         "text/plain; charset=utf-8",
	".webmanifest": "application/manifest+json",
	".webp":        "image/webp",
	".woff":        "font/woff",
	".woff2":       "font/woff2",
}

func contentType(name string) string {
	ext := strings.ToLower(path.Ext(name))
	if t, ok := types[ext]; ok {
		return t
	}
	return mime.TypeByExtension(ext)
}

func (s *Site) serveIndex(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-cache")
	http.ServeContent(w, r, "index.html", s.modTime, bytes.NewReader(s.index))
}

func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		enc, params, _ := strings.Cut(part, ";")
		if !strings.EqualFold(strings.TrimSpace(enc), "gzip") {
			continue
		}
		if q, ok := strings.CutPrefix(strings.TrimSpace(params), "q="); ok {
			v, err := strconv.ParseFloat(strings.TrimSpace(q), 64)
			return err == nil && v > 0
		}
		return true
	}
	return false
}
