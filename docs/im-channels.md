# Enterprise IM Channel Setup and Integration Guide

This guide accompanies `docs/proposals/enterprise-im.md` and records, for each channel, the setup steps, required permissions, rollout order, and how to verify it in a real environment. The channels you can configure today are **WeCom, Feishu (direct messages and @-mentioning the bot in group chats), and DingTalk (direct messages and @-mentioning the bot in group chats)**. All three support proactive LOOP notifications, and write operations run after you confirm them on the platform ("web confirmation"; WeCom can also be set to auto-run). See section 9 for data retention, sections 2 and 10 for upgrade and rollback, and [testing/im-final-test-record.md](testing/im-final-test-record.md) for the final test record.

## 1. Platform prerequisites

| Setting | Description |
| --- | --- |
| `AGENTFLOW_PUBLIC_URL` | The public address used when a user opens the binding page from IM; it must be `http(s)://host` |
| `AGENTFLOW_CREDENTIAL_KEYS` | `kid:base64(32 bytes)[,kid:base64(32 bytes)]`; the first key is the current write key. Every replica must use the same value. When it is not set, existing legacy plaintext secrets can still be read, and saving a new secret returns `503 credential_key_missing` |
| `AGENTFLOW_BOT_WORKERS_ENABLED` | Defaults to `true`. Set it to `false` during a maintenance window: conversation intake, notification delivery, and data-retention cleanup all stop, and bot configuration write endpoints return `503 bot_maintenance` |
| `AGENTFLOW_BOT_BODY_RETENTION_DAYS` | Defaults to `90`. The bodies of finished conversations, notifications, and web-confirmation drafts, and the native CLI logs of bot rounds, are purged this many days after they finish. `0` means never purge |
| `AGENTFLOW_BOT_RECORD_RETENTION_DAYS` | Defaults to `180`. Finished records themselves are deleted after this many days. `0` means never delete; a value below the body retention period is treated as the body retention period |

**Compose deployments** (`./start.sh`, `./start.sh dev`, `scripts/install.sh`): `scripts/configure.sh` generates `AGENTFLOW_CREDENTIAL_KEYS` in `.env`, and also adds it automatically to an older `.env` that lacks it; `compose.yaml` passes it, `AGENTFLOW_PUBLIC_URL` (using `LOOPFORGE_PUBLIC_URL` when unset), and `AGENTFLOW_BOT_WORKERS_ENABLED` to the platform container. **Keep the key in `.env` together with your database backups**: once the key is lost, saved secrets cannot be decrypted and must be re-entered. To confirm it took effect, look for `bot credential keyring current_kid=...` in the platform startup log; if the log shows `AGENTFLOW_CREDENTIAL_KEYS is not set`, the container did not receive the variable.

Generate a key:

```bash
echo "k$(date +%Y%m):$(openssl rand -base64 32)"
```

Credential maintenance subcommands (they do not start the service and print only counts and kids, never secrets):

```bash
agentflow -credential-action status
agentflow -credential-action reencrypt   # safe to run repeatedly
```

To rotate keys: put the new key first in the list, keep the old keys, restart all replicas, and run `reencrypt`; once `status` shows a count of 0 for the old kid, remove the old key from the list.

## 2. Upgrade maintenance window

1. Back up the database and the current binary.
2. **Stop all replicas of the old version.** The old version does not know `AGENTFLOW_BOT_WORKERS_ENABLED` and cannot be paused with it.
3. Start one instance of the new version with `AGENTFLOW_BOT_WORKERS_ENABLED=false`. The incremental DDL at startup adds the new columns, indexes, and the `bot_native_sessions` table.
4. Run `migrations/036_enterprise_im_channels.sql`:
   - Section 1 checks that every new column shows `present = 1`;
   - Section 2 lists duplicate enabled configurations that would share a receive slot; handle them one by one first (disable or delete the duplicates);
   - Sections 3 and 4 backfill the physical columns and the project snapshots of interactions, and can be re-run;
   - Section 5 records the configuration count and the not-backfilled count per channel; `not_backfilled` must be 0.
5. Run `migrations/037_bot_binding_ownership.sql`: sections 1 and 2 list WeCom bindings shared by several configurations and orphaned ones, section 3 backfills the unique owner, and section 4 lists historical bot native sessions (`legacy_unmapped`, for review only and not deleted).
6. Set `AGENTFLOW_CREDENTIAL_KEYS`, run `agentflow -credential-action reencrypt`, and then confirm `plaintext=0` with `status`.
7. **Confirm the data retention settings.** The first cleanup pass after workers are enabled immediately processes pre-upgrade history: by default it purges the bodies of finished records older than 90 days and deletes finished records older than 180 days, including existing WeCom conversation and delivery records. If you need to keep them longer, first set the two variables in section 9 in `.env` (or set them to `0` to postpone cleanup), then continue. A database backup is the only way to recover.
8. Restart all replicas of the new version with `AGENTFLOW_BOT_WORKERS_ENABLED=true`. Verify WeCom first, then enable Feishu, DingTalk, and proactive notifications in turn. A `bot retention: …` line appears in the startup log, listing the number of items cleaned this pass; nothing is printed when there is nothing to clean.

A configuration for which 036 has not been run (`config_version = 0`) does not establish a receive connection, and the startup log reports how many.

Versions after Stage C (G, H, and so on) have no new manual scripts: the incremental DDL at startup adds the `bot_pending_drafts` table and the new columns. To upgrade from any pre-release version (Stage B to G) to the final version, just stop the old replicas, start the new version, and confirm the retention settings as in step 7.

**Database versions**: 036/037 were each run twice in a row on MySQL 8.4.13 (the default `sql_mode` includes `ONLY_FULL_GROUP_BY`) and MariaDB 10.11 with identical results. Identifier comparisons use `BINARY` throughout, to avoid error 1267 when `information_schema` and the business tables use different collations.

