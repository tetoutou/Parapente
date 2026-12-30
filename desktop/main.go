// Version ordinateur : le jeu est servi depuis le programme et s'ouvre dans une
// fenêtre dédiée du navigateur (Edge, Chrome...). Tout s'arrête quand on la ferme.
package main

import (
	"embed"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

//go:embed www
var assets embed.FS

const (
	address    = "127.0.0.1:47813" // fixe, pour que les réglages soient retrouvés
	agent      = "parapente-game/0.13"
	cacheLimit = 2 << 30
	windAPI    = "https://api.openwindmap.org/v1/live-with-meta/"
	meteoAPI   = "https://api.met.no/weatherapi/locationforecast/2.0/compact?"
	searchAPI  = "https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=fr&q="
)

var tilePath = regexp.MustCompile(`^/(?:img/)?([a-z0-9]+)/(\d{1,2})/(\d{1,8})/(\d{1,8})$`)

type game struct {
	sources map[string]string
	cache   string
	client  *http.Client
	files   http.Handler
	windows atomic.Int32 // fenêtres du jeu ouvertes
	seen    atomic.Bool
}

func newGame(cache string) (*game, error) {
	www, err := fs.Sub(assets, "www")
	if err != nil {
		return nil, err
	}
	raw, err := fs.ReadFile(www, "tiles.json")
	if err != nil {
		return nil, err
	}
	g := &game{cache: cache, client: &http.Client{Timeout: 30 * time.Second}, files: http.FileServerFS(www)}
	if err := json.Unmarshal(raw, &g.sources); err != nil {
		return nil, err
	}
	return g, os.MkdirAll(cache, 0o755)
}

func (g *game) fetch(address string) ([]byte, error) {
	request, err := http.NewRequest(http.MethodGet, address, nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set("User-Agent", agent)
	response, err := g.client.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s", response.Status)
	}
	return io.ReadAll(io.LimitReader(response.Body, 32<<20))
}

// tileURL remplit l'adresse d'une tuile. {bbox} : emprise en mètres (EPSG:3857) ; {px} : taille demandée.
func tileURL(template, z, x, y string) string {
	zoom, _ := strconv.Atoi(z)
	column, _ := strconv.Atoi(x)
	row, _ := strconv.Atoi(y)
	const half = 20037508.342789244
	size := 2 * half / math.Pow(2, float64(zoom))
	west, north := float64(column)*size-half, half-float64(row)*size
	px := "256"
	if zoom <= 13 {
		px = "128"
	}
	return strings.NewReplacer("{z}", z, "{x}", x, "{y}", y, "{px}", px,
		"{bbox}", fmt.Sprintf("%.3f,%.3f,%.3f,%.3f", west, north-size, west+size, north)).Replace(template)
}

func (g *game) tile(source, z, x, y string) ([]byte, error) {
	file := filepath.Join(g.cache, source+"_"+z+"_"+x+"_"+y)
	if data, err := os.ReadFile(file); err == nil {
		now := time.Now()
		os.Chtimes(file, now, now)
		return data, nil
	}
	data, err := g.fetch(tileURL(g.sources[source], z, x, y))
	if err != nil {
		return nil, err
	}
	// Altitudes brutes : toute autre taille est un message d'erreur, à ne pas garder.
	if (source == "lidar" || source == "rge") && len(data) != 65536 && len(data) != 262144 {
		return nil, fmt.Errorf("relief illisible : %d octets", len(data))
	}
	// Écriture à part puis renommage : jamais de tuile à moitié écrite dans le cache.
	if partial, err := os.CreateTemp(g.cache, "partial"); err == nil {
		_, err = partial.Write(data)
		if closed := partial.Close(); err != nil || closed != nil || os.Rename(partial.Name(), file) != nil {
			os.Remove(partial.Name())
		}
	}
	return data, nil
}

func (g *game) trimCache() {
	entries, _ := os.ReadDir(g.cache)
	var files []fs.FileInfo
	var total int64
	for _, e := range entries {
		if info, err := e.Info(); err == nil && !info.IsDir() {
			files = append(files, info)
			total += info.Size()
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].ModTime().Before(files[j].ModTime()) })
	for _, f := range files {
		if total <= cacheLimit {
			return
		}
		if os.Remove(filepath.Join(g.cache, f.Name())) == nil {
			total -= f.Size()
		}
	}
}

