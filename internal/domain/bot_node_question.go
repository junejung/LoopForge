package domain

// NodeAnswerHint tells a chat how to answer a node question. DingTalk does
// not report which message a reply quotes, so it only offers the prefix.
func NodeAnswerHint(channel, chatType string) string {
	hint := `send "answer: your answer"`
	if chatType == "group" {
		hint = `@mention me and send "answer: your answer"`
	}
	if channel != BotChannelDingTalk {
		hint += ", or reply to this message"
	}
	return "How to answer: " + hint + ". Your answer is submitted to this step and the flow continues."
}
