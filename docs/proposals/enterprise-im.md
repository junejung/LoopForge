# LoopForge enterprise IM integration implementation plan (single-branch development)

This is version 3, dated 2026-11-18. Status: in progress. The code and automated tests for stages A-E (the R1 Feishu private-chat loop) are complete, and R1 passed acceptance on 2026-11-18 (R1-01/02/05 passed in the real environment; the remaining items were waived by the acceptance owner). Stage F (the R2 DingTalk private-chat loop) passed acceptance on 2026-11-19; see `docs/testing/im-r2-acceptance.md`. Stage G passed acceptance on 2026-11-20; see `docs/testing/im-stage-g-acceptance.md`, and see section 9.3 for where the implementation differs from this document. Stage H (data retention, installation and configuration, and the migration and rollback runbook) is done; the final test record is in `docs/testing/im-final-test-record.md`, and section 10.1 covers where the implementation differs from this document. The acceptance commits, the staging rehearsal, fault tests, and item-by-item results are in `docs/testing/im-r1-acceptance.md`. Version 3 fills in the implementation conventions for database time, physical configuration columns, lock order, terminal states of retries, disable semantics, status enums, tenant confirmation, and the maintenance window, and re-verifies the source and migration numbering against `origin/main@e89cda9`. This document is the execution checklist for the `feature/enterprise-im` branch.

The goal is to extend LoopForge's existing WeCom bot, account binding, interaction queue, and notification service to Feishu and DingTalk. The first round delivers account binding, private-chat queries, and reliable replies on all three channels, and then adds the project assistant and proactive LOOP notifications.

**Baseline.** The development branch `feature/enterprise-im` was created on 2026-11-18 from `origin/main@e89cda9804643d3631e77652d1bca47a079adb69`. Version 2 was based on `69e4bf0`; there are 20 commits between the two, and none of them touched the bot, notification, identity, and assistant entry files listed in section 2.1. The highest migration number in the migrations directory went from 033 to 035, so this plan's new migration scripts use 036 and 037.

## 1. Delivery scope and default behavior

| Scope | Delivered on this branch |
| --- | --- |
| WeCom compatibility | Existing bots, bindings, conversations, notifications, and cards keep working; adds send status and handling of connection ownership changes |
| Feishu | A custom enterprise app using the official Go SDK long connection; supports private text chat, account binding, read-only project queries, and replying to the original message |
| DingTalk | An enterprise internal app using the Stream protocol (see section 8.3 for the SDK scope); supports private text chat, account binding, read-only project queries, and replies through the conversation webhook |
| Assistant | Uses the bound user's personal model credentials and project permissions; the new channels run read-only tasks only in the first round |
| Proactive notifications | Sends `succeeded`, `failed`, and `waiting` text notifications to verified targets, reusing the existing LOOP notification tasks |
| Administration and operations | Bot configuration, credential rotation, connection status, interaction and delivery records, manual verification or resend, data retention |
| Later extensions | Feishu and DingTalk group chats, interactive cards, attachments, and write operations; each is opened only after its own channel acceptance |

The first-round product behavior uses the following defaults. These are design choices in this plan and can be adjusted during implementation review.

- **Write operations are read-only by default.** New bots (**including new WeCom bots**) default to `writeApproval=readonly`. Historical WeCom records that lack this field keep mapping to the existing auto-execute policy. When a new channel receives a write request, it directs the user to the project page. Changing new WeCom bots from "auto-execute" to "read-only" is a change administrators will notice, so it goes in the release notes and `CHANGELOG.md`; see section 12.
- **Configuration ownership and execution permissions.** A bot configuration belongs to exactly one project. A bound user's execution permissions come from their platform account and the current project. Even when a platform admin created the bot, messages from ordinary members are still executed with that member's permissions.
- **Chat scope.** In the first round, Feishu and DingTalk handle only private text chat; group messages are counted and then dropped. The existing WeCom group chats and cards keep working under the original protocol.
- **One receiving configuration per app.** In one LoopForge deployment, an enterprise app can have only one receiving configuration enabled. Different environments need their own separate bot apps. Leases are coordinated within one deployment's database.
- **Unbound users.** An unbound user first receives a web binding link, confirms their existing LoopForge account on the web page, and then submits `/bind <code>` from the original IM sender. After a successful binding, the user must resend the business request.
- **Reply format.** WeCom keeps its existing streaming progress. Feishu and DingTalk return only the final text in the first round; when processing takes a while, a separate acknowledgement message is sent, with its own record and delivery key.
- **Web sign-in.** Web binding uses LoopForge's existing sign-in. Enterprise SSO can be used as an existing sign-in entry.

This branch is accepted against IM-01 through IM-12 in section 11. Real integration testing on each of the three channels is recorded with separate evidence.

## 2. Existing code and where changes land

### 2.1 Verified implementation

| Existing location | Current behavior | Change in this work |
| --- | --- | --- |
| `internal/domain/notification.go` | `NotificationBot` stores the external bot ID, project, enabled state, model, and notification target | Add channel, tenant scope, configuration version, and write policy |
| `internal/botinteraction/service.go` | Directly maintains the WeCom connection, enqueueing, model processing, and replies | Stage A already moved it to orchestration through a channel interface; stage C adds lease versioning and send recovery |
| `internal/botinteraction/socket.go` | WeCom send and receipt wait; errors used to be returned as strings | Stage A already changed it to record whether writing began and the receipt status, and to convert them into an explicit send result |
| `internal/botinteraction/progress.go`, `cards.go` | WeCom streaming progress and interactive cards | Stage A already wrapped them as optional capabilities of the WeCom adapter |
| `internal/notification/service.go`, `provider.go` | Uses the official `wecom-cli` to query conversations and send notifications, reusing the existing notification queue | Route by channel; Feishu and DingTalk get proactive sending that is independent of the receiving connection |
| `internal/repo/notifications.go` | `NotificationsRepo` stores configuration as a JSON payload and scans row by row on save to prevent duplicate enabling; deliveries already have a `lease_token` | Add physical columns, a configuration version, a delivery key, and lifecycle transactions |
| `internal/repo/bot_credentials.go` | `UsersRepo` writes the secret passed in as-is into a column named `ciphertext`, keyed by **configuration ID** | Introduce versioned credential encryption and key rotation |
| `internal/repo/bot_identities.go` | Two-phase binding, nonce digest, 15-minute validity, unbinding | Add configuration ownership, channel display, atomic rate limiting, and revocation linkage |
| `internal/repo/bot_interactions.go` | Queue, conversations, 45-second connection lease, 10-second renewal, result storage | Add epoch, conditional updates, send phases, and stale-owner protection |
| `internal/httpapi/bot_interactions.go` | `botExecutionUser` checks the binding and project permissions; `generateBotReply` feeds the existing assistant | Take the identity scope per channel, recheck the configuration before execution, and pass in the read-only policy |
| `internal/httpapi/bot_identities.go` | Web confirmation while signed in; the original sender sends back the confirmation code | Extend the metadata, validate by configuration, and support multi-channel wording |
| `web/app/bots.js`, `web/bot-bind.js` | Bot management, send records, and the binding confirmation page | Keep the existing pages and add channel, status, confirmation info, and the resend action |
| `docs/api/openapi.yaml` | Existing bot, interaction, and binding APIs | Sync the API fields, error codes, and new operations |

The facts below were verified one by one against `origin/main@e89cda9`. [Interaction repo](../../internal/repo/bot_interactions.go) · [Credential repo](../../internal/repo/bot_credentials.go) · [Bot conversation entry](../../internal/httpapi/bot_interactions.go)

| Item verified | Source evidence and where the revision lands |
| --- | --- |
| Result writeback | `SaveBotReply` updates only by interaction ID and the `running` status and does not check `RowsAffected`. Stage C adds an ownership condition and handles the conflict when 0 rows are updated |
| Send completion | `MarkBotReplySent` changes `ready` directly to `replied`. Stage C adds a `sending` state and explicit result transitions |
| Credential storage | `putBotCredential` writes the secret passed in as-is, and `BotCredential` also returns it as-is when reading; the row's primary key is the configuration ID. Stage B adds an encryption wrapper |
| WeCom fallback send | `service.process` calls `ws.send` directly after `ws.stream` fails. Stage A keeps this behavior; stage C changes it to classify by delivery evidence, and the user-visible change is accepted separately in IM-08 |
| CLI native sessions | `generateBotReply` generates a `cliSessionID` each round and discards the session ID returned when it calls `runAssistantCLI`. Stage B creates the table and wires up the write point |
| Notification card IDs | A user message's interaction ID is derived from `BotMessageID(bot.BotID, msgid)`, i.e. the external ID, while notification cards and detail interactions are derived from `BotMessageID(bot.ID, "notification:"…)`, i.e. the configuration ID. Both stay unchanged; `IdentityScope()` is used only to deduplicate platform messages |
| Duplicate-enable guard | `SaveNotificationBot` first uses `lockBotDefinition` to create and lock a row in `bot_connections` by external BotID, then scans the payloads of all configurations. Stage B switches to a unique `receive_slot` column; the WeCom connection row key stays unchanged |
| Notification status | Current values of `notification_deliveries.status`: `pending`, `sending`, `sent`, `failed`, `cancelled`, `expired`, `awaiting_authorization`, `target_unavailable`. WeCom `waiting`/`failed` card notifications are recorded as `sent` once they enter the interaction queue; the actual delivery status is in the corresponding interaction record |
| Disable handling | When the notification worker claims a task and finds the bot disabled, it records the task as `cancelled`. For the conversation worker, `reconcile` stops the connection, but the interaction records' states are unchanged |
| Migration numbering | `origin/main@e89cda9` already has `034_schedule_job_executions.sql` and `035_codebuddy_model_catalog.sql`. This plan uses 036 and 037; if the target branch adds more migrations before the merge, shift the numbers and note it in the PR |

