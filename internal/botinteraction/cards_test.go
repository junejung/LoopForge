package botinteraction

import (
	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestNotificationCardShowsStructuredReasonAndRequiredAction(t *testing.T) {
	run := domain.Run{WorkflowSnapshot: domain.WorkflowDefinition{Name: "Acceptance LOOP"}, Nodes: map[string]*domain.NodeRun{"review": {Error: "generic runner failed", GateResult: &domain.GateResult{Reason: "Missing rollback plan; cannot approve automatically", ActionRequired: "Add a rollback plan"}}}}
	item := domain.NotificationDelivery{ID: "delivery", NodeID: "review", SourceName: "Plan review", EventType: "waiting"}
	card := notificationCard(run, item, nil, "### Needs manual action\nRequirement: No linked requirement\nLOOP: Acceptance LOOP\nStep: Plan review\ngeneric runner failed")
	body := card["sub_title_text"].(string)
	if !strings.Contains(body, "Missing rollback plan") || !strings.Contains(body, "Add a rollback plan") || strings.Contains(body, "generic") {
		t.Fatal(body)
	}
	if card["main_title"].(map[string]string)["desc"] != "Step: Plan review" {
		t.Fatal(card)
	}
	if len(card["horizontal_content_list"].([]map[string]string)) != 3 {
		t.Fatal(card)
	}
}

// Without a node reason the card falls back to the first content line that
// is not a header field; the LOOP line, and the SOP line of messages queued
// before the rename, are header fields.
func TestNotificationCardReasonSkipsLOOPAndLegacySOPLines(t *testing.T) {
	item := domain.NotificationDelivery{NodeID: "missing", EventType: "failed"}
	for _, label := range []string{"LOOP", "SOP"} {
		reason, _ := cardReason(domain.Run{}, item, "### Step failed\nRequirement: Login improvement\n"+label+": Delivery\nStep: Implement\nBuild failed\nView details: https://p.example")
		if reason != "Build failed" {
			t.Fatalf("%s line: reason = %q", label, reason)
		}
	}
}

// Texts queued before the English wording carry Chinese field labels.
func TestNotificationCardReasonSkipsLegacyChineseHeaderLines(t *testing.T) {
	item := domain.NotificationDelivery{NodeID: "missing", EventType: "failed"}
	for _, label := range []string{"LOOP", "SOP"} {
		// i18n:zh-fixture
		reason, _ := cardReason(domain.Run{}, item, "### 节点失败\n需求：登录优化\n"+label+"：交付\n节点：实现\n构建失败\n查看详情：https://p.example")
		if reason != "构建失败" { // i18n:zh-fixture
			t.Fatalf("%s line: reason = %q", label, reason)
		}
	}
}

// A run without a requirement titles its card with the LOOP name, in the
// English wording and in texts queued before it.
func TestNotificationCardTitleFallsBackToLOOPName(t *testing.T) {
	run := domain.Run{WorkflowSnapshot: domain.WorkflowDefinition{Name: "Delivery LOOP"}, Nodes: map[string]*domain.NodeRun{"n": {Error: "boom"}}}
	item := domain.NotificationDelivery{NodeID: "n", EventType: "failed"}
	for _, content := range []string{
		"### Step failed\nRequirement: No linked requirement\nLOOP: Delivery LOOP",
		"### 节点失败\n需求：未关联需求\nLOOP：Delivery LOOP", // i18n:zh-fixture
	} {
		card := notificationCard(run, item, nil, content)
		if got := card["main_title"].(map[string]string)["title"]; got != "Delivery LOOP" {
			t.Fatalf("title = %q for %q", got, content)
		}
	}
}

func TestNotificationCardFailureAndLengthLimits(t *testing.T) {
	run := domain.Run{WorkflowSnapshot: domain.WorkflowDefinition{Name: "Simulated failure"}, Nodes: map[string]*domain.NodeRun{"fail": {Error: "Run: exit status 1"}}}
	item := domain.NotificationDelivery{NodeID: "fail", EventType: "failed"}
	card := notificationCard(run, item, nil, "### Step failed")
	if !strings.Contains(card["sub_title_text"].(string), "exit status 1") {
		t.Fatal(card)
	}
	// Multi-byte text: the card limits count characters, not bytes.
	run.Nodes["fail"].GateResult = &domain.GateResult{Reason: strings.Repeat("原因", 100), ActionRequired: strings.Repeat("补充", 100)} // i18n:zh-fixture
	body := notificationCard(run, item, nil, "")["sub_title_text"].(string)
	if len([]rune(body)) > 112 || !strings.Contains(body, "Action needed: ") {
		t.Fatal(body)
	}
}

func TestLongCardKeepsContextAndEvidenceInCompanionMessage(t *testing.T) {
	reason := strings.Repeat("Rollback verification is incomplete; cannot approve automatically.\n", 35)
	run := domain.Run{WorkflowSnapshot: domain.WorkflowDefinition{Name: "Backend delivery LOOP"}, Nodes: map[string]*domain.NodeRun{"review": {GateResult: &domain.GateResult{Summary: "Rollback verification missing; owner sign-off needed", Reason: reason, ActionRequired: "Add the rollback drill results", Findings: []domain.GateFinding{{Title: "Rollback test missing", Evidence: "rollback-test.log not found"}}}}}}
	item := domain.NotificationDelivery{NodeID: "review", SourceName: "Release risk review", EventType: "waiting"}
	content := "Requirement: DNS message deduplication and reliable delivery"
	card := notificationCard(run, item, nil, content)
	if !strings.Contains(card["main_title"].(map[string]string)["title"], "DNS") || !strings.Contains(card["sub_title_text"].(string), "owner sign-off") {
		t.Fatal(card)
	}
	detail := notificationCardDetails(run, item, content)
	if !strings.Contains(detail, reason) || !strings.Contains(detail, "rollback-test.log") || !strings.Contains(detail, "Release risk review") {
		t.Fatal(detail)
	}
}

func TestLongDetailsPreserveRunLinkEvenAtMessageLimit(t *testing.T) {
	run := domain.Run{Nodes: map[string]*domain.NodeRun{"fail": {Error: strings.Repeat("完整失败原因。", 4000)}}} // i18n:zh-fixture (multi-byte text at the message size limit)
	link := "https://loopforge-test.example.com/#/runs/run-test"
	text := notificationCardDetails(run, domain.NotificationDelivery{NodeID: "fail"}, "Requirement: Simulated acceptance", link)
	if !strings.HasSuffix(text, "[View run details]("+link+")") || len(text) > 16000 {
		t.Fatalf("missing or oversized link footer: %d", len(text))
	}
	if strings.Contains(notificationCardDetails(run, domain.NotificationDelivery{NodeID: "fail"}, "", "javascript:bad"), "javascript:") {
		t.Fatal("unsafe link")
	}
}

func TestNormalizeRealNestedTemplateCardCallback(t *testing.T) {
	body := json.RawMessage(`{"msgid":"click-real","aibotid":"external","chattype":"single","from":{"userid":"user"},"msgtype":"event","event":{"eventtype":"template_card_event","template_card_event":{"event_key":"retry","task_id":"delivery_abcdef123456"}}}`)
	f := Frame{Cmd: "aibot_event_callback", Body: body}
	f.Headers.RequestID = "original-request"
	item, kind, chat, ok := normalizeIncoming(domain.NotificationBot{ID: "bot", BotID: "external"}, f)
	if !ok || item.Action != "retry" || item.DeliveryID != "delivery" || item.CardTaskID != "delivery_abcdef123456" || kind != "single" || chat != "user" {
		t.Fatalf("%+v %s %s %t", item, kind, chat, ok)
	}
}

func TestPrivateCardCallbackResolvesExactTaskToFrozenRecipient(t *testing.T) {
	store, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	// The inbound path reads the current configuration, so the Bot exists.
	bot := domain.NotificationBot{ID: "bot", BotID: "external", ProjectID: "project", OwnerID: 1, Enabled: true, InteractionEnabled: true}
	if err = store.SaveNotificationBot(bot, "s"); err != nil {
		t.Fatal(err)
	}
	delivery := domain.NotificationDelivery{ID: "delivery", BotID: bot.ID, ProjectID: bot.ProjectID, TargetID: "openid-recipient", TargetType: "single"}
	if err = store.DB.Create(&delivery).Error; err != nil {
		t.Fatal(err)
	}
	card := domain.BotInteraction{ID: repo.BotMessageID(bot.ID, "notification:"+delivery.ID), BotID: bot.ID, Action: "notification", CardTaskID: "delivery_randomnonce", Status: "replied"}
	if err = store.DB.Create(&card).Error; err != nil {
		t.Fatal(err)
	}
	service := New(store)
	for _, test := range []struct{ id, task string }{{"valid", "delivery_randomnonce"}, {"wrong", "delivery_wrongnonce"}} {
		body, _ := json.Marshal(map[string]any{"msgid": test.id, "aibotid": "external", "chattype": "single", "from": map[string]string{"userid": "internal-userid"}, "msgtype": "event", "event": map[string]any{"eventtype": "template_card_event", "template_card_event": map[string]string{"event_key": "retry", "task_id": test.task}}})
		f := Frame{Cmd: "aibot_event_callback", Body: body}
		f.Headers.RequestID = test.id
		service.receive(context.Background(), bot, f, &socket{})
		record, err := store.BotInteraction(repo.BotMessageID(bot.BotID, test.id))
		if err != nil {
			t.Fatal(err)
		}
		conv, err := store.BotConversation(record.ConversationID)
		if err != nil {
			t.Fatal(err)
		}
		want := "internal-userid"
		if test.id == "valid" {
			want = "openid-recipient"
		}
		if conv.ChatID != want || record.SenderID != "internal-userid" {
			t.Fatalf("%s: %+v %+v", test.id, conv, record)
		}
	}
}

func TestCardActionLayoutAdaptsToOperationCount(t *testing.T) {
	all := []map[string]any{{"key": "approve", "text": "Approve", "style": 1}, {"key": "retry", "text": "Retry", "style": 4}, {"key": "reject", "text": "Send back", "style": 4}}
	for count := 1; count <= 3; count++ {
		buttons, menu := notificationCardActions(all[:count])
		if len(buttons) != count || menu != nil {
			t.Fatalf("%v %v", buttons, menu)
		}
		if count == 3 {
			for _, button := range buttons {
				if button["key"] != "reject" && len([]rune(button["text"].(string))) > 8 {
					t.Fatal(button)
				}
			}
			if buttons[2]["text"] != "Rework" || buttons[2]["key"] != "reject" {
				t.Fatal(buttons)
			}
		} else if buttons[0]["text"] != "Approve and continue" {
			t.Fatal(buttons)
		}
		if all[0]["text"] != "Approve" {
			t.Fatal("mutated actions")
		}
	}
}
func TestCardIdentifiesReworkDestination(t *testing.T) {
	run := domain.Run{WorkflowSnapshot: domain.WorkflowDefinition{Nodes: []domain.WorkflowNode{{ID: "prepare", Name: "Prepare plan"}, {ID: "review", RejectTo: "prepare"}}}}
	card := notificationCard(run, domain.NotificationDelivery{NodeID: "review"}, []map[string]any{{"key": "reject"}}, "")
	rows := card["horizontal_content_list"].([]map[string]string)
	if rows[len(rows)-1]["keyname"] != "Rework to" || rows[len(rows)-1]["value"] != "Prepare plan" {
		t.Fatal(rows)
	}
}
