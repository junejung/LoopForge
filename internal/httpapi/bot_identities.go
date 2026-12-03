package httpapi

import (
	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"errors"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"net/url"
	"strings"
	"time"
)

type botIdentityHandlers struct {
	*deps
	// publicURL resolves the platform's external address on each use, so an
	// address a platform administrator saves on the management page applies to
	// the next binding link without a restart.
	publicURL func() string
}

// platformAddress is the resolved external address, empty when unset.
func (h *botIdentityHandlers) platformAddress() string {
	if h == nil || h.publicURL == nil {
		return ""
	}
	return strings.TrimRight(strings.TrimSpace(h.publicURL()), "/")
}

func (h *botIdentityHandlers) currentUser(c *gin.Context) (domain.User, bool) {
	// Binding is an interactive login operation, never a Bearer-token operation.
	if _, ok := bearerToken(c.Request); ok {
		c.JSON(401, gin.H{"error": "sign in on the platform web page to confirm your identity"})
		return domain.User{}, false
	}
	current, ok := h.requestUser(c.Request, false)
	if !ok || current == nil || current.IsGuest || current.ID <= 0 {
		c.JSON(401, gin.H{"error": "sign in to the platform first"})
		return domain.User{}, false
	}
	user, ok := h.repo.User(current.ID)
	if !ok {
		c.JSON(401, gin.H{"error": "platform account not found"})
		return user, false
	}
	return user, true
}

// binding serves the status and claim steps of the web confirmation. Both
// re-check that the configuration still exists and is enabled and that the
// signed-in account may use its project, and return what the page displays:
// channel, Bot, project and the masked original sender.
func (h *botIdentityHandlers) binding(c *gin.Context) {
	user, ok := h.currentUser(c)
	if !ok {
		return
	}
	c.Header("Cache-Control", "no-store")
	var input struct {
		Token string `json:"token"`
	}
	if c.ShouldBindJSON(&input) != nil || len(input.Token) != 64 {
		c.JSON(400, gin.H{"error": "invalid binding link"})
		return
	}
	status, err := h.repo.BotBindingChallengeStatus(input.Token, user.ID, time.Now().UTC())
	if err != nil {
		c.JSON(400, gin.H{"error": err.Error()})
		return
	}
	meta, err := h.bindingMeta(input.Token, user)
	if err != nil {
		c.JSON(403, gin.H{"error": err.Error()})
		return
	}
	if strings.HasSuffix(c.Request.URL.Path, "/claim") && status != "confirmed" {
		if !botBindingSameOrigin(c) {
			c.JSON(403, gin.H{"error": "use the platform binding page"})
			return
		}
		code, err := h.repo.ClaimBotBindingChallenge(input.Token, user.ID, time.Now().UTC())
		if err != nil {
			c.JSON(400, gin.H{"error": err.Error()})
			return
		}
		meta["status"], meta["loginName"], meta["command"] = "claimed", user.LoginName, "/bind "+code
		c.JSON(200, meta)
		return
	}
	meta["status"], meta["loginName"] = status, user.LoginName
	c.JSON(200, meta)
}

// bindingMeta loads the configuration of a link and verifies it is usable by
// user. Legacy WeCom links without a configuration show the channel only.
func (h *botIdentityHandlers) bindingMeta(token string, user domain.User) (gin.H, error) {
	configID, channel, mask, err := h.repo.BotBindingChallengeInfo(token)
	if err != nil {
		return nil, err
	}
	meta := gin.H{"channel": domain.NotificationBot{Channel: channel}.ChannelKind(), "channelName": botChannelName(domain.NotificationBot{Channel: channel}), "sender": mask}
	if configID == "" {
		return meta, nil
	}
	bot, err := h.repo.NotificationBot(configID)
	if err != nil || !bot.Enabled || !bot.InteractionEnabled {
		return nil, errors.New("this bot is disabled or deleted, so the binding link is no longer valid")
	}
	project, ok := h.repo.Project(bot.ProjectID)
	if !ok || !botProjectMember(project, user, h.repo.IsPlatformAdmin(user.LoginName)) {
		return nil, errors.New("the current platform account has no execute permission on this bot's project")
	}
	meta["botName"], meta["projectName"] = bot.Name, project.Name
	return meta, nil
}