### 2.2 Structural conventions

Follow the conventions in the root `AGENTS.md`:

- **Repo ownership.** Notifications belong to `NotificationsRepo`, credentials and bindings to `UsersRepo`, interactions and connections to `BotInteractionsRepo`, and drafts and native-session mappings to `AssistantRepo`.
- **Methods and collaboration.** New domain methods go on the corresponding Repo, and cross-domain collaboration goes through the existing explicit injection. The shared `deps` keeps only the gorm handle.
- **Handlers.** Organized by domain.
- **Frontend.** Reuse the bot management layout, status badges, and existing design tokens from `design.md`.

[Repository conventions](../../AGENTS.md) · [Frontend conventions](../../design.md)

The added or changed files are listed below. "Added" means stage A already committed it.

```text
internal/botinteraction/
  channel.go                 channel interface and event, reply, and send-result types (added in stage A)
  channel_wecom.go           wraps the existing socket / progress / cards (added in stage A)
  channel_feishu.go          Feishu adapter (added in stage E)
  channel_dingtalk.go        DingTalk adapter (stage F)
  inbound.go                 shared inbound validation, classification, and persistence (added in stage A)
  delivery.go                reply state machine and recovery (added in stage C)
  retention.go               data retention (stage H)
  service.go                 orchestrates connection, claiming, and processing
internal/credcrypt/
  keyring.go                 AES-GCM credential encryption and decryption (added in stage B)
internal/repo/
  dbtime.go                  database-time dialect functions (added in stage B)
  notifications.go           bot configuration and notification delivery
  bot_credentials.go         credential storage
  bot_identities.go          identity binding
  bot_interactions.go        connections, interactions, and conversations
  bot_native_sessions.go     bot-to-native-CLI-session mapping, owned by AssistantRepo (added in stage B)
internal/httpapi/
  notifications.go           bot management
  bot_identities.go          binding confirmation
  bot_interactions.go        assistant entry point
  bot_interaction_records.go conversation records and manual operations
web/app/bots.js
web/bot-bind.js
migrations/
  036_enterprise_im_channels.sql
  037_bot_binding_ownership.sql
scripts/im-sdk-probe/        SDK pinned-version probe, a separate Go module (added in stage A)
docs/
  im-channels.md             configuration and integration runbook
  api/im.md                  IM management and usage APIs
  api/openapi.yaml
```

## 3. Single-branch development

All stages are done on the `feature/enterprise-im` branch and end up as a single PR. Each stage keeps 1-3 commits that can be reviewed independently. Development uses a separate worktree.

```bash
git fetch origin main
git worktree add -b feature/enterprise-im ../LoopForge-im origin/main
cd ../LoopForge-im
git rev-parse HEAD   # e89cda9804643d3631e77652d1bca47a079adb69
```

The `AGENTFLOW_*` environment variables and the `cmd/agentflow` name follow the project's existing conventions.

| Stage | Main commit topic | Verifiable result when the stage is done |
| --- | --- | --- |
| A | `refactor(im): define channel contracts and wrap wecom` | WeCom works through the channel interface and the existing regression suite passes; a mock channel covers receiving, receipts, and disconnects; the pinned SDK versions are verified by a probe |
| B | `feat(im): scope bot configs and encrypt credentials` | Channel configuration, physical columns, database-time functions, identity scope, encryption, CLI session mapping writes, and manual migration all work |
| C | `fix(im): fence workers and persist delivery outcomes` | Owner-takeover protection, send recovery, disable and delete semantics, manual resend, and the records page work |
| D | `feat(im): bind channel identities and enforce read-only policy` | Two-phase binding and the read-only business path work |
| E | `feat(im): connect feishu private chats` | Real Feishu private chat completes tenant confirmation, binding, queries, and replies |
| F | `feat(im): connect dingtalk stream chats` | Real DingTalk private chat passes the same acceptance, including the reply-expiry check |
| G | `feat(im): deliver sop notifications across channels` | All three channels send proactive notifications; WeCom can optionally confirm write operations on the web; expired DingTalk replies can be resent through proactive one-on-one messages |
| H | `docs(im): record rollout and acceptance evidence` | Retention policy, deployment notes, real acceptance, and the final PR are all in place |

Stage checks use only capabilities already implemented. Channels not yet wired up show as "in development" in the UI, and the API returns an explicit `channel_not_ready`. Business messages from Feishu and DingTalk go through the same entry point, so the read-only constraint of stage D must be done before stage E.

## 4. Channel interface and runtime rules

### 4.1 Receiving, replying, and proactive sending

Channel adapters live in the `internal/botinteraction` package, so the WeCom adapter can wrap the existing unexported socket methods directly. The shared orchestration handles only domain events and send results. The signatures below landed in stage A (`channel.go`).

```go
type Channel interface {
    Kind() string
    Verify(context.Context, domain.NotificationBot, Credential) (Verification, error)
    Connect(context.Context, domain.NotificationBot, Credential, InboundSink) (Conn, error)
}

type Conn interface {
    Done() <-chan struct{}
    Reply(context.Context, OutboundMessage) SendResult
    Close() error
}

// Accepted=true means this event created a new interaction; a duplicate event returns Accepted=false with a nil err.
// When err is returned, the adapter sends a failure acknowledgement per the platform protocol so the platform redelivers.
type InboundSink func(context.Context, InboundEvent) (InboundAck, error)

// Proactive notifications are sent through the app API; the instance only needs to hold the notification delivery lease.
type PushSender interface {
    Push(context.Context, domain.NotificationBot, Credential, OutboundMessage) SendResult
}

type SendOutcome string

const (
    Delivered    SendOutcome = "delivered"
    NotDelivered SendOutcome = "not_delivered"
    Rejected     SendOutcome = "rejected"
    Unknown      SendOutcome = "unknown"
)

type SendResult struct {
    Outcome           SendOutcome
    Code              string
    Retryable         bool
    PlatformMessageID string
    SafeDetail        string
}
```

In version 2, `InboundSink` returned only an `error`; version 3 changes it to return an `InboundAck` as well. The reason is that WeCom must send the "received, processing..." acknowledgement stream message only after the interaction was created successfully, and a duplicate event must not send it again.

`InboundEvent` contains:

- **Message fields:** business message ID, platform event ID, sender, conversation, chat type, message type, body, and quote;
- **Trusted event fields:** the app identifier, tenant scope, and reply route that the adapter reads from the trusted event;
- **WeCom-specific fields:** card action, delivery ID, card task ID, and request ID.

The server decides the project, model, and permissions from the bot configuration of the current connection and does not trust project information carried in the event.

`OutboundMessage` contains:

- the internal interaction or delivery ID;
- the frozen target;
- the body;
- whether it is the final reply;
- the persisted `send_key`;
- the reply route.

Logs and public DTOs use only redacted information.

WeCom streaming progress and cards are exposed through optional interfaces (`progressConn`, `cardConn`); Feishu and DingTalk use plain text replies only in the first round.

`PushSender` is implemented by the channel object and is independent of `Conn`. In stage A, the WeCom `Push` wraps the injected `wecom-cli` send function; the notification service still calls `Provider` directly on the original path, and switches to `PushSender` in stage G.

WeCom credential validation reuses the signed authentication of `CLIProvider`: stage A adds `CLIProvider.Verify`, which `notification.New` explicitly injects into the WeCom channel. Validation calls only the auth endpoint and does not open a short-lived verification connection, so it does not kick out a running receiving connection.

### 4.2 Identity and connection scope

`botId` in the JSON continues to be the external app identifier. A new `channel` field takes the values `wecom`, `feishu`, and `dingtalk`.

| Identifier | Legacy WeCom | Feishu, DingTalk |
| --- | --- | --- |
| Configuration ID | `NotificationBot.ID` | `NotificationBot.ID` |
| External ID | Original `BotID` | App ID / Client ID |
| Identity scope `IdentityScope()` | Original external bot ID | Internal configuration ID |
| Platform message deduplication | `BotMessageID(bot.IdentityScope(), messageID)` | `BotMessageID(bot.IdentityScope(), messageID)` |
| Internal card interaction ID | Stays `BotMessageID(bot.ID, "notification:"…)` | No cards in the first round |
| Conversation ID | Keeps the existing derivation rule (internal configuration ID, chat type, chat ID) | Uses the same derivation function |
| Receive slot `ReceiveSlot()` | Stable derivation from channel and external ID | Stable derivation from channel and external ID |
| Connection lease `LeaseKey()` | Original external bot ID | Receive slot value |

`ReceiveSlot` is `channel + ":" + hex(sha256(externalID))`, which is under the existing column's 191-character limit. This unique column is written only when `enabled && interactionEnabled`; in every other case it is SQL `NULL`.

**Fields that cannot change after creation:** the configuration ID, channel, external app ID, and project. The tenant scope is confirmed first per sections 8.2 and 8.3 and is likewise fixed once it enters the `locked` state.

- To change the name, model, enabled state, or to replace the secret of the same app, use the update API.
- To switch the project or the app, create a new configuration and bind again.
- An old client's submission lacks `channel` and is always treated as WeCom; new clients must submit the channel explicitly.

Reading bindings, creating challenges, confirming, unbinding, platform message deduplication, and assistant execution all call `IdentityScope()` uniformly. Legacy WeCom bindings keep being accessed by the original key.

`bot_connections.bot_id` stores `LeaseKey()`:

- WeCom rows store the original external bot ID;
- Feishu and DingTalk rows store `ReceiveSlot()`, that is, `channel:hex(sha256(externalID))`; for DingTalk, for example, `dingtalk:<lowercase hex SHA-256 of the Client ID>`.

