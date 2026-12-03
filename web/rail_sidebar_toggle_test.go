package web

import (
	"os"
	"strings"
	"testing"
)

func TestIconRailHasNoExpandToggle(t *testing.T) {
	htmlRaw, err := os.ReadFile("index.html")
	if err != nil {
		t.Fatal(err)
	}
	html := string(htmlRaw)
	if strings.Contains(html, `id="railSidebarToggle"`) || strings.Contains(html, `data-tooltip="Expand navigation"`) || strings.Contains(html, `aria-label="Expand navigation"`) {
		t.Fatal("icon rail must not offer an expand control")
	}
	bottom := strings.Index(html, `class="rail-bottom"`)
	settings := strings.Index(html, `id="railSettingsEntry"`)
	if bottom < 0 || settings < bottom {
		t.Fatal("settings entry must stay in the icon rail")
	}
	for _, label := range []string{"Templates", "Runs"} {
		if !strings.Contains(html, `<span class="rail-label">`+label+`</span>`) {
			t.Fatalf("%s must be accessible from the icon rail", label)
		}
	}
	if strings.Contains(html, `<span class="rail-label">Scheduled task</span>`) {
		t.Fatal("scheduled tasks belong in the settings sidebar")
	}

	app, err := os.ReadFile("app.js")
	if err != nil {
		t.Fatal(err)
	}
	src := string(app)
	// i18n:zh-compat: the removed legacy Chinese label must stay gone too
	if strings.Contains(src, "railSidebarToggle") || strings.Contains(src, "setPlatformRailExpanded(") || strings.Contains(src, "platform-rail-expanded") || strings.Contains(src, "Icons only") || strings.Contains(src, "只显示图标") {
		t.Fatal("icon rail expand toggle must be removed")
	}

	css, err := os.ReadFile("product-v4.css")
	if err != nil {
		t.Fatal(err)
	}
	sheet := string(css)
	if strings.Contains(sheet, "platform-rail-expanded") || strings.Contains(sheet, "--rail-w: 240px") {
		t.Fatal("icon rail must stay at the icon width")
	}
	if !strings.Contains(sheet, "--rail-w: 56px") || !strings.Contains(sheet, ".platform-rail .rail-label") {
		t.Fatal("icon rail labels stay hidden at the default icon width")
	}
}