func (g *game) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Seul le jeu, ouvert sur cet ordinateur, a le droit de se servir du programme.
	if host, _, _ := net.SplitHostPort(r.Host); host != "127.0.0.1" || r.Method != http.MethodGet {
		http.Error(w, "refusé", http.StatusForbidden)
		return
	}
	var data []byte
	var err error
	query := r.URL.Query()
	tile := tilePath.FindStringSubmatch(r.URL.Path)
	switch {
	case r.URL.Path == "/alive":
		g.alive(w, r)
		return
	case r.URL.Path == "/search":
		data, err = g.fetch(searchAPI + url.QueryEscape(query.Get("q")))
	case r.URL.Path == "/wind":
		data, err = g.fetch(windAPI + url.PathEscape(query.Get("id")))
	case r.URL.Path == "/meteo":
		data, err = g.fetch(meteoAPI + url.Values{
			"lat": {query.Get("lat")}, "lon": {query.Get("lon")}, "altitude": {query.Get("alt")}}.Encode())
	case tile != nil && g.sources[tile[1]] != "":
		data, err = g.tile(tile[1], tile[2], tile[3], tile[4])
		if err == nil {
			w.Header().Set("Cache-Control", "max-age=86400")
		}
	default:
		w.Header().Set("Cache-Control", "no-cache")
		if strings.HasSuffix(r.URL.Path, ".js") { // le registre de Windows peut donner un mauvais type
			w.Header().Set("Content-Type", "text/javascript")
		}
		g.files.ServeHTTP(w, r)
		return
	}
	if err != nil {
		http.Error(w, "indisponible", http.StatusBadGateway)
		return
	}
	w.Write(data)
}

// alive garde une connexion ouverte tant que la fenêtre du jeu existe.
func (g *game) alive(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/event-stream")
	fmt.Fprint(w, "retry: 1000\n\n")
	http.NewResponseController(w).Flush()
	g.windows.Add(1)
	g.seen.Store(true)
	<-r.Context().Done()
	g.windows.Add(-1)
}

// waitClosed rend la main quand la fenêtre du jeu est fermée depuis plusieurs secondes.
func (g *game) waitClosed(start, grace time.Duration) {
	last := time.Now().Add(start)
	for {
		if g.windows.Load() > 0 {
			last = time.Now().Add(grace)
		} else if time.Now().After(last) {
			return
		}
		time.Sleep(200 * time.Millisecond)
	}
}

func browsers() []string {
	switch runtime.GOOS {
	case "windows":
		var list []string
		for _, app := range []string{`Microsoft\Edge\Application\msedge.exe`, `Google\Chrome\Application\chrome.exe`} {
			for _, base := range []string{"ProgramFiles(x86)", "ProgramFiles", "LocalAppData"} {
				if dir := os.Getenv(base); dir != "" {
					list = append(list, filepath.Join(dir, app))
				}
			}
		}
		return list
	case "darwin":
		return []string{
			"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
		}
	}
	return []string{"google-chrome", "chromium", "chromium-browser", "microsoft-edge"}
}

func openWindow(page, profile string) error {
	for _, name := range browsers() {
		path, err := exec.LookPath(name)
		if err != nil {
			continue
		}
		args := []string{"--app=" + page, "--user-data-dir=" + profile, "--start-maximized", "--no-first-run",
			"--no-default-browser-check", "--force_high_performance_gpu"}
		if exec.Command(path, args...).Start() == nil {
			return nil
		}
	}
	// Pas de navigateur connu : on ouvre celui choisi par l'utilisateur.
	switch runtime.GOOS {
	case "windows":
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", page).Start()
	case "darwin":
		return exec.Command("open", page).Start()
	}
	return exec.Command("xdg-open", page).Start()
}

func main() {
	base, err := os.UserCacheDir()
	if err != nil {
		base = os.TempDir()
	}
	base = filepath.Join(base, "Parapente")
	profile := filepath.Join(base, "fenetre")

	listener, err := net.Listen("tcp", address)
	if err != nil {
		// Le jeu tourne sans doute déjà : on lui ouvre une fenêtre.
		if openWindow("http://"+address+"/", profile) != nil {
			os.Exit(1)
		}
		return
	}
	g, err := newGame(filepath.Join(base, "cartes"))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	go g.trimCache()
	go http.Serve(listener, g)
	if err := openWindow("http://"+address+"/", profile); err != nil {
		fmt.Fprintln(os.Stderr, "Ouvre http://"+address+"/ dans un navigateur.")
	}
	g.waitClosed(2*time.Minute, 10*time.Second)
}
