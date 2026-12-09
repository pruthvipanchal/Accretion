package webapp

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/base64"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

const themeScript = "\n      document.documentElement.dataset.theme = 'dark'\n    "

var indexHTML = "<!doctype html><html><head><script>" + themeScript + "</script></head><body><div id=root></div>" +
	`<script type="module" src="/assets/index-abc.js"></script></body></html>`

func site(t *testing.T) http.Handler {
	t.Helper()
	big := strings.Repeat("console.log('accretion');\n", 200)
	s, err := NewFS(fstest.MapFS{
		"index.html":           {Data: []byte(indexHTML)},
		"assets/index-abc.js":  {Data: []byte(big)},
		"assets/font.woff2":    {Data: []byte("wOF2")},
		"sw.js":                {Data: []byte("self.addEventListener('fetch', () => {})")},
		"manifest.webmanifest": {Data: []byte(`{"name":"Accretion"}`)},
		"icons/icon-192.png":   {Data: []byte("png")},
	})
	if err != nil {
		t.Fatal(err)
	}
	api := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"path":"`+r.URL.Path+`"}`)
	})
	return Mount(api, s)
}

func get(t *testing.T, h http.Handler, target string, hdr ...string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, target, nil)
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestAPIIsMountedUnderPrefix(t *testing.T) {
	h := site(t)
	for target, want := range map[string]string{"/api/v1/me": "/v1/me", "/api/healthz": "/healthz", "/healthz": "/healthz", "/readyz": "/readyz"} {
		rec := get(t, h, target)
		if !strings.Contains(rec.Body.String(), `"path":"`+want+`"`) {
			t.Errorf("%s reached %q, want the API at %s", target, rec.Body.String(), want)
		}
	}
}

func TestAppRoutesFallBackToIndex(t *testing.T) {
	h := site(t)
	for _, target := range []string{"/", "/index.html", "/insights", "/habits/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/edit", "/icons/"} {
		rec := get(t, h, target)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `<div id=root>`) {
			t.Errorf("%s: status %d, body %.40q; want index.html", target, rec.Code, rec.Body.String())
		}
		if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
			t.Errorf("%s: Cache-Control %q, want no-cache", target, got)
		}
	}
}

func TestMissingFilesAre404(t *testing.T) {
	h := site(t)
	for _, target := range []string{"/assets/index-old.js", "/assets/gone", "/favicon.ico", "/robots.txt"} {
		rec := get(t, h, target)
		if rec.Code != http.StatusNotFound {
			t.Errorf("%s: status %d, want 404", target, rec.Code)
		}
		if got := rec.Header().Get("Cache-Control"); got != "no-store" {
			t.Errorf("%s: Cache-Control %q, want no-store", target, got)
		}
	}
	// Paths are cleaned before they reach the file system: the mux redirects
	// to the clean path, which is just a route of the app.
	if rec := get(t, h, "/../../etc/passwd"); rec.Code != http.StatusMovedPermanently || rec.Header().Get("Location") != "/etc/passwd" {
		t.Errorf("/../../etc/passwd: status %d, Location %q", rec.Code, rec.Header().Get("Location"))
	}
	if rec := get(t, h, "/etc/passwd"); !strings.Contains(rec.Body.String(), "<div id=root>") {
		t.Errorf("/etc/passwd: got %.40q, want the app", rec.Body.String())
	}
}

func TestCaching(t *testing.T) {
	h := site(t)
	cases := map[string]string{
		"/assets/font.woff2":    "public, max-age=31536000, immutable",
		"/sw.js":                "no-cache",
		"/manifest.webmanifest": "no-cache",
		"/icons/icon-192.png":   "public, max-age=3600",
	}
	for target, want := range cases {
		rec := get(t, h, target)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: status %d", target, rec.Code)
		}
		if got := rec.Header().Get("Cache-Control"); got != want {
			t.Errorf("%s: Cache-Control %q, want %q", target, got, want)
		}
	}
	for target, want := range map[string]string{
		"/manifest.webmanifest": "application/manifest+json",
		"/assets/font.woff2":    "font/woff2",
		"/sw.js":                "text/javascript; charset=utf-8",
	} {
		if ct := get(t, h, target).Header().Get("Content-Type"); ct != want {
			t.Errorf("%s: Content-Type %q, want %q", target, ct, want)
		}
	}
}

func TestGzip(t *testing.T) {
	h := site(t)
	plain := get(t, h, "/assets/index-abc.js")
	zipped := get(t, h, "/assets/index-abc.js", "Accept-Encoding", "br, gzip")
	if zipped.Header().Get("Content-Encoding") != "gzip" || plain.Header().Get("Content-Encoding") != "" {
		t.Fatalf("Content-Encoding: zipped %q, plain %q", zipped.Header().Get("Content-Encoding"), plain.Header().Get("Content-Encoding"))
	}
	if zipped.Header().Get("Vary") != "Accept-Encoding" || plain.Header().Get("Vary") != "Accept-Encoding" {
		t.Errorf("Vary: zipped %q, plain %q", zipped.Header().Get("Vary"), plain.Header().Get("Vary"))
	}
	if ct := zipped.Header().Get("Content-Type"); ct != "text/javascript; charset=utf-8" {
		t.Errorf("gzip copy has Content-Type %q", ct)
	}
	zr, err := gzip.NewReader(bytes.NewReader(zipped.Body.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(zr)
	if !bytes.Equal(body, plain.Body.Bytes()) || zipped.Body.Len() >= plain.Body.Len() {
		t.Errorf("gzip body does not match the file (%d vs %d bytes)", zipped.Body.Len(), plain.Body.Len())
	}
	if get(t, h, "/assets/index-abc.js", "Accept-Encoding", "gzip;q=0").Header().Get("Content-Encoding") != "" {
		t.Error("gzip;q=0 must not get gzip")
	}
	if get(t, h, "/assets/index-abc.js", "Accept-Encoding", "gzip", "Range", "bytes=0-9").Code != http.StatusPartialContent {
		t.Error("range requests are served from the plain file")
	}
}

func TestSecurityHeadersAllowTheThemeScript(t *testing.T) {
	rec := get(t, site(t), "/")
	csp := rec.Header().Get("Content-Security-Policy")
	sum := sha256.Sum256([]byte(themeScript))
	if !strings.Contains(csp, "'sha256-"+base64.StdEncoding.EncodeToString(sum[:])+"'") {
		t.Errorf("CSP %q does not allow the inline theme script", csp)
	}
	for _, want := range []string{"default-src 'self'", "frame-ancestors 'none'", "object-src 'none'"} {
		if !strings.Contains(csp, want) {
			t.Errorf("CSP lacks %q", want)
		}
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" || rec.Header().Get("X-Frame-Options") != "DENY" {
		t.Error("missing security headers")
	}
}

func TestOnlyReads(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "/insights", strings.NewReader("{}"))
	rec := httptest.NewRecorder()
	site(t).ServeHTTP(rec, req)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("POST to the site: status %d, want 405", rec.Code)
	}
}

func TestNewNeedsIndex(t *testing.T) {
	if _, err := New(t.TempDir()); err == nil {
		t.Error("New accepted a directory without index.html")
	}
}
