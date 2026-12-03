package repo

import (
	"agentflow/internal/domain"
	"fmt"
)

func (r *CatalogRepo) validateWorkflowNotifications(w domain.WorkflowDefinition) error {
	runBots := map[string]bool{}
	if len(w.Notifications) > 1 {
		return fmt.Errorf("each LOOP can have only one notification bot")
	}
	if len(w.Notifications) > 0 {
		if w.ProjectID == "" || w.Shared || w.Generic {
			return fmt.Errorf("notification bindings can only be saved in this project's flows; copy the shared template first")
		}
		if err := r.notifications.ValidateNotificationBindings(w.ProjectID, w.Notifications, false); err != nil {
			return err
		}
		for _, b := range w.Notifications {
			if b.Scope != "run" || len(b.Events) != 1 || b.Events[0] != "succeeded" {
				return fmt.Errorf("LOOP notifications only support completion of the whole LOOP")
			}
			runBots[b.BotID] = true
		}
	}
	for _, node := range w.Nodes {
		if len(node.Notifications) == 0 {
			continue
		}
		if node.Type != "agent" {
			return fmt.Errorf("only Agent steps can have notifications")
		}
		if w.ProjectID == "" || w.Shared || w.Generic {
			return fmt.Errorf("notification bindings can only be saved in this project's flows; copy the shared template first")
		}
		if err := r.notifications.ValidateNotificationBindings(w.ProjectID, node.Notifications, false); err != nil {
			return err
		}
		for _, binding := range node.Notifications {
			if binding.Scope == "run" {
				if runBots[binding.BotID] {
					return fmt.Errorf("flow-scoped notifications for the same bot can only be configured once")
				}
				runBots[binding.BotID] = true
			}
		}
	}
	return nil
}
