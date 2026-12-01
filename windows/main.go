package main

import (
	"encoding/json"
	"flag"
	"os"
	"os/exec"
	"path/filepath"
)

// Set at build time with -ldflags "-X main.defaultURL=...".
var defaultURL = "http://127.0.0.1:3847"

type Config struct {
	URL    string `json:"url"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
}

func loadConfig() Config {
	cfg := Config{
		URL:    defaultURL,
		Width:  1360,
		Height: 860,
	}
	exe, err := os.Executable()
	if err != nil {
		return cfg
	}
	cfgPath := filepath.Join(filepath.Dir(exe), "kajet-config.json")
	data, err := os.ReadFile(cfgPath)
	if err != nil {
		// Create default config next to Kajet.exe for easy customization
		out, _ := json.MarshalIndent(cfg, "", "  ")
		_ = os.WriteFile(cfgPath, out, 0644)
		return cfg
	}
	_ = json.Unmarshal(data, &cfg)
	if cfg.URL == "" {
		cfg.URL = defaultURL
	}
	return cfg
}

func findAppBrowser() string {
	pf := os.Getenv("ProgramFiles")
	pf86 := os.Getenv("ProgramFiles(x86)")
	localApp := os.Getenv("LOCALAPPDATA")

	candidates := []string{
		filepath.Join(pf86, `Microsoft\Edge\Application\msedge.exe`),
		filepath.Join(pf, `Microsoft\Edge\Application\msedge.exe`),
		filepath.Join(pf, `Google\Chrome\Application\chrome.exe`),
		filepath.Join(pf86, `Google\Chrome\Application\chrome.exe`),
		filepath.Join(localApp, `Google\Chrome\Application\chrome.exe`),
		filepath.Join(pf, `BraveSoftware\Brave-Browser\Application\brave.exe`),
		filepath.Join(localApp, `BraveSoftware\Brave-Browser\Application\brave.exe`),
	}
	for _, c := range candidates {
		if c != "" {
			if _, err := os.Stat(c); err == nil {
				return c
			}
		}
	}
	return ""
}

func main() {
	urlFlag := flag.String("url", "", "Override Kajet server URL")
	flag.Parse()

	cfg := loadConfig()
	targetURL := cfg.URL
	if *urlFlag != "" {
		targetURL = *urlFlag
	}

	profileDir := filepath.Join(os.Getenv("LOCALAPPDATA"), "Kajet", "Profile")
	_ = os.MkdirAll(profileDir, 0755)

	if browser := findAppBrowser(); browser != "" {
		cmd := exec.Command(
			browser,
			"--app="+targetURL,
			"--user-data-dir="+profileDir,
			"--window-size=1360,860",
			"--no-first-run",
			"--no-default-browser-check",
		)
		if err := cmd.Start(); err == nil {
			return
		}
	}

	// Fallback: open in default Windows browser
	_ = exec.Command("cmd", "/c", "start", "", targetURL).Start()
}
