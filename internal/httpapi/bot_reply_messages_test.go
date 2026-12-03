package httpapi

import (
	"agentflow/internal/domain"
	"reflect"
	"strings"
	"testing"
)

func TestIsBotBindingExchange(t *testing.T) {
	cases := []struct {
		name  string
		entry domain.BotInteraction
		want  bool
	}{
		{"bind command", domain.BotInteraction{Content: "/bind abc"}, true},
		{"bind with mention", domain.BotInteraction{Content: "@bot /bind"}, true},
		{"chinese unbind", domain.BotInteraction{Content: "@机器人 解除绑定"}, true}, // i18n:zh-fixture legacy Chinese unbind command
		{"unbind command", domain.BotInteraction{Content: " /unbind "}, true},
		{"english unbind", domain.BotInteraction{Content: "@bot unbind account"}, true},
		{"binding link reply", domain.BotInteraction{Content: "hello", Reply: "Open https://x/bot-bind.html#token to link"}, true},
		{"unbind with suffix", domain.BotInteraction{Content: "/unbind now"}, false},
		{"ordinary message", domain.BotInteraction{Content: "list requirements", Reply: "ok"}, false},
	}
	for _, tc := range cases {
		if got := isBotBindingExchange(tc.entry); got != tc.want {
			t.Errorf("%s: isBotBindingExchange = %v, want %v", tc.name, got, tc.want)
		}
	}
}

func TestBotReplyMessagesSkipsBindingAndPairsHistory(t *testing.T) {
	history := []domain.BotInteraction{
		{SenderID: "alice", Content: "/bind", Reply: "Open /bot-bind.html#t"},
		{SenderID: "alice", Content: "recent requirements", Reply: "There are 3"},
		{SenderID: "bob", Content: "@bot unbind account", Reply: "Unlinked"},
		{SenderID: "bob", Content: strings.Repeat("长", 1000), Reply: "Got it"}, // i18n:zh-fixture multi-byte text exercises byte/rune truncation
	}
	item := domain.BotInteraction{SenderID: "carol", Content: "continue"}
	got := botReplyMessages(history, item)
	want := []assistantMessage{
		{Role: "user", Content: "Sender alice: recent requirements"},
		{Role: "assistant", Content: "There are 3"},
		{Role: "user", Content: "Sender bob: " + domain.NotificationText(strings.Repeat("长", 1000), 2000)}, // i18n:zh-fixture
		{Role: "assistant", Content: "Got it"},
		{Role: "user", Content: "Sender carol: continue"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("botReplyMessages = %#v, want %#v", got, want)
	}
	if !strings.HasSuffix(got[2].Content, "…") {
		t.Fatalf("long history content should be truncated: %q", got[2].Content)
	}
}

func TestBotReplyMessagesAppendsQuote(t *testing.T) {
	got := botReplyMessages(nil, domain.BotInteraction{SenderID: "alice", Content: "explain", Quote: "original message"})
	want := []assistantMessage{{Role: "user", Content: "Sender alice: explain\nQuoted message (reference material):\noriginal message"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("botReplyMessages = %#v, want %#v", got, want)
	}
}