Claiming, renewing, releasing, and querying the status of a connection, as well as the parameter that locks by connection row in section 7.1, all pass `bot.LeaseKey()`. `bot_interactions.bot_id`, on the other hand, keeps storing the internal configuration ID. The two columns mean connection lease and configuration ownership respectively and must not be mixed up.

### 4.3 Configuration, credentials, and reconnecting

**Save flow.** Secret validation is done outside the database transaction. The save request carries the expected `configVersion`; inside the transaction, following the lock order in section 7.1, it first locks the configuration row, compares the version, and then atomically updates the configuration and the ciphertext. A version conflict returns `409 config_changed`.

**Two version numbers.** Both are physical columns on `notification_bots`, and a copy is kept in the payload for display:

| Version | When it increments | When it does not |
| --- | --- | --- |
| `config_version` | On every successful configuration write: name, model, enabled state, write policy, tenant lock, target changes | Recording candidate fields such as `tenantCandidate` |
| `credential_version` | Only when the secret changes | n/a |

**Reconnect looks only at connection-related fields.** The receiving service compares a fingerprint of these fields: channel, external app ID, `credential_version`, `enabled`, `interaction_enabled`. Only a fingerprint change closes the old connection and reconnects. The existing `reconcile` uses `UpdatedAt` to decide whether to reconnect; stage B changes it to compare this fingerprint.

So locking the tenant, or changing the name or model, only increments `config_version` and does not trigger a reconnect; validation uses the new values from the next event or the next execution round. Outbound sends reread the configuration and current credentials every time.

See section 7.2 for how disabling and deleting are handled. The transaction that deletes a bot also revokes that configuration's challenges and bindings. For legacy WeCom bindings associated by external ID, first check whether any other retained configuration uses the same identity scope. Secrets and conversation webhooks in historical records are removed in the cleanup after cancellation or after the record reaches a terminal state.

## 5. Data model, credentials, and migration

### 5.1 Incremental fields

| Entity or table | Proposed new fields and constraints |
| --- | --- |
| `notification_bots` | Physical columns: `channel`, `external_app_id`, `tenant_key`, a nullable unique column `receive_slot`, `enabled`, `interaction_enabled`, `config_version BIGINT NOT NULL DEFAULT 0`, `credential_version BIGINT NOT NULL DEFAULT 0`. The payload also stores the channel, tenant name, `tenantState`, `tenantCandidate` (with the candidate event ID, receive time, and the credential version at that time), the confirming user and confirmation time, and `writeApproval`. The physical columns and the payload are written in the same transaction; ownership decisions read only the physical columns |
| `user_bot_credentials` | Keep the existing columns; the ciphertext moves to a versioned envelope format |
| `bot_connections` | `epoch BIGINT`, `lease_until_us BIGINT`, owner-change count, last event time, auth failure count, and ignored group message count; the original owner and `lease_until` columns are kept for display only |
| `bot_interactions` | `project_id` (authorization snapshot for the records page), `lease_owner`, `lease_epoch`, `config_version`, `platform_event_id`, `platform_message_id`, `msg_type`, `content_length`, `reply_route` ciphertext, `route_expires_at_us`, `send_key`, `delivery_generation`, `send_started_at_us`, `send_attempts`, `undelivered_retries`, `next_send_at_us`, `send_lease_until_us`, `resent_by`, `confirmed_by`, `confirmed_at`, `receipt_source`, `terminal_reason` |
| `bot_conversations` | The send-target metadata the channel needs, `target_verified_at`, and the window and count for prompt rate limiting. An authorized URL is stored separately as ciphertext |
| `bot_user_bindings` | `config_id`, with the original identity primary key kept. Required for new channels; legacy WeCom is backfilled after an audit |
| `bot_binding_challenges` | `config_id`, `channel`, `sender_mask`; the original nonce/code hash and validity period are kept |
| `notification_deliveries` | `send_key`, `delivery_generation`, `send_started_at_us`, `send_lease_until_us`, `platform_message_id`, the send-result classification, `confirmed_by`, `confirmed_at`, `receipt_source`; continues to use the existing `lease_token` |
| `bot_pending_drafts` | Stage G's WeCom web-confirmation drafts: user, configuration, project, operation summary, frozen parameters, validity period, status, execution key. Methods belong to `AssistantRepo` |
| `bot_native_sessions` | Created and written in stage B: configuration, project, platform user, conversation, interaction, engine, requested session ID, native session ID, server-side storage scope, relative log path, lifecycle, and cleanup state. Methods belong to `AssistantRepo` |

Indexes:

- `idx_bot_queue` covers configuration, status, and `next_send_at_us`; the pending-status query and the records page each get the indexes they need.
- Body text uses utf8mb4.
- Equality comparison of identifiers uses a stable derived key or a binary comparison, to avoid case folding.

#### Interaction status enum (`bot_interactions.status`)

| Status | Meaning | Terminal |
| --- | --- | --- |
| `queued` | Enqueued, waiting to execute | No |
| `running` | The worker holding the lease is executing the model or a card action | No |
| `ready` | The reply body is saved and waiting to be sent (including replies parked while the bot was disabled) | No |
| `sending` | Claimed for sending; the network call may be in progress | No |
| `replied` | The platform confirmed delivery, or an admin manually confirmed receipt (`receipt_source=manual`) | Yes |
| `reply_failed` | The platform explicitly rejected it, it explicitly was not delivered and retries are exhausted, or the reply route expired | Yes, can be resent manually |
| `reply_unknown` | Delivery cannot be confirmed; waiting for manual verification | Yes, can be confirmed or resent manually |
| `cancelled` | Cancelled before execution, or cancelled during execution because of disabling or deletion | Yes |

The existing `ExpireBotCard` records an expired card as `replied` and writes the reason; this behavior stays unchanged.

#### Notification status enum (`notification_deliveries.status`)

| Status | Meaning | Terminal |
| --- | --- | --- |
| `pending` | Waiting to send or to retry | No |
| `sending` | Claimed for sending | No |
| `sent` | The platform confirmed delivery, receipt was confirmed manually, or the WeCom card was handed to the interaction queue | Yes |
| `failed` | The platform explicitly rejected it, or retries are exhausted | Yes, can be retried |
| `send_unknown` | Delivery cannot be confirmed; waiting for manual verification (new) | Yes, can be confirmed or resent manually |
| `awaiting_authorization` | The channel authorization has expired | No, retried once authorization is restored |
| `target_unavailable` | The target is unavailable | Yes, can be retried |
| `cancelled` | The bot was disabled or deleted, the source was deleted, or the project does not match | Yes |
| `expired` | More than 24 hours old, or the waiting node has already moved on | Yes |

Notifications do not use the interaction `reply_*` status names. Frontend badges and queries handle the two tables' enums separately.

### 5.2 Database time

For all leases, send windows, retry times, and route validity periods, **both writes and comparisons use database time**; the Go process's wall clock is used only to decide when to cancel early locally.

- **Storage format.** These fields are stored as epoch microseconds in `BIGINT` columns whose names end in `_us`, avoiding format and time zone differences between MySQL `DATETIME` and SQLite text times when comparing.
- **Dialect function.** `internal/repo/dbtime.go` provides `dbNowUS(db)`, which returns the current dialect's SQL expression:
  - MySQL: `CAST(UNIX_TIMESTAMP(NOW(6)) * 1000000 AS SIGNED)`, independent of the session time zone;
  - SQLite: `CAST(ROUND((julianday('now') - 2440587.5) * 86400000000.0) AS INTEGER)`.
- **Writes and comparisons both happen in SQL.** Writes use `SET lease_until_us = <dbNowUS> + 45000000`, and comparisons use `lease_until_us > <dbNowUS>`. The Go side does not pass in the current time.
- **Tests.** Stage B writes dedicated tests for this function, covering SQLite writes, comparisons, second-boundary crossings, and `OpenTest` time injection; the MySQL tests cover the same assertions. Controllable-clock tests work by replacing the `dbNowUS` expression with a fixed value.
- **Display columns.** The existing `DATETIME` columns (such as `lease_until`) are kept and written in the same statement, for display and compatibility only; they take no part in comparisons.

### 5.3 Credential encryption

`internal/credcrypt` uses AES-256-GCM from the standard library and generates a random nonce for every encryption.

**Key configuration.** Injected through `AGENTFLOW_CREDENTIAL_KEYS`, in the format `kid:base64(32 bytes)[,kid:base64(32 bytes)]`; the first key is the current write key.

**Ciphertext format.** Wrapped as `lf1:<kid>:<base64(nonce || ciphertext)>`. The credential content is serialized as `{"secret":"..."}`, and the AAD encodes the configuration ID and channel. For a conversation webhook, the AAD encodes the configuration, the interaction ID, and the field's purpose.

**Read and write rules:**

- Historical plaintext can still be read, and the admin page marks it "pending migration".
- Data with the `lf1:` prefix must be parsed as ciphertext, and a decryption failure returns an error directly.
- New writes need a valid key; when the key is missing, return `503 credential_key_missing`.

**Migration command.** Add an operations subcommand, `-credential-action status|reencrypt`, which migrates old plaintext or old-kid ciphertext entry by entry on an explicit command and records the counts of successes, skips, and failures. The command can be run repeatedly. Key parsing and Repo injection use the existing wiring entry point, and logs record only the kid and counts.

### 5.4 Manual migration order

Follow the "incremental DDL and manual data migration" convention in `AGENTS.md`. The production MySQL is the acceptance database, and SQLite `OpenTest` is used for service tests.

