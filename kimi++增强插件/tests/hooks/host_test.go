package plugins

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestLocalHooksPanel(t *testing.T) {
	ctx := context.Background()
	source := os.Getenv("HOOKS_SOURCE")
	if !filepath.IsAbs(source) {
		t.Fatal("missing absolute HOOKS_SOURCE")
	}
	const id = "kimipp.hooks"
	renderer, err := os.ReadFile(filepath.Join(source, "renderer.js"))
	if err != nil {
		t.Fatal(err)
	}
	m, root := testManager(t, func() bool { return false })
	caps := []string{"ui:entry", "ui:right-panel", "config:read", "config:write", "storage", "net:127.0.0.1", "credentials:hooks-local", "commands"}
	p, err := m.Install(ctx, InstallRequest{Root: source, PackageDigest: previewDigest(t, m, source), Capabilities: &caps, ConfirmPrivileged: true})
	if err != nil {
		t.Fatal(err)
	}
	if p.ID != id || p.Enabled || p.Official || p.Source != SourceLocal || p.APIVersion != 2 || len(p.Capabilities) != len(caps) {
		t.Fatalf("unexpected install: %#v", p)
	}
	m = reopen(t, m, root)
	mux := http.NewServeMux()
	m.Register(mux)
	for range 2 {
		if _, err := m.Enable(ctx, id); err != nil {
			t.Fatal(err)
		}
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, APIPrefix+"/plugins/"+id+"/assets/renderer.js", nil))
		var asset struct {
			Source       string
			Capabilities []string
		}
		if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &asset) != nil || asset.Source != string(renderer) || len(asset.Capabilities) != len(caps) {
			t.Fatalf("renderer mismatch, HTTP %d", res.Code)
		}
		if err := m.Disable(ctx, id); err != nil {
			t.Fatal(err)
		}
	}
	if err := m.Uninstall(ctx, id); err != nil {
		t.Fatal(err)
	}
}
