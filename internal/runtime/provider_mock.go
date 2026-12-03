package runtime

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"agentflow/internal/domain"
)

type mockProvider struct{ baseProvider }

func (mockProvider) Kind() string { return "mock" }

func (mockProvider) Protocol(ex domain.ExecutorDefinition, sink EventSink) *protocolAdapter {
	return makeProtocolAdapter(ex, sink, protocolGeneric, "generic-json-v1")
}

func (mockProvider) RunBuiltin(ctx context.Context, agent domain.AgentDefinition, prompt string, sink EventSink) (string, bool, error) {
	sessionID := "mock-" + agent.ID
	for _, msg := range []string{"Reading the Agent definition and skill list", "Analyzing the task and constraints", "Generating the result and submitting it for verification"} {
		select {
		case <-ctx.Done():
			return "", true, ctx.Err()
		case <-time.After(240 * time.Millisecond):
		}
		if sink != nil {
			sink(domain.TelemetryEvent{Category: "lifecycle", Name: "agent.progress", Phase: "progress", Provider: "mock", SessionID: sessionID, Message: msg})
		}
	}
	if strings.Contains(prompt, "# 分享通知内容") || strings.Contains(prompt, "# Share notification content") { // i18n:zh-compat (older prompt heading)
		content, _ := json.Marshal(domain.AINotificationContent{Title: "Local notification simulation result", Summary: "The simulated step ran; no real model was called.", Body: "This is a local simulated run result, used to verify message structure, manual confirmation and Bot notification wiring. The actual task status is whatever the platform shows.", Simulated: true})
		return agent.Name + " completed the simulated run.\n\n```notification\n" + string(content) + "\n```", true, nil
	}
	return fmt.Sprintf("%s completed the task: %s", agent.Name, prompt), true, nil
}