// botProjectMember mirrors botExecutionUser: owner, platform admin or a
// non-viewer member.
func botProjectMember(project domain.Project, user domain.User, admin bool) bool {
	if admin || project.OwnerID == user.ID {
		return true
	}
	for _, member := range project.Members {
		if member.UserID == user.ID && !strings.EqualFold(strings.TrimSpace(member.Role), "viewer") {
			return true
		}
	}
	return false
}
func botBindingSameOrigin(c *gin.Context) bool {
	origin, err := url.Parse(c.GetHeader("Origin"))
	return err == nil && (origin.Scheme == "http" || origin.Scheme == "https") && origin.Host == c.Request.Host
}
func (h *botIdentityHandlers) list(c *gin.Context) {
	user, ok := h.currentUser(c)
	if !ok {
		return
	}
	bindings, err := h.repo.BotUserBindings(user.ID)
	if err != nil {
		respond(c, err)
		return
	}
	for i := range bindings {
		if bindings[i].ConfigID != "" {
			if bot, err := h.repo.NotificationBot(bindings[i].ConfigID); err == nil {
				bindings[i].BotName = bot.Name
			}
		}
		if bindings[i].Channel == "" {
			bindings[i].Channel = domain.BotChannelWeCom
		}
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(200, bindings)
}
func (h *botIdentityHandlers) remove(c *gin.Context) {
	user, ok := h.currentUser(c)
	if !ok {
		return
	}
	if !botBindingSameOrigin(c) {
		c.JSON(403, gin.H{"error": "remove the binding from your personal settings"})
		return
	}
	if err := h.repo.RevokeBotUserBinding(c.Param("id"), user.ID, time.Now().UTC()); err != nil {
		c.JSON(404, gin.H{"error": "binding not found"})
		return
	}
	c.Status(204)
}
func botIdentityCommand(content string) string {
	text := strings.TrimSpace(content)
	if strings.HasPrefix(text, "@") {
		if _, rest, ok := strings.Cut(text, " "); ok {
			text = strings.TrimSpace(rest)
		}
	}
	return text
}

// Only platform login nominates an account. The trusted callback from the
// original sender must submit the browser-only code before it takes effect.
func (h *botIdentityHandlers) message(bot domain.NotificationBot, item domain.BotInteraction) (bool, string, error) {
	text := botIdentityCommand(item.Content)
	channel := botChannelName(bot)
	scope := bot.IdentityScope()
	if text == "/unbind" || text == "解除绑定" || strings.EqualFold(text, "unbind account") { // i18n:zh-compat (legacy Chinese command)
		binding, err := h.repo.BotUserBinding(scope, item.SenderID)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return true, "Your " + channel + " account is not linked to a platform account yet. Send \"bind account\" to link one.", nil
		}
		if err != nil {
			return true, "", err
		}
		if err := h.repo.RevokeBotUserBinding(binding.ID, binding.UserID, time.Now().UTC()); err != nil {
			return true, "", err
		}
		return true, "Your " + channel + " account is no longer linked to a platform account, and the old confirmation code is invalid. To link again, send \"bind account\".", nil
	}

	if strings.HasPrefix(text, "/bind ") {
		binding, err := h.repo.ConfirmBotUserBinding(bot, item.SenderID, strings.TrimSpace(strings.TrimPrefix(text, "/bind ")), time.Now().UTC())
		if err != nil {
			return true, err.Error(), nil
		}
		user, ok := h.repo.User(binding.UserID)
		if !ok {
			return true, "Platform account not found. Remove the binding in your personal settings, then link again.", nil
		}
		return true, "Linked to platform account \"" + user.LoginName + "\". From now on, actions use your identity, personal credentials, and project permissions. Resend your last request.", nil
	}
	explicit := text == "绑定账号" || strings.EqualFold(text, "bind account") || text == "/bind" // i18n:zh-compat (legacy Chinese command)
	if explicit {
		if binding, err := h.repo.BotUserBinding(scope, item.SenderID); err == nil {
			if user, ok := h.repo.User(binding.UserID); ok {
				return true, "Already linked to \"" + user.LoginName + "\". Send /unbind or remove the binding in your platform personal settings.", nil
			}
		}
	}
	_, err := h.repo.BotUserBinding(scope, item.SenderID)
	if err == nil {
		return false, "", nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return true, "", err
	}
	address := h.platformAddress()
	if !domain.UsablePublicURL(address) {
		return true, "Link your platform account first. The platform has no public address configured, so a binding link can't be generated. A platform admin needs to set one a user can open under Platform admin → Platform public address.", nil
	}
	token, err := h.repo.NewBotBindingChallenge(bot, item.SenderID, time.Now().UTC(), explicit)
	switch {
	case errors.Is(err, repo.ErrBotBindingPending):
		return true, "Open the binding link from the previous message to finish linking (valid for 15 minutes). To get a new link, send \"bind account\".", nil
	case errors.Is(err, repo.ErrBotBindingRateLimited):
		return true, "Too many binding link requests. Try again later.", nil
	case err != nil:
		return true, "", err
	}
	link := address + "/bot-bind.html#request=" + url.QueryEscape(token)
	if bot.ChannelKind() != domain.BotChannelWeCom {
		// Feishu and DingTalk replies are plain text: Markdown link syntax
		// is shown verbatim and auto-linking swallows the closing bracket,
		// so the URL stands alone on its own line.
		return true, "Link your platform account first. The link is valid for 15 minutes:\n" + link + "\nAfter signing in and confirming, send the /bind confirmation code shown on that page back to this bot. Opening the link alone does not complete the binding.", nil
	}
	return true, "[Link your platform account](" + link + ") first (valid for 15 minutes). After signing in and confirming, send the /bind confirmation code shown on that page back to this bot. Opening the link alone does not complete the binding.", nil
}
