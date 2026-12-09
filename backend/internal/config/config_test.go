package config

import "testing"

func TestHostingDefaults(t *testing.T) {
	t.Setenv("ACCRETION_ADDR", "")
	t.Setenv("ACCRETION_VAPID_SUBJECT", "")
	t.Setenv("PORT", "10000")
	t.Setenv("RENDER_EXTERNAL_URL", "https://accretion.onrender.com")
	t.Setenv("ACCRETION_WEB_DIR", "/srv/web")
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.Addr != ":10000" {
		t.Errorf("Addr = %q, want the platform's PORT", c.Addr)
	}
	if c.VAPIDSubject != "https://accretion.onrender.com" {
		t.Errorf("VAPIDSubject = %q, want the site URL", c.VAPIDSubject)
	}
	if c.WebDir != "/srv/web" {
		t.Errorf("WebDir = %q", c.WebDir)
	}

	t.Setenv("ACCRETION_ADDR", "127.0.0.1:9000")
	t.Setenv("ACCRETION_VAPID_SUBJECT", "mailto:me@example.com")
	if c, _ = Load(); c.Addr != "127.0.0.1:9000" || c.VAPIDSubject != "mailto:me@example.com" {
		t.Errorf("explicit settings lost: Addr %q, subject %q", c.Addr, c.VAPIDSubject)
	}

	t.Setenv("ACCRETION_ADDR", "")
	t.Setenv("ACCRETION_VAPID_SUBJECT", "")
	t.Setenv("PORT", "")
	t.Setenv("RENDER_EXTERNAL_URL", "")
	if c, _ = Load(); c.Addr != ":8080" || c.VAPIDSubject != "mailto:admin@localhost" {
		t.Errorf("defaults: Addr %q, subject %q", c.Addr, c.VAPIDSubject)
	}
}