**Rollback**: the full rollback matrix is in section 10. After step 6 (`reencrypt`), the secrets in the database are `lf1:` ciphertext, and the old version would use the ciphertext as the secret, so WeCom connections could not authenticate. The old version can still start and read the configuration, but it does not know the lease epoch and would compete with the new version for connections under two different protocols. So a rollback must be: stop all replicas of the new version, restore the backup from step 1, then start the old version. Conversations and configuration created after the maintenance window need to be reconciled by hand against the downtime period. For the staging drill results, see the [R1 acceptance record](testing/im-r1-acceptance.md#3-staging-upgrade-and-rollback-drill).

## 3. WeCom

Setup is the same as before the upgrade. What changed:

- A newly created WeCom bot defaults to "Read-only"; existing bots stay on "Auto-run". You can switch this under "Execution permission" in step 1.
- Stage G adds "Web confirmation": when a write to platform data is needed, the bot does not execute directly but replies with an operation summary and a confirmation link (`/bot-approve.html#draft=…`, valid for 30 minutes); see section 8.3.
- A resend after a failed streaming reply happens only once, and only when it is certain that nothing went out (streaming unavailable, the request was never written, or the platform explicitly refused it). If the request was written but no receipt came back, it is recorded as "Delivery unconfirmed", and on the records page you click "Mark as received" or "Resend".

## 4. Feishu (self-built enterprise app)

### 4.1 Open platform app configuration

1. On the Feishu open platform, create a **self-built enterprise app** and note the App ID (starting with `cli_`) and the App Secret.
2. Add the app capability: **Bot**.
3. Under Events & callbacks, choose **Receive events through a persistent connection** as the subscription mode and add the event `im.message.receive_v1` (receive messages). To approve directly on notification cards, also choose a persistent connection under "Callback configuration" and add the callback `card.action.trigger` (card interaction callback); see section 8.5.
4. Under permission management, enable the permissions in the table below, create a version and publish it, and set the availability scope to the pilot members.

| Permission (use the display name shown in the open platform's permission list) | Purpose | Required |
| --- | --- | --- |
| Read direct messages sent to the bot by users | Receive direct message events | Required |
| Send messages as the app | Reply to the original message (Message Reply); the Stage G proactive notification (a direct message to a bound member's open_id) also uses this permission | Required |
| Get enterprise information | The organization confirmation page shows the organization name and tenant_key, to cross-check against the candidate value in the event | Optional |
| Receive messages that @-mention the bot in groups | Ask the bot questions by @-mentioning it in group chats (from 2026-11-20) | Required for group chats |
| Receive all messages in groups | Reply to a node's question by quoting it without @-mentioning the bot (section 8.8) | Optional |

**You generally do not need "Receive all messages in groups".** The platform handles only group messages that @-mention the bot (decided by `mentioned_type=bot` in the event's `mentions`; for older events without this field, any @ counts), with one exception: a reply that quotes a still-unanswered node question the bot posted in this group. Without the permission, a group member quoting a question must also @-mention the bot; with it, they do not need to, but the bot then receives every message in the group, and the rest are still discarded and counted under "Ignored group messages".

**The minimum permissions are the first two.** "Get enterprise information" only affects the supplementary display on the confirmation page: when it is not enabled, the page shows why the lookup failed, and organization confirmation still completes through "first trusted event discovery → admin confirmation". The exact permission names and scope identifiers are as shown in the app console; fill in the actual values in this table during integration testing.

### 4.2 Platform configuration

1. Project → Bots → Add bot. Choose "Feishu" as the channel, fill in the name, App ID, and App Secret, and turn on "Enable this bot" and "Enable chat". On save, the platform uses the App ID / Secret to obtain a tenant_access_token to validate the credentials, and does not save if that fails.
2. Go to step 2, "Organization confirmation". The status is now "Organization pending confirmation".
3. Have a pilot member send the bot a direct message in Feishu. The bot replies "The bot is completing organization confirmation. Please resend your message shortly.", and the confirmation page shows the candidate organization identifier (and whether the platform's lookup result agrees).
4. The bot admin clicks "Confirm organization". The status becomes "Organization confirmed", and from then on only messages from that organization are handled. Confirming does not drop the connection.
5. If "Organization conflict" appears (messages arrived from two different organizations), verify the app's release scope and click "Rediscover".

For a Feishu bot, "Execution permission" can be "Read-only" (the default) or "Web confirmation". In read-only mode, a write request is told to use the platform pages, drafts of writes from the model are not executed, and external MCP write calls and workspace tools are rejected. In web confirmation mode, a write such as creating a requirement or dispatching or starting a LOOP first produces a confirmation card (Feishu) or a confirmation link (DingTalk), and runs only after the sender confirms it; see section 8.3. Feishu and DingTalk do not offer "Auto-run".

**Answer model**: "Answer model (CodeBuddy)" in step 1 decides which model the bot uses to answer conversations and to generate completion reports. You can choose it when creating the bot (the default is the platform default model) and change it at any time afterwards.

**Group chats**: after the bot is added to a group, members just @-mention it to ask a question; group messages without an @ are not handled (they are counted under "Ignored group messages" in the connection status), except replies that quote a node question (section 8.8). Each group has one conversation context and members share the history; every message runs with the speaker's own bound platform account and project permissions, and a member who has not bound an account receives a binding link (only the person who sends the confirmation code back can complete the binding). The confirmation card for a write is posted in the group, but only the initiator can confirm it, and the result is replied in the group. For a LOOP started from a group, failures, waiting-for-action states, and completion are sent back to that group (section 8.6); the group can also clarify a requirement together (section 8.7).

### 4.3 User binding

1. A member who has not bound an account receives a binding link (valid for 15 minutes) after sending a message. While a valid link exists, another message just prompts them to check the previous link; sending "bind account" actively gets a new link, at most once per minute and three times per 10 minutes. WeCom shows it as a Markdown link; Feishu and DingTalk send plain text with the link on its own line, so the chat client does not pull the trailing parenthesis or text into the link.
2. Open the link and sign in to the platform; the page shows the channel, bot, project, and the redacted Feishu sender, and after confirming you get `/bind <confirmation code>`.
3. Send that command in a **direct message with the same Feishu bot**. Bindings are isolated per bot configuration: the same person has to bind again in a different Feishu bot.
4. After binding succeeds, send the question again. Send `/unbind` or remove the binding in personal settings to unbind.

### 4.4 Delivery and retries

- Replies use Message Reply, with the persisted send key as `uuid`. Feishu deduplicates the same `uuid` within one hour.
- When the platform returns no result, it automatically retries with the same key for 55 minutes after the first send (5 seconds, 30 seconds, 2 minutes, and then every 2 minutes), and beyond that window the reply becomes "Delivery unconfirmed".
- When it is certain that nothing was sent (connection failure, rate limiting, invalid token), it retries automatically at most 3 times, and after that the status is "Reply failed".
- When the platform refuses explicitly (for example, the original message was recalled), the status is "Reply failed" directly.

### 4.5 Inbound acknowledgement and failure recovery

- After receiving an event, the platform stores it and acknowledges within 2.5 seconds. When the database is slow or unavailable, it acknowledges with a failure (500) when the time is up so that Feishu redelivers; a redelivered message is deduplicated by business message ID, producing only one interaction and running the model only once.
- After the persistent connection drops, the receive service reconnects automatically; replies already in progress go through the open platform HTTP API and are unaffected by the persistent connection.
- When a receiving process crashes, another replica takes over after the 45-second connection lease expires: a task that was executing is answered with "The previous run was interrupted…" and the model is not re-run; a generated but unsent reply is sent exactly once; a reply that was mid-send is retried with the same `uuid`, so the user receives only one.
- The multi-process fault test for the scenarios above is `internal/botinteraction/feishu_fault_mysql_test.go`, which needs a dedicated empty database:

```bash
AGENTFLOW_BOT_FAULT_TEST_MYSQL_DSN='user:pass@tcp(127.0.0.1:3306)/bot_fault?parseTime=true' \
  go test -count=1 -run '^TestFeishuFaultMySQL$' -v -timeout 15m ./internal/botinteraction
```

## 4A. DingTalk (internal enterprise app)

### 4A.1 Developer console configuration

1. In the DingTalk developer console, create an **internal enterprise app** and note the Client ID (formerly AppKey) and Client Secret (formerly AppSecret).
2. Add the app capability: **Bot**. For the message receiving mode, choose **Stream mode** (no public callback address is needed).
3. Publish the app and set the availability scope to the pilot members.
4. Note the organization's **CorpId** (starting with `ding`; you can find it in the organization information in the developer console or admin console).

Replies in the original conversation use the sessionWebhook that comes with each message and need no additional API permissions. The Stage G proactive notifications and the resend of expired replies call `POST /v1.0/robot/oToMessages/batchSend` (the bot batch-send direct messages API, with the Client ID as `robotCode`), which requires enabling the permission related to "enterprise bot sending messages" under permission management. The exact permission and field names are as shown in the developer console; fill in the actual values during integration testing. When it is not enabled, a test send shows the error code DingTalk returned, and the recipient is not saved.

### 4A.2 Platform configuration

1. Project → Channels → Add channel. Choose "DingTalk" as the channel, fill in the name, Client ID, Client Secret, and the **organization CorpId**, and turn on "Enable this bot" and "Enable chat". On save, the platform uses the Client ID / Secret to obtain an accessToken to validate the credentials, and does not save if that fails.
2. Step 2, "Organization confirmation", shows "Organization pending confirmation". Unlike Feishu, **DingTalk needs no manual confirmation click**: when the organization (`chatbotCorpId`) of the first direct message matches the CorpId you entered, it is confirmed automatically, and that message is also handled normally. The confirmer is recorded as the admin who entered the CorpId.
3. When they do not match, the status becomes "Organization conflict", and later messages only get a "completing organization confirmation" notice and no business handling. After verifying, correct the CorpId in step 1 and save, or click "Rediscover". Once the organization is confirmed, the CorpId can no longer be changed; to switch organizations, create a new configuration.

The binding flow and execution permission (read-only or web confirmation) are the same as Feishu's (sections 4.2 and 4.3). The sender identity uses `senderStaffId`; when an event lacks it, the event is dropped and `missing_staff_id` is logged. Messages where the sender's organization differs from the bot's organization are dropped (`sender_corp_mismatch`).

### 4A.3 Connection and delivery

- **Connection**: the platform implements the Stream connection layer itself, using only the frame and event data structures of the official SDK (for the reasons, see `scripts/im-sdk-probe/README.md`). It sends a WebSocket ping every 60 seconds and disconnects and reconnects if no data arrives within 70 seconds; on a server `disconnect` it reconnects immediately; reconnection is run by the receive service with a backoff starting at 1 second, and it re-reads the credentials each time.
- **Inbound acknowledgement**: after a message is stored it acknowledges 200; when the database is slow or unavailable, it acknowledges 500 within 2.5 seconds so DingTalk redelivers, and redeliveries are deduplicated by `msgId`.
- **Conversation reply**: the sessionWebhook accepts only `https://oapi.dingtalk.com/robot/sendBySession` and redirects are forbidden; it is stored encrypted, bound to this interaction, and cleared once the reply succeeds or the webhook expires.
- **Expiry**: if less than 10 seconds remain before `sessionWebhookExpiredTime` at send time, the reply is recorded as "Reply failed · conversation reply authorization expired", the reply content is kept on the records page, and it cannot be sent again in the original conversation.
- **Retries**: when it is certain that nothing was sent (connection failure, rate limit 130101, HTTP 429), it retries at most 3 times. A DingTalk conversation reply has no idempotency key, so an unknown result (timeout, 5xx, system busy -1) is recorded directly as "Delivery unconfirmed" and is not resent automatically; an admin confirms or resends it on the records page.

The multi-process fault test is `internal/botinteraction/dingtalk_fault_mysql_test.go` (dedicated empty database):

```bash
AGENTFLOW_BOT_FAULT_TEST_MYSQL_DSN='user:pass@tcp(127.0.0.1:3306)/bot_fault_dt?parseTime=true' \
  go test -count=1 -run '^TestDingTalkFaultMySQL$' -v -timeout 15m ./internal/botinteraction
```

### 4A.4 R2 live-environment acceptance checklist (DingTalk direct-message round trip)

For the item-by-item results, see the [R2 acceptance record](testing/im-r2-acceptance.md).

## 5. Manual handling on the records page

| Status | Available actions |
| --- | --- |
| Delivery unconfirmed (`reply_unknown`) | Mark as received; Resend (new key; the recipient may receive a duplicate) |
| Reply failed (`reply_failed`) | Resend; a reply whose conversation reply authorization has expired cannot be resent in the original conversation. DingTalk also offers "Send as proactive direct message"; see section 8.2 |
| Bot deleted | Can be marked as received; Resend returns `bot_deleted` |
| Notification delivery unconfirmed (`send_unknown`) | In the delivery records, "Mark as received" (recorded as manually confirmed) or "Resend" (a new generation and a new key) |

When a bot is disabled, generated but unsent replies are held and sent after it is re-enabled; tasks that are executing are canceled; records that are mid-send become "Delivery unconfirmed".

## 6. R1 live-environment acceptance checklist (Feishu direct-message round trip)

For the actual result of each item, the evidence level, and the pinned acceptance commit, see the [R1 acceptance record](testing/im-r1-acceptance.md). The table below gives the steps and pass criteria; for status, the acceptance record is authoritative.

For each item, record: the test organization (redacted), configuration ID, configVersion, message ID, interaction ID, platform receipt, actual result, and Beijing time. Status is "Passed / Failed / Not run / Blocked".

| ID | Scenario | Steps | Pass criteria | Status |
| --- | --- | --- | --- | --- |
| R1-01 | Credential validation | Save with a wrong App Secret; then enter the correct value | With the wrong value it shows `credential_invalid` and does not save; after the correct value the status is "Organization pending confirmation" | Not run |
| R1-02 | Organization confirmation | Follow steps 3-4 of 4.2 | Before confirmation it only gets the fixed notice and the model is not called; the candidate value agrees with "Get enterprise information" (if enabled); the connection does not drop after confirmation | Not run |
| R1-03 | Two-stage binding | Member A opens the link, member B sends A's confirmation code in their own direct message; then A sends it | B's confirmation fails; A's binding succeeds, and the page shows the channel, bot, project, and redacted sender | Not run |
| R1-04 | Read-only query | An ordinary project member asks about project status, LOOP progress, and their own to-dos | A reply to the original message, with content scoped to that member's permissions; the records page shows `replied`, with a platform message ID | Not run |
| R1-05 | Write request | Ask the bot to "create a requirement" | It tells the user to use the platform pages, and the platform gets no new data | Not run |
| R1-06 | Duplicate delivery | Delay the database write by more than 3 seconds during processing (or observe the platform redelivering) | The same message has only one interaction, and the model runs only once | Not run |
| R1-07 | Restart recovery | Restart the instance while the model is running; restart when a reply is generated but unsent | The running record shows "Execution interrupted"; the generated reply is sent exactly once | Not run |
| R1-08 | Permission revocation and unbinding | Ask a question after removing the member's project permission; ask after `/unbind` | The very next question is no longer executed | Not run |
| R1-09 | Non-text and group chat | Send an image; add the bot to a group and @-mention it | The image gets a "Text only" notice; the group message gets no reply and the connection counter increases (behavior at R1; since 2026-11-20 an @ to the bot in a group gets a reply, while messages without an @ still get none, see section 4.2) | Not run |
| R1-10 | Cross-organization | A user from another organization (if the app is externally available) sends a message | No reply, and `tenant_mismatch` in the log | Not run |
| R1-11 | Unknown delivery | Cut the platform's outbound network after the reply request is sent | After recovery it retries with the same uuid and the user receives only one; beyond the window it is "Delivery unconfirmed" | Not run |
| R1-12 | WeCom regression | Existing WeCom bot: direct message, group chat, streaming progress, cards, proactive notifications | Same as before the upgrade; the resend behavior after a streaming failure matches section 3 | Not run |
| R1-13 | Upgrade migration | Run section 2 on the staging database | 036/037 give the same result on both runs; `plaintext=0`; the WeCom bot receives normally | Not run |

## 7. Behavior change: the bot adopts natural-language answers directly

**Change**: in bot conversations (WeCom and Feishu, in both read-only and auto-run modes), when the model finishes normally without calling the terminal tool, the natural-language text the model produced is adopted directly as the reply.

**Why**: the terminal tool `submit_assistant_reply` accepts only write drafts, and a submission with no draft is rejected. Before the upgrade, when the bot answered a pure query, it re-ran the terminal step twice and finally failed with "the assistant did not submit a reply". The user received "This request was not completed", and the model ran three times for nothing. It reproduces on the unmodified baseline code: the same input ran the model 3 times and then failed.

**Adoption conditions** (all must hold for the text to be adopted):

| Condition | When not met |
| --- | --- |
| This CLI run exited successfully | Re-run the terminal step or fail, per the original rules |
| The output is plain text and contains no assistant-protocol JSON | Re-run the terminal step (protocol JSON represents a write-draft attempt, and is not adopted even if the draft was filtered out during parsing) |
| It is not progress-only text such as "Let me check first" (the same determination as the web assistant) | Re-run the terminal step |
| The output is non-empty | Re-run the terminal step; if there is still no result after three tries, fail |

**Unchanged**: writes can still run only through drafts or the platform tool gateway, drafts of writes from a read-only bot are not executed, personal credentials in replies are still redacted, and re-running the terminal step does not query again.

**Scope**: this affects only the bot conversation entry point `generateBotReply`; the web assistant, LOOP nodes, and notification reports are unaffected. It applies to both new and existing WeCom and Feishu bots.

**Remaining risk**: if the model outputs vague text (for example, "the results are ready"), that text is sent to the user as is and is not retried. This is consistent with the web assistant's behavior.

**Tests**: `internal/httpapi/bot_natural_reply_test.go` covers 9 cases (first-round adoption in read-only and auto-run modes, progress only, empty output, protocol JSON with a draft, protocol JSON without a draft, CLI failure, no result after three tries, credential redaction), plus a baseline comparison; for the results see the [R1 acceptance record](testing/im-r1-acceptance.md#4-behavior-change-test-natural-language-answers).

## 8. Stage G: proactive notifications, resend of expired replies, and web confirmation

### 8.1 LOOP notifications for Feishu and DingTalk

LOOP completion (`succeeded`), failure (`failed`), and waiting-for-action (`waiting`) notifications are sent as bot direct messages to one **notification recipient**. A configuration that has only notifications enabled and "Enable chat" turned off can also send.

1. The recipient must first bind an account in a direct message with that bot (section 4.3).
2. After the organization is confirmed, click "Refresh member list" under step 3, "Notification recipient", on the configuration page to list the members already bound to this bot.
3. After choosing a member, click "Send test and save": the platform first sends them a test message and saves **only after the platform confirms delivery**, recording `target_verified_at` on that member's binding. When the test send fails or the result is unknown, nothing is saved and the page shows the reason.
4. When the recipient unbinds or rebinds, the verification is cleared; later notifications are recorded as "Conversation unavailable" and the test must be sent again. The binding and project permissions are re-read before every send.
5. When switching recipients, if the previous recipient still has pending notifications, the page asks the admin to choose: send them to the new recipient, or cancel them. Both choices are written to the delivery records. Messages sent back to the original conversation for a run started from chat are unaffected and still go to the original group or direct chat.

Delivery rules:

| Channel | API | Idempotency | When the result is unknown |
| --- | --- | --- | --- |
| Feishu | `POST /open-apis/im/v1/messages?receive_id_type=open_id`, with the send key as `uuid` | The same `uuid` is deduplicated for one hour | Retry automatically with the same key within 55 minutes |
| DingTalk | `POST /v1.0/robot/oToMessages/batchSend` | None | Recorded as "Delivery unconfirmed" and not resent automatically |

Before sending, the send key, generation, and database time are written to the delivery record before the API is called; if the process exits mid-call, the next claim knows it "may have been sent" and handles it per the table above. The message body is plain text: the Markdown headings, bold, and links WeCom uses are converted to text, with links on their own line. For DingTalk, `invalidStaffIdList` is recorded as "Conversation unavailable", and `flowControlledStaffIdList` and 429 are retried later.

When replacing the Secret, the App ID / Client ID cannot be changed; the platform first validates the same app with the new Secret, and the recipient's verification stays valid once validation passes.

### 8.2 DingTalk expired replies resent as a proactive direct message

When a reply fails because the conversation webhook expired ("Reply failed · conversation reply authorization expired"), the conversation record lets you resend it as a proactive direct message, delivering the saved reply to the original sender:

- If the original sender has already passed a proactive-send test, "Send as proactive direct message" is shown; otherwise "Send test to original sender" is shown, and after the test succeeds you can switch to a proactive send. The test does not change the notification recipient.
- The server re-validates inside a transaction: the reply is still `reply_failed / route_expired`, the bot is enabled with chat turned on, and the original sender's binding still belongs to the same platform account and passed the test; the HTTP layer additionally re-checks project permission. When validation fails, it returns `409 push_target_unverified`.
- Once validated, it is sent as a new generation with a new key, and the operator, the reason, and the "proactive direct message" route are recorded. DingTalk has no idempotency, so an unknown result likewise stops at "Delivery unconfirmed".

### 8.3 Web confirmation (WeCom, Feishu, DingTalk)

When "Execution permission" is set to "Web confirmation":

1. Queries are answered directly. When a write to platform data is needed, the model only submits a draft; the platform freezes the draft (random ID, parameter hash, valid for 30 minutes) and replies with an operation summary and a "Confirm these operations on the platform" link.
2. Only the platform account bound to the chat sender can open the link. On confirmation, it re-checks that the bot still has chat enabled and is in web confirmation mode, the chat account's binding is unchanged, the account still has project execution permission, the draft has not expired, and the parameters have not been modified. If any check fails, the draft is voided and the reason is given.
3. In one locking statement, confirming changes the draft from "Awaiting confirmation" to "Executing"; clicking repeatedly or confirming in another tab just returns the current state and does not execute again. Execution follows the web assistant's pre-checks: a draft with dependency warnings is not executed.
4. A draft that was executing when the process exited shows "Execution interrupted, needs review" after 10 minutes; the platform does not re-execute it automatically, so check the result on the platform.
5. When the user unbinds, the bot is deleted, chat is turned off, or the execution permission is changed to another value, all drafts awaiting confirmation are voided.

**Feishu confirmation card.** When a Feishu bot replies with a write operation, it sends a card directly: the bot's explanation on top and the list of operations below. When only one requirement is being created, the card has a LOOP dropdown (the first item is "Project default LOOP (name)", followed by the same LOOP list as the confirmation page, up to 60), and a selection is saved immediately. The buttons are "Confirm & run", "Confirm & start LOOP" (shown when there is a new requirement), "Cancel", and "Confirm on platform" (the confirmation page preselects the LOOP chosen on the card). Clicking a button goes through the same checks and state transitions as confirming on the confirmation page, and only the initiator can use them; anyone else who clicks gets only the notice "Only the initiator can confirm this operation".

After a click, the card updates immediately: the buttons and dropdown are replaced by a status line (for example, "Submitted 'Confirm & start LOOP', executing; the result will be replied in the conversation") and cannot be clicked again; the execution result is posted as a reply to this card in the conversation that made the request, so a request made in a group is answered in the group, and one made in a direct chat is answered in the direct chat. Notification cards (approve, retry, rework, and so on) likewise hide their buttons after a click, and the result is sent to the person who clicked as a direct message; the DingTalk template hides buttons with the `show_*` variables and shows state with `status`. Card callbacks need the `card.action.trigger` from section 4.1. DingTalk remains a text explanation plus a confirmation link.

**WeCom confirmation card** (since 2026-11-20; the bot must have chat enabled). After the reply text (the summary and the "Confirm these operations on the platform" link), the bot sends a card in the same conversation. WeCom cards cannot hold a dropdown and several buttons on the same card, so when creating a new requirement, the card has three dropdowns and a "Submit" button: "Repository" (shown when the project has repositories), "LOOP", and "After submit" (Confirm & run / Confirm & start LOOP / Cancel, which does not execute). Each dropdown has at most 10 options, the first is the project default and the currently selected one is always listed; when the list is incomplete, a note under the card title says to confirm on the platform. Other write operations get a button card (Confirm & run, Cancel, with a "Confirm on platform" link). Only the initiator's submission is valid; when anyone else submits, the bot replies in the conversation "Only the initiator can confirm this operation", and if the chosen repository or LOOP is not selectable for this project, the whole thing is not executed. After submission, the card turns grey into a handled state within the callback time limit and the dropdowns are locked; the execution result is posted in the conversation that made the request.

The business write APIs themselves have no idempotency key; "execute only once" is guaranteed by the state machine and does not rely on the write API to deduplicate. Feishu and DingTalk can also choose "Web confirmation" (since 2026-11-20): the mechanism is the same as WeCom's, with the confirmation link on its own line in the plain-text message; "Auto-run" is not offered.

**LOOP for a new requirement.** For each new requirement, the draft states which LOOP will be bound: when the user named a LOOP in chat, the model looks it up and writes it into the draft; when not named, the project default LOOP is used (the same rule as creating a requirement on the platform). The confirmation page gives each new requirement a LOOP dropdown, consistent with the platform's new-requirement form: the first item is "Project default LOOP (name)", followed by this project's LOOPs, shared LOOPs, and general templates (prefixed with "General · ", archived ones not listed), and you can change it and also tick "Start this LOOP right after creating". When the model named a LOOP, that LOOP is selected by default, and switching back to "Project default" binds the requirement by the project default. Only the LOOPs listed on the page are accepted; picking a LOOP from another project makes the whole draft not execute. In the chat summary, an unnamed one is written as "LOOP: project default · name". The start result is written in the execution result ("Started: LOOP name (run number)" or "Not started: reason"), and when the requirement was created but starting failed, you can start it manually on the platform.

**Repository for a new requirement.** When the project has code repositories, the summary likewise states which repository the new requirement will be bound to: when the user named a repository, the model looks it up and writes it into the draft; when not named, the project default repository is used (the summary says "Repository: project default · name", or "Repository: none" when the project has no default repository). The Feishu confirmation card has one more "Repository" dropdown above the LOOP dropdown (the first item is "Project default repository (name)", followed by this project's repositories), a selection is saved immediately, and only the initiator can choose; each new requirement on the confirmation page also has a "Repository" dropdown, preselected with the repository chosen on the card. Only repositories of this project are accepted, and picking one from another project makes the whole draft not execute. The execution result states the repository and LOOP actually bound.

### 8.4 Upgrade

Stage G has no migration scripts to run by hand. Sections 8.6 and 8.7 (added 2026-11-20) are likewise completed by the incremental DDL at startup: the new tables `bot_chat_origins` and `bot_clarify_sessions` (utf8mb4) and the new columns `notification_deliveries.origin` and `bot_interactions.reply_to`. The incremental DDL of the new version adds the send key, generation, start time, platform message ID, and manual confirmation columns of `notification_deliveries`, `bot_user_bindings.target_verified_at`, and `bot_interactions.send_route`, and creates `bot_pending_drafts` (utf8mb4). When rolling back to a Stage F version, these columns and tables are kept unused; before rolling back, first deal with web-confirmation drafts that are "Executing". Section 8.8 adds no tables or columns.

For the item-by-item live-environment acceptance, see the [Stage G acceptance record](testing/im-stage-g-acceptance.md).

### 8.5 Notification cards: approve directly in Feishu and DingTalk

When the bot has **chat enabled**, notifications for a node **awaiting human confirmation** or **failing execution** go to the notification recipient as cards with buttons, the same buttons as the WeCom cards: approve, retry, rework, pass manually, continue, and do not retry (shown according to the node's current state). Completion notifications remain text. A bot with only notifications on and chat off cannot receive clicks and keeps sending text notifications.

After a click:

1. Within the callback time limit, the platform records the click and responds (Feishu shows a toast, DingTalk shows "Received" in the card's status bar), then handles it with the same rules as the WeCom cards: the clicker must have a bound platform account and project permission, the node must still be in the state and round it was in when notified, and the action behind the button must still be available.
2. Only the notification recipient's own click is executed; a forwarded card or someone else's click is recorded as "Expired or already handled". Cards sent to a group (section 8.6) are the exception: any member of the group who has a bound platform account and project execution permission can click.
3. The result is sent as a direct message to the person who clicked, for example, "The 'Manual confirmation' action completed: approved, continuing the flow". Clicking the same card again says it has already been handled.

**Feishu**: no extra configuration is needed; just add the `card.action.trigger` callback (persistent connection) as in section 4.1. Cards use message card JSON 1.0, and the button value contains the action and the delivery number.

**DingTalk**: you need to create an interactive card template in the developer console → card platform, and after publishing it, fill the template ID into "Interactive card template ID" in step 1 of the bot configuration. If it is left empty, text notifications continue. You also need to enable the "interactive card instance write" permission. The template convention:

| Variable | Type | Content |
| --- | --- | --- |
| `title` | Text | For example, "Awaiting human confirmation: login improvements" |
| `content` | Markdown | Reason, pending items, requirement, node, LOOP, rework target |
| `detail_url` | Text | The run details page address, usable for a "View details" jump button |
| `status` | Text | Empty initially; after a click the platform writes back "Received; the result will be sent to you as a message" |
| `show_approve`, `show_retry`, `show_reject`, `show_pass`, `show_resume`, `show_decline` | Boolean | Whether that button is currently available, used as the button's display condition |
| `text_approve` and so on | Text | Button text suggested by the platform, optional to use |

Set the click event of the six buttons to **callback request**, with the callback parameter `{"action": "approve"}` (the other buttons use `retry`, `reject`, `pass`, `resume`, and `decline` respectively). The platform creates the card with `callbackType=STREAM`, clicks come back over the existing Stream connection (topic `/v1.0/card/instances/callback`), and the delivery space is the bot direct chat (`IM_ROBOT`, with the Client ID as `robotCode`); cards sent to a group are delivered to the group (`dtv1.card//IM_GROUP.<openConversationId>`, with the Client ID as `imGroupOpenDeliverModel.robotCode`). The card instance ID is "delivery number.first 12 characters of the send key", and a resend generates a new card. Template variable names and permission names are as shown in the card platform and developer console; fill in the actual values during integration testing.

### 8.6 Runs started from chat send progress back to the originating conversation

When, in Feishu, DingTalk, or WeCom, you confirm "Confirm & start LOOP", dispatch or start an existing requirement, or click "Save and start LOOP" after clarifying in chat, the platform records which bot, which conversation, and who started this run. After that, the run's key events are automatically sent back to this conversation, and **no notification bot needs to be configured on the LOOP or its nodes**:

| Event | What is sent to the conversation |
| --- | --- |
| Node failed | A card: requirement, LOOP, node, failure reason, with the buttons "Retry", "Pass manually" (script nodes), and "View details" |
| Node waiting for human action | A card: buttons such as "Approve", "Retry", "Rework", shown according to the node's current state |
| Node needs more information | The node's question and how to answer; you can answer directly in the conversation (section 8.8) |
| LOOP completed | Text: the LOOP is complete, with a link to the run details |
| LOOP failed (with no node failure) | Text: the failure reason; not repeated when a node-failure card has already been sent |

Rules:

1. A run started in a group is sent to that group; one started in a direct chat is sent to the initiator. A run is sent back only to the conversation that started it, never to another group.
2. For a card in a group, any member of the group who has a bound platform account and project execution permission can click; the action runs with the clicker's own account, and the result is replied in the group naming the operator. After a click, the card shows "Someone submitted 'Retry'", the buttons disappear, and no one else can click again. If an unbound or read-only member clicks, only a notice appears and the card is unchanged.
3. Cards need the bot to have chat enabled (clicks must come back over the persistent connection); DingTalk also needs the card template from section 8.5, and sends text when it is not filled in. Group messages use Feishu's send-by-group-`chat_id` API and DingTalk's bot group message API (`/v1.0/robot/groupMessages/send`, with `openConversationId` as the conversation ID). DingTalk needs the corresponding "enterprise bot sending group chat messages" permission enabled, and the permission name is as shown in the developer console.
4. If the LOOP itself is also configured with node reminders for the same bot and the same recipient, the same event is sent only once.
5. WeCom sends back through the bot's persistent connection (not through the notification conversation list) and needs the bot to have chat enabled; when it is not enabled, it is recorded as "Conversation unavailable". Cards in a group can likewise be clicked by any bound member, and after a click the card updates to the handled result.
6. These messages can be seen in the "Notification log", with the recipient shown as "Originating group chat" or "Initiator (direct chat)". Group messages need no test-send validation; for a direct message to the initiator, it only requires that they are still bound to this bot and have project permission.

Events in the first few seconds after a run starts can also find the conversation: when started from chat, the originating conversation is saved with the run, and the run's very first event is delivered by it. Only the run started from chat is sent back to the conversation: runs of the same requirement started later on the platform, and requirements created in chat but started on the platform, are not sent to the chat; runs of sub-LOOPs are not sent separately either.

### 8.7 Clarify a requirement in chat

You can clarify a requirement in a direct or group chat in Feishu, DingTalk, and WeCom (for WeCom, the bot must have chat enabled). It uses the platform's requirement clarification (reading the requirement, the code, and the source ticket and asking questions); only the questions and answers happen in chat.

**Start**: send "clarify LOOP-7" (@-mention the bot in a group). A requirement can be given by number (`LOOP-7`, `#7`, a TAPD number) or by its full title; when you write "clarify this requirement", it takes the requirement most recently created or started in this conversation. A conversation clarifies only one requirement at a time, and a requirement is clarified in only one conversation at a time. The bot replies "Clarification started…", and the AI analysis usually takes a few minutes, not subject to the 2-minute limit on chat replies.

**Questions**: after each round of analysis, the bot proactively posts the questions in this conversation, numbered Q1, Q2, and so on (Feishu shows a card with "Submit answers and start next round" and "End clarification" buttons; WeCom first sends the question text and then a card with the same buttons; DingTalk sends text).

**What counts as an answer**:

| Order | Rule | Result |
| --- | --- | --- |
| 1 | Reply to (quote) a clarification question (Feishu decides by the quoted message; a WeCom quote carries only text, so it decides by the requirement number and "round n clarification" in the quoted content) | Always counts as an answer; with only one question it is recorded to Q1, otherwise rules 2, 4, and 5 determine which question |
| 2 | Starting with a number: "Q2: only the phone number", "2. not needed", "Question 3: ...", where several answers can be given at once on separate lines | Recorded to the matching question |
| 3 | Commands: end clarification, continue clarification, next round, clarification progress, save clarification, save and start, yes, no | Run as commands and do not count as answers |
| 4 | None of the above (group chat) | A cheap model decides which question the message answers or whether it is chit-chat, and it is applied when confidence is at least 0.75; chit-chat goes to the bot to answer normally and is not counted in the clarification |
| 5 | The model is unsure | Not recorded; the bot asks the speaker "Is this an answer to Q2?". Feishu and WeCom attach "Yes, record as Q2" and "No" buttons (you can also reply "yes" or "no"), and DingTalk takes a reply of "yes" or "no". Only the speaker's own reply is accepted |

In a direct chat, every message counts as an answer: without a number, it is recorded to a question if there is only one question or only one left unanswered, and otherwise it is recorded as supplementary notes. Each answer records who gave it, and when handed to the AI it is written as "Q1 ...
- Zhang San: ...", and when several people's answers disagree, the AI lists the conflicts and asks again in the next round.

**Starting the next round**: it starts automatically when every question has an answer; when someone clicks "Submit answers and start next round" or sends "next round"; or when 3 minutes pass after the last answer with no new answer. After 30 minutes with no new answer, clarification pauses, and sending "continue clarification" resumes it (the current questions are posted again). When the analysis fails, send "next round" to retry.

**Who can take part**: answering questions and starting the next round are open to every member of the group who has a bound platform account and project execution permission; a member who has not bound an account receives a binding link when they @-mention the bot, and what they say is not counted. Saving the clarification result and ending the clarification are limited to the requirement owner (the project Owner when no owner is set), the person who started the clarification, and project maintainers; anyone else who clicks a button gets only a notice.

**Conclusion and saving**: when the AI thinks the information is sufficient, the bot posts the "Clarification conclusion" (on Feishu and WeCom, a card with "Save clarification", "Save and start LOOP", and "End clarification"). The conclusion is **not written to the requirement automatically**: this round's analysis can be seen in the requirement's clarification record, and the status is still "Clarifying". After someone with permission saves it, the conclusion is appended to the requirement description and the status becomes "Clarified"; for a requirement that comes from TAPD or Gongfeng, it is also written back as a comment on the source ticket (when that fails, the reason is shown, and you can retry in the platform's requirement details). The same conclusion is saved only once, and clicking again says it is already saved. A bot whose execution permission is "Read-only" cannot save in chat (both the buttons and the text command are judged by the configuration at save time); it tells you to save in the platform's requirement details, and the requirement, the source ticket, and the LOOP are all unchanged. "Save and start LOOP" starts the requirement's LOOP with the clicker's account after saving, and the run's progress is sent back to this conversation per section 8.6. To add more, just say what to add (in a group, quote the conclusion card) and then send "next round".

**Relationship to the platform**: each round's questions are synced to the clarification panel of the platform requirement; a requirement that is being clarified on the platform cannot be clarified in chat. An analysis interrupted by a service restart is re-run automatically about 12 minutes later. Clarification sessions, answers, and source records are cleaned up per the retention period in section 9.

### 8.8 Nodes ask the conversation questions

When any Agent node of a LOOP lacks information, it submits "needs human confirmation" and states what a person should supplement (the `human` decision and `actionRequired` of `submit_gate_result`). The node then stops at "Awaiting human confirmation". For a run started from chat, the platform sends this question back to the originating conversation (section 8.6): titled "Node needs more information", with the requirement, LOOP, node, question, and how to answer. The form in each channel:

| Channel | Question message | How to answer |
| --- | --- | --- |
| Feishu | A card with an answer input box and a "Submit answer" button below | Fill it in on the card and submit; you can also use the text method below |
| DingTalk | A card (without buttons) when a card template is filled in, otherwise text | Text method |
| WeCom | A text message (template cards have no input box) | Text method; replying by quoting this message is the most convenient |

The question card no longer has "Approve" or "Retry": the node wants an answer, and releasing it without a supplement or re-running it without an answer should be done in the platform's run details. After submission the card shows "Someone submitted an answer: …", the input box disappears, and it cannot be submitted again.

Text method:

- In a group: @-mention the bot and send "answer: your answer". On Feishu and WeCom you can also reply by quoting the question message directly, without "answer:". Feishu by default pushes only group messages that @-mention the bot, so a quoted reply must also @-mention the bot; when the app has "Receive all messages in groups" enabled (section 4.1), you may omit the @. DingTalk does not provide quote information, so only "answer:" works.
- A WeCom question message carries a "question reference" marker that the bot uses to locate the original run, node, and attempt. When quoting an older notification or when the quoted content lacks a valid marker, the bot lists the pending questions and asks the user to send "answer number: your answer" to confirm.
- In a direct chat: send "answer: your answer", or reply by quoting the question message.
- When one conversation has several unanswered questions, the bot lists their numbers, and you pick with "answer 2: …".

The answer is submitted to **the same node of the same run**: equivalent to "Add information and re-run the current node" on the platform. The answer is handed to this node as human-supplied context, and the node continues under the LOOP without creating a new run. A reply in a group names who answered; the run record has "Feishu answered a node question, platform account: …" and the original text of the answer.

Rules:

1. IM and the platform page handle the same pending node. Whoever submits first wins, and a later submission from the other side is rejected with "This question has already been answered, or the node has ended". It also cannot be submitted once the node has ended or the run has finished or been canceled.
2. The answer runs with the speaker's own bound platform account. A member who has not bound an account receives a binding link, and read-only project members and non-members are rejected; in all these cases the answer is not submitted.
3. A question can be answered only in the conversation it was sent to: a question in a group can be answered only in that group, and a question in a direct chat can be answered only by the initiator.
4. A message that does not start with "answer:" and does not quote a question message is handled as ordinary conversation.
5. When the input box on a Feishu card is submitted empty, the card shows "Please fill in an answer first" and nothing is submitted.

## 9. Data retention (Stage H)

### 9.1 Rules

Each running bot worker process cleans up once an hour, in batches of 1000, with at most 10 batches per category per pass, and time is counted from when a record **actually finished**:

| Data | After the body retention period (default 90 days) | After the record retention period (default 180 days) |
| --- | --- | --- |
| Conversation interactions (`bot_interactions`) with status replied, reply failed, or canceled | Clears the message, references, reply, and conversation reply route, and records `body_purged_at`; the records page shows "Body purged per retention period", and it cannot be resent | Deleted |
| Notification delivery records (`notification_deliveries`) with status sent, failed, canceled, expired, or conversation unavailable | Clears the rendered body and the AI report request, with `content_source=purged`; it cannot be retried | Deleted |
| Web-confirmation drafts (`bot_pending_drafts`) with status executed, failed, expired, or canceled | Clears the draft, summary, and execution result | Deleted |
| Native CLI logs of bot rounds | Deletes the log files via the mapping; see 9.2 | Mappings whose logs were deleted or confirmed missing are deleted |
| Chat clarification sessions (`bot_clarify_sessions`) with status saved or ended | Clears the questions, answers, and conclusion | Deleted |
| Chat origins of runs and requirements (`bot_chat_origins`) | — | Deleted by creation time; after that the run no longer sends back to the conversation |

**Data that is not cleaned**: queued, executing, pending-send, sending, delivery-unconfirmed (`reply_unknown`, `send_unknown`), awaiting-authorization, and web-confirmation "Executing" and "Execution interrupted, needs review". These records are kept until someone handles them. A draft awaiting confirmation first becomes "Expired" after it expires and is then handled per the table above. Account bindings, bot configuration, conversation mappings (`bot_conversations`), and connection state are outside the cleanup.

How "actually finished" is determined: conversation interactions and drafts use the last update time; notification delivery records have no finish-time column, so they require the creation time, last attempt time, and send time to all be earlier than the cutoff, and records retried recently are not cleaned early. Purging bodies does not touch the update time, so the record retention period is still counted from when the record finished.

### 9.2 Native CLI logs

Bot rounds run in the CLI HOME shared by the user (`AGENTFLOW_ASSISTANT_SESSION_DIR/<user ID>/home`), which also holds logs from other sources. Cleanup touches only files that satisfy all of the following:

- The corresponding `bot_native_sessions` mapping has ended (completed, failed, or interrupted), and its end time is earlier than the body retention period;
- The file name equals the mapping's requested session ID or the session ID reported by the CLI: for CodeBuddy under `.codebuddy/projects` and `.codebuddy/sessions`, for Claude Code under `.claude/projects`, and for Codex matched by thread ID as `.codex/sessions/**/rollout-*-<thread ID>.jsonl`, with the corresponding entry also removed from `codex-threads.json`;
- It is inside the CLI HOME of the user the mapping belongs to. Symlinks are not followed; when a log directory points outside HOME through a symlink, the whole tree is skipped;
- When the same session is still used by another unfinished or unexpired mapping, it is skipped this pass.

Each mapping records its result: `removed` (with the relative path deleted), `missing` (the file was not found), `error` (retried next pass), or `unsupported` (the CLI's log location is not registered, such as OpenCode and Kimi Code; kept for manual review). To view statistics:

```sql
SELECT engine, cleanup_status, COUNT(*) FROM bot_native_sessions GROUP BY engine, cleanup_status;
SELECT id, user_id, requested_session_id, native_session_id, cleanup_detail FROM bot_native_sessions WHERE cleanup_status IN ('error', 'unsupported');
```

When several API replicas are deployed, `AGENTFLOW_ASSISTANT_SESSION_DIR` must be shared storage; otherwise a replica that did not run that round cannot find the file and records `missing`, leaving the log on the original replica. A mapping with status `started` (the process exited mid-run) keeps its tracking state and is not cleaned automatically.

**Historical logs from before the upgrade** have no mapping and cleanup never touches them. Section 4 of `migrations/037_bot_binding_ownership.sql` lists the `legacy_unmapped` interactions at upgrade time; export and save that list before enabling workers: once the record retention period expires, those interactions are deleted and the list can no longer be generated. Review by that list manually and then decide whether to delete the corresponding logs.

### 9.3 Adjusting and pausing

- To change the retention period: edit the two variables in `.env` and restart. A shorter period takes effect immediately on the next pass; a longer period cannot restore data that has already been cleaned.
- To pause cleanup: set both variables to `0`, or set `AGENTFLOW_BOT_WORKERS_ENABLED=false` during maintenance (which also stops sending and receiving).
- Cleanup results: the log line `bot retention: interaction bodies=… interactions=… notification bodies=… notifications=… drafts expired=… draft bodies=… drafts=… native mappings=… native logs handled=…`; on failure it prints `bot retention: cleanup failed` and retries the next hour.

## 10. Rollback

| Rollback target | How | Data impact |
| --- | --- | --- |
| Final version → a Stage B to G pre-release version | Stop all replicas of the new version and start the target version. New columns and tables are kept unused | Data retention cleanup stops. The following is inferred from each stage's code: back to Stage F or earlier: queued Feishu and DingTalk proactive notifications are canceled ("proactive notifications for this channel are not yet open"), web-confirmation links stop working (`/bot-approve.html` does not exist), and drafts awaiting confirmation are no longer executed. Back to Stage E or earlier: DingTalk configurations no longer establish connections |
| Final version → a version without IM, credentials not re-encrypted | Stop all replicas of the new version and start the old version | The old version can read the configuration and use the plaintext secrets; but it does not know the lease epoch, so all new replicas must be stopped first. New columns and tables are kept unused. The old version does not know the channel field, so Feishu and DingTalk configurations would be read as WeCom configurations (inferred from the code, not drilled), so disable those configurations before rolling back |
| Final version → a version without IM, credentials already re-encrypted | The **only** way is: stop all replicas of the new version → restore the pre-upgrade backup → start the old version | Conversations, configuration, and notifications created after the maintenance window need to be reconciled by hand against the downtime period; records already deleted by data-retention cleanup come back with the backup |

Drill results: [section 3 of the R1 acceptance record](testing/im-r1-acceptance.md#3-staging-upgrade-and-rollback-drill) (Stage B, MySQL 8.4.13) and [section 3 of the final test record](testing/im-final-test-record.md#3-final-version-upgrade-and-rollback-drill) (final version, including the first retention cleanup pass).
