package botinteraction

import (
	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"errors"
	"fmt"
	"log"

	"github.com/go-sql-driver/mysql"
)

// A legacy utf8mb3 table cannot store emoji. Preserve a clear terminal reply
// rather than reconnecting with an orphaned running request and no explanation.
func (s *Service) saveReply(item domain.BotInteraction, lease repo.BotLease, reply, detail string) (string, string, error) {
	err := s.Store.SaveBotReply(item, lease, reply, detail)
	if err == nil {
		return reply, detail, nil
	}
	var sqlErr *mysql.MySQLError
	if errors.As(err, &sqlErr) {
		log.Printf("wecom reply persistence failed id=%s mysql_code=%d", item.ID, sqlErr.Number)
		if sqlErr.Number == 1366 || sqlErr.Number == 3988 {
			reply = "The AI reply was generated, but the database cannot store some of its characters. Ask an administrator to upgrade the bot message table to utf8mb4, then send your request again."
			detail = fmt.Sprintf("message save failed: MySQL %d; upgrade the bot_interactions character set to utf8mb4", sqlErr.Number)
			err = s.Store.SaveBotReply(item, lease, reply, detail)
			return reply, detail, err
		}
	} else {
		log.Printf("wecom reply persistence failed id=%s error_type=%T", item.ID, err)
	}
	return reply, detail, err
}
