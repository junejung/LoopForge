package domain

import "strings"

const (
	SOPLaneProduct  = "product"
	SOPLaneFrontend = "frontend"
	SOPLaneBackend  = "backend"
	SOPLaneDesign   = "design"
	SOPLaneRepair   = "repair"
	SOPLaneOther    = "other"
)

// RequirementLaneOrder is the display order for a requirement's role chains.
var RequirementLaneOrder = []string{SOPLaneProduct, SOPLaneFrontend, SOPLaneBackend}

func NormalizeSOPLane(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case SOPLaneProduct, "产品", "prd": // i18n:zh-compat legacy Chinese lane names
		return SOPLaneProduct
	case SOPLaneFrontend, "front", "前端": // i18n:zh-compat
		return SOPLaneFrontend
	case SOPLaneBackend, "back", "后端": // i18n:zh-compat
		return SOPLaneBackend
	case SOPLaneDesign, "设计", "uiux": // i18n:zh-compat
		return SOPLaneDesign
	case SOPLaneRepair, "fix", "issue", "bugfix", "修复", "缺陷": // i18n:zh-compat
		return SOPLaneRepair
	case SOPLaneOther:
		return SOPLaneOther
	default:
		return SOPLaneOther
	}
}

func SOPLaneLabel(lane string) string {
	switch NormalizeSOPLane(lane) {
	case SOPLaneProduct:
		return "Product"
	case SOPLaneFrontend:
		return "Frontend"
	case SOPLaneBackend:
		return "Backend"
	case SOPLaneDesign:
		return "Design"
	case SOPLaneRepair:
		return "Fix"
	default:
		return "Other"
	}
}

// InferSOPLane prefers the explicit field, then ID / name / generic-source tags.
func InferSOPLane(wf WorkflowDefinition) string {
	if strings.TrimSpace(wf.SOPLane) != "" {
		return NormalizeSOPLane(wf.SOPLane)
	}
	parts := []string{wf.ID, wf.Name}
	parts = append(parts, wf.Tags...)
	hay := strings.ToLower(strings.Join(parts, " "))
	switch {
	case strings.Contains(hay, "generic-product") || strings.Contains(hay, "产品交付") || strings.Contains(hay, "product delivery") || // i18n:zh-compat Chinese workflow names
		(strings.Contains(hay, "product") && (strings.Contains(hay, "delivery") || strings.Contains(hay, "prd"))):
		return SOPLaneProduct
	case strings.Contains(hay, "generic-frontend") || strings.Contains(hay, "前端交付") || strings.Contains(hay, "frontend delivery") || // i18n:zh-compat
		(strings.Contains(hay, "frontend") && strings.Contains(hay, "delivery")):
		return SOPLaneFrontend
	case strings.Contains(hay, "generic-design") || strings.Contains(hay, "设计交付") || strings.Contains(hay, "design delivery") || // i18n:zh-compat
		(strings.Contains(hay, "设计") && !strings.Contains(hay, "需求开发")): // i18n:zh-compat
		return SOPLaneDesign
	case strings.Contains(hay, "generic-backend") || strings.Contains(hay, "后端交付") || strings.Contains(hay, "backend delivery") || // i18n:zh-compat
		strings.Contains(hay, "requirement-development") || strings.Contains(hay, "loopforge") ||
		strings.Contains(hay, "需求开发") || strings.Contains(hay, "requirement development"): // i18n:zh-compat
		return SOPLaneBackend
	case strings.Contains(hay, "issue-fix") || strings.Contains(hay, "缺陷修复") || strings.Contains(hay, "bug fix") || // i18n:zh-compat
		(strings.Contains(hay, "修复") && !strings.Contains(hay, "交付")): // i18n:zh-compat
		return SOPLaneRepair
	}
	return SOPLaneOther
}

func IsRequirementWorkItem(issue Issue) bool {
	kind := strings.ToLower(strings.TrimSpace(issue.Kind))
	source := strings.ToLower(strings.TrimSpace(issue.Source))
	if source == "gongfeng" || kind == "issue" {
		return false
	}
	return kind == "requirement" || source == "tapd" || source == "local" || source == ""
}
