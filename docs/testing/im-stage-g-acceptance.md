# Stage G Acceptance Record: Proactive Notifications, DingTalk Expired-Reply Resend, WeCom Web Confirmation

Corresponds to sections 9 and 10 (Stage G) of the proposal `docs/proposals/enterprise-im.md` and section 8 of the operations guide `docs/im-channels.md`. Status values: Passed, Failed, Not run, Blocked. All times are Beijing time.

## 1. Pinned acceptance commit

| Item | Value |
| --- | --- |
| Branch | `feature/enterprise-im` |
| Code commits | `32e8eea` (proactive notifications), `03f9541` (DingTalk expired-reply resend), `74bbc34` (WeCom web confirmation), `f86881a` (confirmation page embedded in the binary) |
| Acceptance commit | `f86881a`, with only documentation commits afterwards |
| Upgrade | No manual migration script; the incremental DDL at startup adds columns and creates `bot_pending_drafts`; see handbook section 8.4 |

## 2. Automated results (2026-11-19)

| Scope | Environment | Result |
| --- | --- | --- |
| Feishu proactive send: open_id, `uuid` passthrough, refusal and missing target | Local machine, `-race` | Passed |
| DingTalk proactive send: token cache and refetch after rotation, 401 clears the cache, `invalidStaffIdList`, `flowControlledStaffIdList`, 429, 5xx, unrecognized response, credentials rejected | Local machine, `-race` | Passed |
| Notification service: test-send verification (an unknown result does not count as verified), the three kinds of LOOP notifications delivered under a notification-only configuration, Feishu unknown result retried with the same key, DingTalk unknown result stops at `send_unknown`, resumed claim after interruption (DingTalk does not resend, Feishu resends within the window), an unsent message does not keep a start time, sending stops and verification is cleared after unbinding, stale waiting notifications are not sent, manual confirmation and resend (new generation, new key), migrate or cancel when switching recipients | Local machine, `-race` | Passed |
| HTTP: an unbound member cannot be chosen, an unknown test send is not saved, re-saving the same recipient does not re-test, pending notifications need an explicit choice, mark as received, the test button re-sends the test | Local machine | Passed |
| DingTalk expired reply switched to proactive direct message: unverified and different accounts rejected, new generation and new key, goes through PushSender rather than the webhook, repeated click does not resend; the availability flag and 409 at the HTTP layer | Local machine, `-race` | Passed |
| WeCom web confirmation: not executed before confirmation, others cannot view or confirm, cross-origin requests rejected, confirmation executes only once, repeated click returns the current state, cancel, voided after permission revocation, unbinding, and mode switch, DingTalk cannot choose web confirmation | Local machine, `-race` | Passed |
| Draft state machine: of 8 concurrent confirmations only 1 succeeds, an interrupted execution becomes pending review and cannot run again, expiry, rejected after parameters are modified | Local SQLite; MariaDB | Passed |
| Stage G statement integration test `TestMySQLStageGPushAndDrafts` | MariaDB (local) | Passed |
| All `internal/repo` MySQL cases | MariaDB (local) | New cases pass; `TestMySQLReadsObserveExternalChangesWithoutReload` fails the same as the baseline; `TestMySQLAssistantParticipantProjectionReadOnly` uses `CAST(? AS JSON)`, which MariaDB does not support, unrelated to this stage's changes |
| MySQL 8.4 re-run | MySQL 8.4.13 (re-run 2026-11-20) | `TestMySQLStageGPushAndDrafts`, F1-F6, and D1-D5 pass; of all `internal/repo` MySQL cases only `TestMySQLReadsObserveExternalChangesWithoutReload`, which fails on the baseline too, fails. The initial "Not run" was a misjudgment: the MySQL 8.4 on the machine had not been cleaned up; see the [final test record](im-final-test-record.md) |
| `internal/httpapi`, `internal/notification`, `internal/botinteraction`, `internal/repo`, `internal/domain` | Local machine | Passed |
| Frontend `webtest` | Node 22.23.5 | 213 pass, 87.63% coverage (threshold 85%) |
| `go vet ./...`, `gofmt`, `check-public.py` | Local machine | Passed |

