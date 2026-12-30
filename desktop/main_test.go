package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestServe(t *testing.T) {
	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path == "/14/1/3" {
			http.NotFound(w, r)
			return
		}
		w.Write([]byte("tuile " + r.URL.Path))
	}))
	defer upstream.Close()
	g, err := newGame(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if g.sources["dem"] == "" || g.sources["fr"] == "" {
		t.Fatal("sources manquantes")
	}
	g.sources["fr"] = upstream.URL + "/{z}/{x}/{y}"
	get := func(host, path string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.Host = host
		w := httptest.NewRecorder()
		g.ServeHTTP(w, r)
		return w
	}
	const here = "127.0.0.1:47813"
	if w := get(here, "/"); w.Code != 200 || w.Body.Len() < 500 {
		t.Fatal("page", w.Code)
	}
	if w := get(here, "/game.js"); w.Header().Get("Content-Type") != "text/javascript" {
		t.Fatal(w.Header())
	}
	for range 2 {
		if w := get(here, "/img/fr/14/1/2"); w.Body.String() != "tuile /14/1/2" {
			t.Fatal(w.Code, w.Body)
		}
	}
	if calls != 1 {
		t.Fatal("la deuxième lecture doit venir du cache", calls)
	}
	if w := get(here, "/img/fr/14/1/3"); w.Code != 502 {
		t.Fatal(w.Code)
	}
	if files, _ := os.ReadDir(g.cache); len(files) != 1 {
		t.Fatal("une erreur ne doit pas être gardée", files)
	}
	if w := get("site-malveillant.example:47813", "/"); w.Code != 403 {
		t.Fatal(w.Code)
	}
	if _, err := os.Stat(filepath.Join(g.cache, "fr_14_1_2")); err != nil {
		t.Fatal(err)
	}
}

func TestTileURL(t *testing.T) {
	if got := tileURL("{z}/{x}/{y} {px} {bbox}", "1", "1", "0"); got != "1/1/0 128 0.000,0.000,20037508.343,20037508.343" {
		t.Fatal(got)
	}
	if got := tileURL("{px}", "14", "0", "0"); got != "256" {
		t.Fatal(got)
	}
}

func TestBadGridIsNotKept(t *testing.T) {
	size := 100
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write(make([]byte, size)) }))
	defer upstream.Close()
	g, err := newGame(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	g.sources["lidar"] = upstream.URL
	if _, err := g.tile("lidar", "14", "1", "1"); err == nil {
		t.Fatal("un message d'erreur a été pris pour du relief")
	}
	size = 262144
	if data, err := g.tile("lidar", "14", "1", "1"); err != nil || len(data) != size {
		t.Fatal(err, len(data))
	}
}

func TestStopsWhenWindowCloses(t *testing.T) {
	g, err := newGame(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(g)
	defer server.Close()
	ctx, closeWindow := context.WithCancel(context.Background())
	defer closeWindow()
	r, _ := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/alive", nil)
	response, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	done := make(chan struct{})
	go func() { g.waitClosed(time.Second, 300*time.Millisecond); close(done) }()
	select {
	case <-done:
		t.Fatal("arrêt alors que la fenêtre est ouverte")
	case <-time.After(1500 * time.Millisecond):
	}
	closeWindow()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("ne s'arrête pas")
	}
}