1. **Back up and run read-only checks.** Back up the database and the old binary. First run the read-only checks, listing duplicate enabled WeCom configurations, orphaned bindings, and bindings whose ownership cannot be determined.
2. **Stop the old replicas and start the new version in maintenance mode.** First stop **all** old-version replicas. `AGENTFLOW_BOT_WORKERS_ENABLED` is a switch added in stage B that the old binary does not recognize, so you cannot rely on it to pause workers on the old version. Then start one new-version instance with `AGENTFLOW_BOT_WORKERS_ENABLED=false`. With the switch off:
   - neither the conversation nor the notification background entry point starts;
   - the bot configuration write APIs return `503 bot_maintenance`;
   - the incremental DDL at startup fills in missing tables, columns, and indexes, and `receive_slot` starts out `NULL`.
3. **Run the `036` backfill section.** It fills in the channel, external app ID, receive slot, physical enabled-state columns, and version columns. Missing legacy channel values are uniformly treated as WeCom. Handle duplicate slots before the backfill; if the script fails, the transaction rolls back.
4. **Run the `037` ownership queries.** For unambiguous matches, backfill `config_id` for bindings and challenges. For records where several configurations share a legacy WeCom identity, keep a list and confirm ownership against the configuration that is actually enabled.
5. **Re-encrypt credentials.** Configure the same keyring on all replicas, run the explicit `reencrypt`, and check the counts.
6. **Resume service.** Restart all new-version replicas with `AGENTFLOW_BOT_WORKERS_ENABLED=true`. Verify WeCom first, then enable Feishu and DingTalk in turn.

**Script notes:**

- `036` also completes the baseline DDL for `bot_native_sessions` and the project ownership snapshot for interactions.
- For historical native sessions, `037` outputs two separate lists, "provable mappings" and "needs verification"; records with insufficient mapping evidence are marked as needing verification.
- The scripts confirm that the required columns exist before referencing them; DDL and backfill run in separate sections and stop on the first error.
- MySQL version compatibility is verified with the target test image, and explicit manual DDL is generated from the schema check.
- Table row counts, binding ownership counts, and conflict counts are recorded before and after the migration.

**Upgrade and rollback.** After the upgrade, all running replicas use the same new lease protocol. Once credential encryption is done, a rollback binary must be able to decrypt in the same way; to go back to an older version, use the backup taken before the upgrade and check the business data added during the downtime window.

## 6. Inbound, binding, and business permissions

### 6.1 Shared inbound flow

Processing chain: `SDK event → validate current configuration and app/tenant → classify → enqueue in a transaction → platform acknowledgement → worker executes`. Stage A already extracted "create an interaction from an event and enqueue it" into `Service.accept` in `inbound.go`; WeCom, the mock channel, and the later Feishu and DingTalk adapters all go through this entry point.

**Acknowledgement deadline.** The Feishu handler does only validation and a bounded database transaction and has to stay within the official acknowledgement window of about 3 seconds, so the enqueue operation gets a short timeout.