## 3. Live-environment acceptance (item by item)

The live environment means a real Feishu tenant, DingTalk organization, and WeCom bot. "Existing evidence" is automated results and cannot substitute for live acceptance.

### Acceptance conclusion

At 00:24 on 2026-11-20, the acceptance owner confirmed on the staging instance that Stage G acceptance had no problems, and proceeded to Stage H. Deployed version `feature/enterprise-im@f86881a` (only documentation commits afterwards).

The acceptance owner did not report the actual result of each scenario individually, so the table below marks the status as "Confirmed passed (not reported item by item)", meaning the acceptance owner confirmed it as a whole, not that each item has its own evidence. Item-by-item results added during the pilot (for example, the exact name of the permission DingTalk proactive direct messages need, and whether `robotCode` can use the Client ID) are appended to this table and do not change the conclusion.

| ID | Scenario | Steps and pass criteria | Status | Existing evidence |
| --- | --- | --- | --- | --- |
| G-01 | Feishu test send | Bound member → refresh in step 3 → send test and save: the member receives the test message, and the page shows "Test sent" | Confirmed passed (not reported item by item) | Notification service and HTTP tests |
| G-02 | DingTalk test send | Same as G-01. Record: whether extra permissions need enabling, the permission name, and whether `robotCode` can use the Client ID | Confirmed passed (not reported item by item) | DingTalk proactive send unit tests |
| G-03 | Three kinds of LOOP notifications | Turn off "Enable chat" and run a LOOP bound to the bot: the waiting, failed, and completed notifications are all delivered as direct messages, and the delivery record is "Sent" | Confirmed passed (not reported item by item) | Notification service tests |
| G-04 | Stale waiting notification | While a waiting notification is queued, handle the node on the platform: the notification is not sent and the record is "Expired" | Confirmed passed (not reported item by item) | Notification service tests |
| G-05 | Unbinding linkage | After the recipient sends `/unbind`, trigger a notification: the record is "Conversation unavailable", and step 3 says the test must be sent again | Confirmed passed (not reported item by item) | Notification service tests |
| G-06 | Switch recipient | Switch the recipient while notifications are pending: a choice to resend or cancel appears, and the result is written to the delivery records | Confirmed passed (not reported item by item) | HTTP and frontend tests |
| G-07 | DingTalk expired-reply resend | After the conversation webhook has expired, click "Send as proactive direct message" in the conversation record: the original sender receives the saved reply, and the record shows replied | Confirmed passed (not reported item by item) | Service-layer and HTTP tests |
| G-08 | WeCom web confirmation | Set "Execution permission" to "Web confirmation" and ask in WeCom to create a requirement: receive a summary and a link; after the person opens it and confirms, the requirement is created once; clicking again only shows the result | Confirmed passed (not reported item by item) | HTTP and page tests |
| G-09 | Web confirmation voiding | Another account opening the link cannot see the content; after unbinding the original link shows as voided | Confirmed passed (not reported item by item) | HTTP tests |
| G-10 | Regression | An existing WeCom bot's receive session, test notification, and cards work as before; Feishu and DingTalk conversations work as before | Confirmed passed (not reported item by item) | Full regression |

## 4. Prerequisites for live acceptance

1. Deploy `f86881a` or a later documentation commit, with `AGENTFLOW_PUBLIC_URL` reachable from the pilot members' browsers (web confirmation links depend on it).
2. The Feishu app has the "Send messages as the app" permission enabled; the DingTalk app has the permission for bots to send direct messages (see handbook section 4A.1).
3. At least one member who has completed binding in a direct message with the Feishu and DingTalk bots; one WeCom bot and one bound member.