**Acknowledgement result.** A successful insert and a duplicate event are both acknowledged normally. If the database write fails, the handler returns an error; the pinned Feishu SDK version replies 500 on that basis, and the platform redelivers later (see section 8.2). [Feishu long connection](https://open.feishu.cn/document/ukTMukTMukTM/uYDNxYjL2QTM24iN0EjN/event-subscription-configure-) · [Feishu event redelivery](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/event-subscription-guide/event-subscriptions)

**Deduplication.** The business deduplication key is `IdentityScope + platform business message ID`, and the platform event ID is stored separately for troubleshooting. When the platform redelivers, the same business message is executed only once even if the event ID differs. The acknowledgement message is likewise sent through a persisted record, with a different key from the final reply.

**Input limits:**

- The text limit for new channels is tentatively 8000 Unicode characters.
- For non-text and oversized input, only the type and length are recorded, and the user is notified subject to rate limiting; the body is classified before it reaches the assistant.
- WeCom keeps its existing input and history limits.
- The same conversation of the same bot is processed serially.

### 6.2 Two-phase binding

1. An unbound private-chat sender receives `/bot-bind.html#request=<nonce>`. The server stores only the hash of the nonce, valid for 15 minutes.
2. The web page signs in through the existing `/api/auth/current` and shows the channel, bot name, project, the redacted sender, and the account to be bound.
3. After the user confirms, the page issues a same-origin POST to `/api/bot-bindings/claim`. The server stores the digest of a short-lived confirmation code, and the page shows `/bind <code>`.
4. The user sends the confirmation code in the original IM. The adapter reads the sender from the original bot's trusted event; the shared handler validates the configuration scope, the original sender, the validity period, and the confirmation code digest, and in a single transaction writes the binding and consumes the challenge.
5. After a successful binding, the user is told to resend the business request. Challenges, confirmation codes, and binding commands are stripped before they reach the model or the history.

**Unbinding and rechecks.** Keep the existing `/unbind` command and the unbind entry in personal settings. Both the status API and the confirm API recheck that the configuration exists, the bot is enabled, the current account is valid, and the user has project access. The binding page accepts only same-origin write requests, and authorization depends on the web sign-in session.

**Rate limiting:**

- Guidance messages are sent at most 3 times per 10 minutes by default; a user requesting a new link can do so at most once per minute; counting uses atomic updates.
- When a valid challenge already exists, the user is told to check the previous link.
- Old links are stored only as hashes and cannot be regenerated; when a user requests a new link, the old challenge is invalidated and a new one is created.

### 6.3 Business execution and read-only constraints

`botExecutionUser` reads the current configuration and binding every round and checks that the user exists, the bot status, project membership permissions, and the configuration version. Every tool call still goes through the platform's existing permission checks. Binding validity and tool authorization are verified once more at the execution boundary, to cover users who are unbound or lose permissions mid-execution.

Stage D adds an explicit read-only flag to `assistantExecMode` and carries it through the tool catalog, the tool gateway, and terminal draft handling:

- **Platform tools.** Read-only tools stay open according to project permissions; write tools are rejected by the same policy in both the tool catalog and the execution gateway.
- **External MCP and native tools.** Classified by their actual capabilities, and only those confirmed read-only are opened. CLI commands, file writes, and any other tools capable of writing are always rejected in read-only mode.
- **Write drafts.** When the model produces a write draft, the reply is "Confirm this action on the platform page". In the first round, new channels complete only status queries through the read-only assistant.
- **Model credentials.** Uses the bound user's own model credentials; if the user has not configured a key, they are asked to configure one, and it never falls back to the bot creator's identity.
- **Prompt boundary.** The model input keeps the role hierarchy and the user's original message, and input markers in the prompt distinguish where material comes from. Write permissions and target validation are enforced on the server and do not rely on the prompt.

The policy is verified with three kinds of real project queries: project status, LOOP progress, and the user's own to-dos. The first batch of real acceptance uses an ordinary project member account.

## 7. Connection leases and the send state machine

### 7.1 Lock order, connections, and interaction ownership

**The lock order is fixed: configuration → connection → interaction/delivery.** When a table type has multiple rows, lock them in ascending primary-key order. Every write with an ownership condition (saving a result, starting a send, writing back a send result, writing a card task ID, switching conversations, recovery, disabling, deleting, manual resend, manual confirmation) runs in a single transaction with these steps:

1. `SELECT … FROM notification_bots WHERE id = ? FOR UPDATE`: read the physical columns `enabled`, `interaction_enabled`, and `config_version`.
2. `SELECT … FROM bot_connections WHERE bot_id = <bot.LeaseKey()> FOR UPDATE`: check `owner`, `epoch`, and `lease_until_us > <dbNowUS>`. Deleting, disabling, and manual operations have no connection owner; they only take the lock and do not compare the owner.
3. Update the interaction or delivery row conditionally and check `RowsAffected`.

```sql
-- Step 3 example (MySQL); steps 1 and 2 already hold their locks in the same transaction
UPDATE bot_interactions
SET status = ?, updated_at = ?
WHERE id = ?
  AND status = ?
  AND lease_owner = ?
  AND lease_epoch = ?;
```

If any condition in steps 1 or 2 fails, or step 3 updates 0 rows, return `ErrLeaseLost` or an explicit state conflict, and the execution loop stops its local work immediately. SQLite has no row locks and serializes with a database-level write lock; `r.locking(tx)` adds no clause on SQLite, and the semantics are the same in tests. The stage C review checklist walks through the lock order on every write path one by one; the MySQL tests use two concurrent transactions to reproduce the interleaving of "delete" and "write back result" and confirm there is no deadlock.

**Connection lease.** Keeps the 45-second TTL and 10-second renewal, with writes and comparisons using database time per section 5.2.

- When the owner changes or the lease expires and it is claimed again, `epoch` is incremented atomically; when the same valid owner renews, the epoch stays unchanged.
- When claiming an interaction, store `lease_owner`, `lease_epoch`, and `config_version`. Connection-related Repo methods are keyed uniformly by `bot.LeaseKey()`; the configuration filter used when claiming interactions uses `bot.ID`.

**Renewal failure and recovery.** When the receiving replica fails to renew, it closes the connection and cancels the model and send contexts. On recovery:

- A `running` record under an old epoch gets the existing notice "Execution was interrupted; please verify the result";
- A `ready` record continues to deliver its saved result.

### 7.2 Reply sending, retries, and terminal states

```text
queued → running → ready → sending → replied
             └──interrupted──→ ready (interruption note)

sending → clearly not delivered, retry limit not reached   → ready (next_send_at_us, body and key kept)
sending → clearly not delivered, retry limit reached       → reply_failed (undelivered_exhausted)
sending → explicitly rejected by the platform              → reply_failed
sending → delivery unknown (Feishu, within window)         → ready (same key, backoff by window)
sending → delivery unknown (Feishu window expired / WeCom / DingTalk) → reply_unknown
ready   → reply route expired                              → reply_failed (route_expired)
reply_unknown / reply_failed → manual resend               → ready (generation + 1, new key)
reply_unknown → manually confirmed received                → replied (receipt_source=manual)

queued              → disable / delete → cancelled (bot_disabled / bot_deleted)
running             → disable / delete → cancelled, and a cancel signal is sent to the local task; the execution record is kept
ready               → disable          → stays ready (parked, not claimed while disabled)
ready               → delete           → cancelled (bot_deleted, body kept on the records page)
sending             → disable / delete → reply_unknown (bot_disabled_during_send / bot_deleted_during_send)
```

**The two kinds of automatic retry are handled separately:**

| Result | Basis | Handling |
| --- | --- | --- |
| `Delivered` | The platform confirmed the reply succeeded | Recorded as `replied`, with the receipt saved. This status means only that the platform confirmed it was sent |
| `NotDelivered` | There is evidence the request was never submitted, or the platform explicitly said it was not sent and can be retried | **Retried by count**: after the first failure, up to 3 automatic retries at 5 seconds, 30 seconds, and 2 minutes, counted separately in `undelivered_retries`; when exhausted, it becomes `reply_failed` (a notification becomes `failed`). The same on every channel, and retries reuse the same key |
| `Rejected` | The platform explicitly rejected it | Goes straight to `reply_failed` and shows a safe error code. Rate-limit codes and refreshable auth errors that have been verified are treated as `NotDelivered` |
| `Unknown` | The request may have been written out: a receipt read timed out, the network dropped, or the process exited during sending | **Feishu**: recover by the fixed key and time window (section 7.3), not counted in `undelivered_retries`; becomes `reply_unknown` when the window expires. **WeCom, DingTalk**: go straight to `reply_unknown` (a notification becomes `send_unknown`) |

Sending steps:

1. Claim a `ready` record and recheck the binding, project, current configuration, and reply route. The recheck is against the current configuration, requiring a valid app identity, tenant scope, and enabled state, and does not require equality with the `config_version` at the time the reply was generated. This way a reply parked while the bot was disabled can still be sent after it is re-enabled.
2. Atomically write, in the lock order from section 7.1: `sending`, the first `send_started_at_us` of the current generation (written only when empty), the send count, and the short send lease `send_lease_until_us`. The `send_key` was already persisted when the reply was first generated.
3. Call the SDK only after the transaction commits; network operations are not inside the transaction. A single send times out after 10 seconds, and before sending the connection lease must have at least 15 seconds left.
4. Classify by platform receipt and request evidence, and write back the result and platform message ID conditionally.

**Delivery evidence.** When `WriteJSON` reports an error, the request may have been partially written; an HTTP 5xx can also appear after the platform has already processed the request. So classification is based on the actual request evidence, not the error type. For the existing WeCom path of "if streaming fails, proactively send once more", from stage C the fallback send is used only when non-delivery is confirmed.

**Send window at owner takeover.** When an interaction in `sending` state is taken over by a new owner, it keeps its original send reservation window. The new owner has to wait until the original send lease expires, plus a reserved clock-skew margin, before it performs platform-idempotent recovery or marks the record as needing verification. External IM APIs cannot inspect the database epoch, so duplicate sends are prevented jointly by the send window, the fixed key, and the unknown state.

**Disabling and deleting.** Both the disable and delete transactions run in the lock order:

- **Late writebacks.** If a successful writeback commits first, the interaction stays `replied` and the notification stays `sent`; if the disable or delete commits first, the `sending` record becomes `reply_unknown` or `send_unknown`. A late writeback from the old worker stops because the state, lease, or configuration check fails, and the late receipt is written to a separate audit.
- **Records awaiting verification after deletion.** They can still be verified manually and confirmed as received; manual resend returns `409 bot_deleted`. The delete transaction clears the reply route, the send lease, and the old writeback credentials, and keeps the body, generation, key, and any existing receipt. Conversation records hold a project ownership snapshot, so project admins can keep viewing them from the project records page.
- **Replies parked while disabled.** The records page shows "Parked while disabled". After re-enabling, replies whose route is still valid are sent normally, and expired ones become `reply_failed` (`route_expired`).
- **Effect of disabling on notifications.** Keeps the existing behavior: a task found disabled when claimed is recorded as `cancelled`, and one in `sending` becomes `send_unknown`.

### 7.3 Fixed key and manual handling

**Fixed key.** When the reply is first generated, a random UUID or an equivalent opaque key is persisted. Automatic retries read the same key, body, and target from the database.

**Feishu recovery window.** Feishu's `uuid` parameter provides a one-hour request deduplication window, and this plan uses "the first `send_started_at_us` of the current generation + 55 minutes" as the recovery limit:

- **Clock.** The first timestamp is written with database time, and recovery and retry eligibility are computed on the same database clock. Automatic retries, connection ownership changes, and process restarts do not reset this value.
- **Check before every send.** The window is rechecked before every SDK call, and the timeout of a single request must also fall within the limit.
- **Backoff.** Within the window, back off at 5 seconds, 30 seconds, and 2 minutes in turn, then at most once every 2 minutes; at the deadline the record becomes `reply_unknown`.

[Reply deduplication field in the pinned Feishu SDK version](https://github.com/larksuite/oapi-sdk-go/blob/v3.13.0/service/im/v1/model.go)

**The SDK's own retries.** The adapter explicitly sets the retry policy of the SDK and the HTTP client, so that underlying retries reuse the same key. For sends without platform idempotency protection, the shared state machine decides whether to retry, and the SDK's automatic resend option is turned off.

**Records page actions.** For WeCom and DingTalk, which lack a verified platform idempotency capability, `Unknown` always goes to `reply_unknown`. The records page offers two separate actions, "Confirm received" and "Resend"; "Resend" clearly warns that it may create a duplicate.

**Manual resend:**

- Accepts only records in `reply_unknown` or `reply_failed`.
- Validated inside a transaction: operation permission, a valid bot and binding, and a still-usable target and route.
- After validation: the status changes to `ready`, `delivery_generation += 1`, a new key is generated, the send count, `undelivered_retries`, and `next_send_at_us` are reset, and the current generation's `send_started_at_us` is cleared (the database fills it in when the record first enters `sending`).
- It records the operator and the reason and delivers only the saved result; the normal send worker then claims it.
- Deduplication by the request's action key covers the status update, so a repeated click returns the same generation.

**Manual confirmation of receipt:**

- An interaction changes from `reply_unknown` to `replied`, and a notification from `send_unknown` to `sent`.
- It writes `confirmed_by`, the database time `confirmed_at`, and `receipt_source=manual`, and the UI shows "Confirmed manually".
- The related audit fields are added to the interaction and notification models together in stage C.

**Conflict responses.** When the bot has been deleted, manual resend returns `409 bot_deleted`; when the route has expired, it returns `409 route_expired`. From stage G on, DingTalk replies with expired routes can be resent through a proactive one-on-one message instead; see section 9.2.

## 8. Implementation details for the three channels

### 8.1 WeCom

**Receiving.** From stage A, `channel_wecom.go` wraps `dial`, `socket.request`, `stream`, and card updates. Errors from `socket.request` now carry the send phase, and the classification rules are:

| Situation | Classification |
| --- | --- |
| Failure before writing | `NotDelivered` |
| Write failure, or a receipt timeout, connection close, or context cancellation after writing | `Unknown` |
| The platform returns a non-zero error code | `Rejected` |

Stage A only maps the classification back onto the original behavior, so user-visible behavior is unchanged:

- `Delivered` is recorded as sent;
- `Rejected` is recorded as a send failure;
- Anything else disconnects and reconnects, then resends the `ready` record;
- After a streaming failure, the fallback send still happens once.

**Proactive notifications.** Keep using the official CLI's conversation discovery, target validation, and authorization status.

**The compatibility regression pins the following:**

- The derived results of the historical external bot ID, binding ID, message ID, and lease key;
- Private chat, group chat, in-group @mentions, the new-conversation command, and streaming progress;
- The server-side task ID and operator authorization check of `waiting` and `failed` notification cards;
- Target discovery, authorization-expiry handling, and the final text of proactive notifications;
- Platform receipts for the same key, connection interruption, unknown send results, and manual resend.

### 8.2 Feishu

**Dependency version.** The official `github.com/larksuite/oapi-sdk-go/v3@v3.13.0`. Stage A verified it with a probe module under Go 1.26.11, with these findings:

- `ws.Client.Start(ctx)` blocks and returns `context canceled` after the context is cancelled;
- It provides `Close` and `CloseAndWait`;
- When the event handler returns an error, the SDK replies 500 and the platform redelivers on that basis;
- `ReplyMessageReqBody.Uuid`, `CreateMessageReqBody.Uuid`, and the `Query` of `tenant/v2` all compile;
- govulncheck v1.9.0 found no vulnerabilities.

The dependency is written to the main module's `go.mod`, `go.sum`, and `THIRD_PARTY_NOTICES.md` when stage E first actually uses it, so that `go mod tidy` does not remove a dependency that is not yet used. [Feishu Go SDK](https://github.com/larksuite/oapi-sdk-go)

| Area | Implementation convention |
| --- | --- |
| App | A custom enterprise app with the bot, direct-message receive, and send permissions enabled, published to pilot members |
| Verify | Obtain a `tenant_access_token` with the App ID / Secret to validate the credentials. Tenant ownership enters `awaiting_confirmation` and is locked following the flow below |
| Tenant info helper | Call `GET /open-apis/tenant/v2/tenant/query` with the app token (the official "get tenant info" endpoint, available to custom apps, rate-limited to 1000 calls per minute). The pinned SDK version's `Tenant` model contains `tenant_key`, the tenant name, and display_id. The query result is only auxiliary information on the confirmation page, shown next to the event candidate value; an endpoint failure (such as `1184001` no permission) does not block the flow. The required permissions are as shown in the Open Platform app console |
| Connect | The official long-connection client plus a message-event dispatcher, with `WithAutoReconnect(false)`, so the shared connection loop handles reconnection. When `Start` returns, close `Conn.Done()`; `Close` calls `CloseAndWait` |
| Event | `header.app_id`, `header.tenant_key`, `event_id`, `message_id`, `sender.open_id`, `chat_id`, `chat_type`, `message_type`, text JSON |
| Reply in the original conversation | The Message Reply API, passing the original `message_id`, the text, and the persisted `send_key` (as `uuid`) |
| Proactive notification | The Message Create API, using the current bot's verified target, with a separate delivery key |
| Auth and rate limiting | Extract the platform error code from the SDK response and build an explicit retryable list; on an unknown error code, conservatively stop automatic resends and show a diagnosable reason |

**Tenant confirmation flow (`tenantState`).** Feishu and DingTalk share this state: `awaiting_confirmation` → `locked`, or `conflict` when something is wrong.

1. After a new configuration passes Verify, save `tenantState=awaiting_confirmation`. The receiving configuration occupies the unique ReceiveSlot as usual, and the connection can receive the events used to discover the tenant. The admin page shows "Awaiting tenant confirmation".
2. From the SDK connection authenticated with the current credentials, the adapter reads the first message event whose App ID matches and whose `tenant_key` is non-empty, and stores `tenantCandidate`, the event ID, the receive time, and the credential version at that time. **Writing candidate fields does not increment `config_version`.** That event ends there:
   - no binding or business interaction is created;
   - a persisted notice record replies to the sender: "The bot is finishing tenant confirmation. Please resend your message shortly."
   - when a different candidate value shows up, the state becomes `conflict`, conflict diagnostics are shown, and it waits for the admin to restart discovery.
3. The bot admin confirms the candidate tenant on a same-origin page: POST `/api/notification-bots/:id/tenant/confirm`, carrying the candidate value and `configVersion`. The transaction checks the candidate's source, the current credential version, and admin permission, then writes the fixed `tenant_key`, the confirming user, and the database confirmation time, sets the state to `locked`, and increments `config_version`. Because step 2 did not change the version, the version the admin page holds is still valid; locking does not trigger a reconnect either (see section 4.3).
4. After locking, ask the test user to resend a business message. From then on, every event received must match the fixed value. When credentials of the same app are rotated, the locked scope is kept and event ownership continues to be checked. To change the app or an already locked tenant scope, create a new configuration.
5. The stage E adapter tests, HTTP tests, and real tests cover: before discovery, candidate collected, concurrent confirmation, credential rotation, and cross-tenant messages rejected after locking. A bot that has obtained a token but is not yet locked keeps showing "Tenant awaiting confirmation" in the UI and the API.

Feishu event samples must cover: tenant or app mismatch, the same message with different delivery IDs, an app-scoped `open_id`, a short transaction failure, and SDK shutdown. When the recipient uses `open_id`, its app scope is preserved. [Feishu identity scope](https://open.feishu.cn/document/platform-overveiw/basic-concepts/user-identity-introduction/introduction)

### 8.3 DingTalk

**Only part of the SDK is used.** The dependency is the official `github.com/open-dingtalk/dingtalk-stream-sdk-go@v0.9.1`, the latest stable release (there is also `v0.9.2-beta.1`). The stage A probe found the problems below, so **stage F does not use the SDK's `StreamClient` connection loop or `ChatbotReplier`**:

| Problem | Evidence | Impact |
| --- | --- | --- |
| If another frame arrives after a heartbeat timeout, an unrecovered panic exits the process | In the probe, the server did not reply with a pong and pushed a text frame after 10 seconds; the child process exited with `send on closed channel` (exit 2). The cause is that `processLoop` closes `readChan`/`closeChan` when it exits, while the read goroutine and the pong-timeout goroutine still write to them | The whole host process crashes and service for every project is interrupted |
| `Start` does not accept a context when connecting | It calls `dialer.Dial` internally instead of `DialContext` | Stopping can hang |
| Automatic reconnect loops forever on `context.Background()` | The `reconnect` implementation | It can reconnect even after `Close` is called, leaving a zombie connection |
| `ChatbotReplier` uses the default redirect policy and a fixed 5-second timeout, and does not close the body on a 200 response | The `ReplyMessage` implementation | Violates the "no redirects" convention and leaks connections |

Stage F adopts only the parts of the SDK that were verified and have no side effects:

- Use `payload.ConnectionEndpointRequest/Response` to get the endpoint (at implementation time this became a self-built request: the SDK's `GetConnectionEndpoint` hangs off `StreamClient` and uses the default transport and redirect policy, which conflicts with the HTTP conventions of this section);
- Use the `payload` package to parse DataFrames and build acknowledgement frames;
- Use `chatbot.BotCallbackDataModel` to parse events.

The WebSocket read/write loop, heartbeat, and reconnect are implemented by the adapter on top of the main module's existing `gorilla/websocket v1.5.3`, with the same lifecycle as the WeCom connection.

The conversation webhook and proactive sending use a self-built HTTP client: redirects are forbidden, explicit timeouts are set, and the response read length is limited. If upstream fixes the problems above and ships a stable release, evaluate switching back to the SDK loop.

**Credential validation.** The SDK has no access token API, so Verify calls the official `POST https://api.dingtalk.com/v1.0/oauth2/accessToken` directly. [DingTalk Stream Go SDK](https://github.com/open-dingtalk/dingtalk-stream-sdk-go)

| Area | Implementation convention |
| --- | --- |
| Verify | Validate the Client ID / Secret with the official accessToken API |
| Tenant confirmation | Reuses the `tenantState` from section 8.2. The admin must enter the corporation's CorpId by hand, which is stored as the expected value, with the state `awaiting_confirmation`. When the tenant field of the first trusted event matches the expected value, the state automatically becomes `locked`, recording the event ID and the database time, with the admin who entered the CorpId recorded as the confirmer, and `config_version` is incremented; when it does not match, the state becomes `conflict`, no business is processed, and the admin must correct it and rediscover. While waiting for confirmation, messages get the same notice reply as in Feishu |
| Connect | A self-built Stream read/write loop that registers the bot callback topic; after an event is stored successfully, reply with a success acknowledgement frame, and when storing fails, reply with an error frame |
| Sender | Prefer the verified `senderStaffId`, combined with the current tenant scope; when the field is missing, refuse business execution and record a diagnostic |
| Event | `msgId`, `conversationId`, `conversationType`, `chatbotCorpId`, `senderCorpId`, `msgtype`, `text.content` |
| App ownership | Bound to the current app's connection. When the platform's raw event carries `robotCode`, parse and check it; fields the SDK model does not expose are covered by parsing tests on the raw payload |
| Conversation reply | Store the ciphertext of `sessionWebhook` and `sessionWebhookExpiredTime`, interpreting the latter in milliseconds and converting it to `route_expires_at_us`; leave a safety margin for the timeout before sending |
| Expiry | Save the business result with the reason "conversation reply authorization expired" and the status `reply_failed` (`route_expired`); the result can be viewed on the records page |
| Proactive notification | Use the official bot one-on-one proactive send API to send to a verified employee target in the same corporation, without depending on sessionWebhook |

The public event model of `v0.9.1` does not define `robotCode`, so app ownership validation is implemented on the actual connection context and the raw event contract. How the format of `chatbotCorpId` corresponds to the CorpId in the configuration is recorded in the channel runbook after real pilot verification. [Pinned DingTalk event model](https://github.com/open-dingtalk/dingtalk-stream-sdk-go/blob/v0.9.1/chatbot/model.go)

The conversation webhook accepts only the platform HTTPS address given by a trusted Stream event: validate the officially allowed hosts and paths, forbid redirects, and fix the request method and content. Neither user input nor model output can supply this address. Once sending reaches a terminal state, the authorized URL is cleaned up according to the data retention policy.

## 9. Assistant and proactive notifications

### 9.1 Assistant integration

In the first round, the new channels enter the existing assistant through `generateBotReply`, reusing `openAssistantToolSession`, `botReplyMessages`, and the platform tool gateway. The channel adapter handles transport only, and project and user permissions are still determined on the server.

**Write policy:**

- The `auto` policy of old WeCom bots is read through a compatibility branch.
- New bots always use `readonly`.
- Stage G adds an optional `confirm` policy for WeCom: after a write draft is saved, the IM returns an operation summary and a `/bot-approve.html#draft=<id>` link.

**Web confirmation.** Requires sign-in and checks the bound user, bot configuration, project permissions, draft validity period, and frozen parameters.

- A draft uses a random ID. The confirm request (POST) atomically changes the status from `pending` to `executing` and passes the draft's execution key to the actual business write.
- A draft whose execution was interrupted goes to needs-verification; when the user clicks repeatedly, the current execution status is returned.
- Unbinding, disabling or deleting the bot, or revoking permissions invalidates drafts in the `pending` state.
- Draft execution reuses the existing `resolveAssistantDrafts` and preflight logic. Changes related to web confirmation live in `AssistantRepo` and `assistantHandlers`.
- The `confirm` mode for Feishu and DingTalk is opened later, once accepted against the same contract.

### 9.2 Proactive LOOP notifications

`notification.Service` keeps the existing delivery tasks, report generation, and `lease_token`. Feishu and DingTalk send through `PushSender`, which also works for configurations with only notifications enabled and conversations disabled.

1. Record the target metadata in a trusted private chat the user has already bound; the admin page picks a target from the conversations this bot already knows.
2. After the server's trial send succeeds, write `target_verified_at` and bind it to the configuration version at that time and the actual platform target.
3. LOOP generates notifications from the existing status events, covering all values of the existing enum `succeeded`, `failed`, and `waiting`.
4. Before sending, reread the bot and the target, keep the project, target, and key frozen in the delivery record, and classify the result by the rules in section 7. A notification's unknown delivery result uses `send_unknown`.
5. When handling a node-waiting notification, reuse `waitingNodeStale` and the existing round validation; if the node has already moved on, cancel the stale notification.

**Target maintenance:**

- After a bot's secret is replaced, re-verify the original app identity, and update the target's verification state together with the rotation result.
- When switching targets, old pending tasks are either cancelled explicitly or migrated by a manual choice, and the action is recorded.

**Extra DingTalk restrictions:**

- A DingTalk notification configuration can be enabled only after the independent proactive send API has been verified for real.
- The admin page shows receiving connection health, conversation reply capability, and proactive send permission separately.

**Resending expired DingTalk replies through proactive one-on-one messages (stage G).** The precondition is that this bot's proactive one-on-one sending has passed real verification, that is, `target_verified_at` is valid. When the precondition holds, for a DingTalk private-chat reply in the `reply_failed` state with reason `route_expired`, an admin can **explicitly choose** "Send as proactive one-on-one message" on the records page. The server rechecks the following inside a transaction:

- The operator's admin permission on the bot;
- The original sender's binding is still valid and still has permission on the project;
- The target is a one-on-one chat target this bot has verified, belongs to the original sender, and is in the same tenant scope.

After validation, it is handled by the rules for manual resend: `delivery_generation += 1`, a new send key is generated; the reply route switches to proactive sending and delivers only the saved result; the operator, reason, and route switch are recorded. When there is no verified target, the button is not shown and the API returns `409 push_target_unverified`.

### 9.3 Stage G implementation notes (differences from the above)

- **Target verification is recorded on the binding.** Section 5.1 puts `target_verified_at` on `bot_conversations`. The implementation puts it on `bot_user_bindings`: the notification target for Feishu and DingTalk is the member bound in a one-on-one chat with this bot (Feishu open_id, DingTalk staffId), and unbinding or rebinding clears the verification, which is more direct than recording it per conversation. The `target` on the configuration stores only the selected member, and the verification status is read from the binding for display.
- **Verification is not tied to the credential version.** The app identifier cannot be changed after creation, and when the secret is replaced the same app is validated first, so verification stays valid after rotation and does not expire with the credential version.
- **Business writes have no idempotency key.** Section 9.1 requires passing the execution key to the business write; the platform write APIs currently have no idempotency parameter. In the implementation the execution key is recorded only on the draft, "execute only once" is guaranteed by the locked `pending → executing` state transition, and a draft whose execution was interrupted becomes needs-verification and is not executed again.
- **Handling of switching the recipient covers only Feishu and DingTalk.** WeCom's behavior of switching the receiving conversation is unchanged, so as not to change how existing configurations are used.

## 10. Stage task checklist

| Stage | Specific changes | Verification that must pass |
| --- | --- | --- |
| A | Define the channel contract, wrap WeCom, add the mock channel, extract the shared inbound entry point, classify send results; verify the pinned SDK versions with a probe module | All existing WeCom cases pass; the mock channel can control receiving, receipts, and disconnects; the probe records the SDK lifecycle, acknowledgement behavior, and vulnerability scan results |
| B | Domain fields and identifier methods, physical columns (including enabled state and versions), the `dbNowUS` dialect function, credential encryption, lifecycle transactions, the CLI session mapping table and its pre-launch write, the maintenance switch, manual SQL, the configuration UI | Historical key values are byte-for-byte equal; concurrent saves enable only one receiving configuration; the SQLite and MySQL database-time comparison tests pass; native CLI runs for new bots are traceable; key rotation and migration re-entry pass |
| C | epoch, lock order and ownership conditions, send key, two-phase sending, short send lease, the two kinds of retry, disable and delete semantics, status enums, manual operations | A stale owner cannot save results; `sending` recovery respects the window; the unknown state is never mistakenly recorded as success; exhausted retries turn into a failure; disabling keeps `ready`; delete and writeback running concurrently do not deadlock |
| D | Two-phase binding metadata and rate limiting, project permission recheck, read-only tool policy | Someone else clicking the link cannot complete the original sender's binding; permission revocation takes effect; write tools and native writes are rejected |
| E | Feishu Verify / Connect / Reply, tenant confirmation (including the tenant info helper query), the bot configuration form, official event fixtures; write the dependency | Before locking, only candidates are collected; after locking, binding, status queries, same-message deduplication, and restart recovery are completed in a real tenant |
| F | The self-built DingTalk Stream loop, tenant confirmation (manually entered CorpId), conversation route ciphertext and expiry; write the dependency | A real enterprise passes the same cases as Feishu; expired replies can be verified on the records page; connection errors do not make the process exit |
| G | Independent proactive sending, the three kinds of LOOP notification, WeCom confirm, identity revocation linkage, expired DingTalk replies resent through proactive one-on-one messages | A notification-only bot sends successfully; stale waiting notifications are cancelled; repeated confirmation executes only once; switching to proactive sending rechecks and uses a new key |
| H | Batched cleanup, installation and configuration, the migration and rollback runbook, the final test record | Real acceptance results for the three channels are traceable; CI, API, and frontend docs match the final implementation |

**Data retention.** Tentatively, bodies are kept for 90 days and terminal-state metadata for 180 days, adjustable through configuration. Cleanup runs hourly in batches of 1000 records, filtered by a terminal-state allowlist and the actual completion time. `running`, `ready`, `sending`, and records awaiting verification are kept until a manual resolution or an explicit business expiry.

**CLI session logs: stage B creates the mapping table and keeps writing to it; stage H implements cleanup.** One logical bot conversation can correspond to several message rounds and several native sessions, so the mapping is stored per "interaction + requested session", supporting one-to-many.

- **Written before launch.** After `generateBotReply` generates `cliSessionID` and before `runAssistantCLI` starts the process, atomically write `config_id`, `project_id`, `user_id`, `conversation_id`, `bot_session_id`, `interaction_id`, `engine`, and `requested_session_id` into `bot_native_sessions`. If the write fails, this round does not start the CLI, and the interaction record states the tracing error.
- **Fill in the actual session.** Using the existing native event parsing and the return value of `runAssistantCLI`, update the actual session ID; when the record reaches a terminal state, add the completion time.
  - On retry, if the same native session was resumed, reuse the original mapping; if a new session was actually created, add a mapping.
  - A mapping whose native session is not yet confirmed, or whose process was interrupted, keeps its tracing state.
- **Cleanup scope.** Store the server-determined storage scope and relative log path, resolve them against the user's actual CLI HOME, and verify ownership. Cleanup handles only bot native logs that meet all of these conditions: finished, past the retention period, and clearly locatable through a mapping. The cleanup result and errors are recorded per file.
- **Historical logs.** For native logs produced before the upgrade, historical mappings are generated only for sessions that have trusted records and can be associated exactly; the rest go into a `legacy_unmapped` list awaiting manual review. Logs from the web assistant and other sources under a shared HOME are handled according to their own ownership.

Stage B verification covers: the mapping stored before launch, a mapping write failure, an actual session that differs from the requested ID, multiple rounds of the same bot conversation, and crash records. Stage H builds logs from mixed sources in a temporary directory and verifies that only the expired bot files the mappings point to are deleted.

### 10.1 Stage H implementation notes (differences from the above)

- **Cleanup scope includes existing WeCom data.** The retention rules apply to all terminal-state records in `bot_interactions`, `notification_deliveries`, and `bot_pending_drafts`, regardless of channel, so the first cleanup after the upgrade will handle historical WeCom records. Step 7 of section 2 of the runbook requires confirming the retention settings first.
- **Completion time of notification records.** `notification_deliveries` has no completion-time column, so the check is that "the creation time, last attempt time, and send time are all earlier than the cutoff", which means recently retried records are not cleaned up early.
- **Per-run batch cap.** At most 10 batches (1000 records each) per type per run, so that backlog data after the upgrade does not keep the database busy for a long time on the first run.
- **Feishu and DingTalk open web confirmation.** Section 9.1 originally kept Feishu and DingTalk read-only; on 2026-11-20, at the acceptance owner's request, Feishu and DingTalk can also choose "web confirmation", so that requirements, dispatches, or LOOP starts can be created in a one-on-one chat. The mechanism is the same as WeCom, with the confirmation link on its own line in plain text; "auto-execute" stays open to WeCom only.
- **Native logs are matched by file name.** The mapping does not record the log path at runtime; during cleanup, the log is found in that user's CLI HOME by the requested and reported session ID (CodeBuddy, Claude Code, Codex), and after deletion the relative path is written back to `log_path`. Other CLIs are recorded as `unsupported` and left for manual review.

## 11. Testing and acceptance

### 11.1 Automated

| Layer | Coverage |
| --- | --- |
| Adapter | Official fixtures, message fields, rejection on app or tenant mismatch, non-text and oversized input, reply key, send-phase classification, WebSocket/Stream lifecycle; the self-built DingTalk loop does not panic on heartbeat timeout, disconnect, and shutdown |
| Repo | Original WeCom primary keys unchanged, same-named IDs across bots, one-time binding, multi-replica contention, epoch, 0 rows updated, delete transactions, unique index conflicts, `dbNowUS` time comparison, lock order |
| Service | The same message delivered repeatedly; crashes before, during, and after sending; the generated result saved exactly once; `sending` recovery; races between deletion and a late receipt; parking and recovery of `ready` after disabling; retries exhausted after clear non-delivery; manual resend returning to `ready`; Feishu window boundaries on the database clock; DingTalk route expiry; notification-only configurations |
| HTTP | Unauthorized bot access, using an interaction ID across projects, credential validation failure, configuration CAS, tenant confirmation CAS, same-origin binding, permissions and idempotency of manual resend, draft confirmation |
| Frontend | Channel switching, secret state, display of connection and send capabilities, tenant awaiting confirmation and conflict, binding confirmation, the resend button, input preserved after an error |
| Real CLI | Platform tools, external MCP, and native command and file write constraints in read-only mode; bot native session mapping and cleanup of logs from mixed sources; contract tests using the existing gateway |

MySQL tests verify concurrent updates and unique indexes, and SQLite tests cover the shared business logic. Lease race tests use a controllable database clock and send barriers to reproduce this sequence: the old process pauses after `sending`, the new process takes over, and the old process resumes.

Development uses the repository's current Go version: `go.mod` requires `1.26.11`. Run the packages touched by the change and the related frontend tests first, then complete the full check per the contribution requirements and the `platform` CI. [Contribution requirements](../../CONTRIBUTING.zh-CN.md) · [Platform CI](../../.github/workflows/platform.yml)

```bash
# Run in the IM development directory
go test -p=2 ./internal/botinteraction ./internal/notification ./internal/repo ./internal/httpapi -count=1 -timeout=600s
go vet ./...
npm --prefix webtest test
python3 scripts/check-public.py

# Build the embedded frontend, then run everything
bash scripts/build-chatbot.sh
go test -p=2 ./... -count=1 -timeout=600s

# A throwaway local MySQL test database
make test-mysql

# SDK probe (separate module)
(cd scripts/im-sdk-probe && go test -count=1 ./... && go run golang.org/x/vuln/cmd/govulncheck@v1.9.0 ./...)

# Linux CI runs the repository's scanning and coverage workflow
bash scripts/scan-secrets.sh
```

`scan-secrets.sh` currently downloads a Linux x64 binary and runs in the matching CI environment. Coverage and real-browser tests follow the grouping and gates of `platform.yml`. When dependencies change, update the third-party attribution and run the CI vulnerability check.

### 11.2 Real acceptance checklist

| ID | Scenario | Pass criteria |
| --- | --- | --- |
| IM-01 | Create and rotate a bot | The channel field, credential validation, tenant confirmation status, and connection and send capabilities are all visible; on failure the original configuration is kept |
| IM-02 | Two-phase binding | Takes effect only after both the platform sign-in and the original IM sender have confirmed; an expired confirmation code or one used across bots is rejected |
| IM-03 | Query in the original conversation | An ordinary member queries the current project's status and receives, in the original conversation, a reply executed with the correct identity |
| IM-04 | Duplicate inbound | Repeated pushes of the same business message produce only one interaction, and the model and the business run only one round |
| IM-05 | Restart and ownership change | `queued` resumes execution; `ready` sends only the saved result; after `running` is interrupted it can be verified; a stale owner cannot overwrite the result |
| IM-06 | Unknown send result | When the platform actually received the message but the local side timed out, the status is correct and it is handled per the channel's idempotency capability |
| IM-07 | Read-only and permission revocation | Write tools are blocked; unbinding and project permission revocation take effect at the next tool execution |
| IM-08 | WeCom regression | Old bots, old bindings, group chats, streaming progress, cards, and proactive notifications all pass; the fallback send change is accepted under the dedicated checks below |
| IM-09 | DingTalk reply expiry | After authorization expires the reason is recorded, the generated result can be viewed, and the resend button follows the route validity period; after stage G, an admin can explicitly resend through a proactive one-on-one message |
| IM-10 | Proactive notifications | All three channels receive `succeeded`, `failed`, and `waiting` notifications, and stale waiting notifications are cancelled |
| IM-11 | Manual resend | `reply_unknown` and `reply_failed` atomically return to `ready`, with generation incremented and the key renewed; the saved business result is reused, the operator is recorded, and the same action key is deduplicated |
| IM-12 | Data upgrade and rollback | Old records are readable, keys can be rotated, and the migration can be re-run; the maintenance window follows "stop the old replicas first, then start the new version with workers off"; every CLI session created since stage B has a mapping; the list of historical unmapped sessions is kept; rollback is done by version and data capability |

**IM-08 fallback send checks**, with evidence saved separately:

1. When it was confirmed before transmission that nothing was sent, or the platform explicitly rejected it and that error permits the fallback path: verify that proactive sending resends at most once, and record the results of both the original path and the fallback path.
2. When a streaming reply was received by the platform but the local receipt timed out: verify that the record enters `reply_unknown`, the platform send call is counted once, and the page clearly says "Delivery outcome needs verification".
3. In the previous scenario, simulate the user actually not having received it: verify that an admin can view the saved reply on the records page and either confirm it or resend it manually. The resend uses a new generation and warns that it may be a duplicate.
4. Delete the bot while sending: verify `sending → reply_unknown`, a late result from the old worker cannot overwrite it, a project admin can verify it, and the resend action returns `bot_deleted`.
5. Disable the bot while sending: verify `sending → reply_unknown`, `ready` records are kept parked, and after re-enabling, those with a valid route are sent normally.

**Feishu window checks**: use a controllable database clock to simulate the following: 54 minutes 59 seconds after the first send, 55 minutes, an instance restart, and wall-clock skew between two replicas. Check that the first send time is not reset, and that the record becomes needs-verification when the limit has been reached or the remaining time is less than one request's timeout.

For each platform, save one set of redacted evidence from a test tenant, a test project, and an ordinary member, recording the configuration version, message ID, interaction ID, platform receipt, actual result, and test time. Reports use four statuses: "Passed / Failed / Not run / Blocked".

## 12. Rollout and handoff

**The release notes and `CHANGELOG.md` must state three user-visible changes:**

1. **WeCom fallback send.** The old behavior was to proactively send once more after a streaming failure; the new behavior is to use the fallback send only for errors confirmed as not delivered, and unknown delivery results show "needs verification". Users may need to look at the saved reply on the records page and then choose a manual resend. The release notes attach the IM-08 results, the records page entry point, and the support handling steps.
2. **New WeCom bots default to read-only.** New WeCom bots default to `writeApproval=readonly` and no longer execute write operations automatically; existing WeCom bots keep their existing policy. For projects that need write operations, an admin chooses explicitly in the bot configuration (`confirm` is selectable from stage G).
3. **Handling of disabled bots.** Disabling cancels tasks that are running; replies that were already generated are parked and sent after re-enabling; records in the middle of sending go to needs-verification.

**Pilot order.** Enable in this order: the WeCom-compatible version → Feishu for one project → DingTalk for one project → proactive notifications. The migration follows section 5.4, with all replicas syncing the configuration keys and the new lease protocol. The public address keeps using `AGENTFLOW_PUBLIC_URL`, so users can open the binding page and run page from the IM.

```dotenv
AGENTFLOW_PUBLIC_URL=https://loopforge.example.com
AGENTFLOW_CREDENTIAL_KEYS=<current-kid>:<base64-encoded-32-byte-key>
AGENTFLOW_BOT_WORKERS_ENABLED=true
AGENTFLOW_BOT_MESSAGE_RETENTION_DAYS=90
AGENTFLOW_BOT_METADATA_RETENTION_DAYS=180
```

**Operations and observability:**

- The bot's App ID, secret, and tenant scope are stored through the admin page.
- Logs are correlated by project, channel, internal bot ID, and interaction or delivery ID, and record the safe error code, send phase, and platform receipt.
- Set up these observability metrics: connection errors, the oldest `queued` message, the `ready` backlog, unknown send results, and credential failures.

**Handoff items:** this plan, `docs/im-channels.md`, the API docs and OpenAPI, the manual migration scripts, configuration samples, the third-party dependency notes, the SDK probe, test results, and acceptance records from the real channels. The final PR lists the status of IM-01 through IM-12 item by item and keeps each stage's commits for review.

**External conditions still to verify:**

| Condition | How to verify | Stage | Status |
| --- | --- | --- | --- |
| SDK versions and the shutdown/acknowledgement APIs | Compile the probe against the pinned tag and check the source and actual behavior | A | Done. Feishu is usable; the DingTalk connection loop is not, so only part of the SDK is used (section 8.3); reproduction steps and call stacks are in `scripts/im-sdk-probe/README.md` |
| Feishu tenant info API | Check the official documentation and the pinned SDK version's model | A | Done. The endpoint and fields are confirmed, and the required permissions are verified in the app console |
| Feishu tenant scope and permissions | Prepare a custom app, complete trusted event discovery and admin confirmation of the tenant key, then do one-on-one send and receive | E | Code complete; the minimal permission list is in `docs/im-channels.md` 4.1, and a real tenant is still to be verified |
| DingTalk tenant identifiers and bot fields | Save redacted raw events and confirm how CorpId, the app, and the sender correspond | F | Not yet prepared |
| DingTalk proactive send permission | Complete one one-on-one notification within the corporation using the real bot API | G | Not yet prepared |
| Ownership of legacy WeCom bindings | Run the read-only SQL checks and review duplicate bots, orphaned bindings, and existing notification configurations | B, before launch | To be done |
| Target baseline drift | Before merging, recheck the files and migration numbers listed here against the target branch | Every stage | Checked against `e89cda9` |

This plan targets integration of the three channels, with Feishu as the first pilot and the new channels read-only in the first round. The implementation of each stage and the acceptance results from real tenants will be filled in by later commits on this branch.
