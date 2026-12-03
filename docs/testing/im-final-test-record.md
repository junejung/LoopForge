# Enterprise IM Integration Final Test Record (Stages A-H)

Corresponds to sections 10 and 11 of the proposal `docs/proposals/enterprise-im.md` and to the operations guide `docs/im-channels.md`. Status values: Passed, Failed, Not run, Blocked; items the acceptance owner confirmed as a whole without reporting individually are marked separately. All times are Beijing time.

## 1. Version and stages

| Item | Value |
| --- | --- |
| Branch | `feature/enterprise-im`, baseline `origin/main@e89cda9`, merged `origin/main@6f606cf` on 2026-11-20 |
| Final code commit | `6df93df` (merge commit; only documentation commits afterwards) |
| Channels | WeCom (chat, notifications, web confirmation), Feishu (read-only direct messages, notifications), DingTalk (read-only direct messages, notifications) |

| Stage | Main commits | Content | Acceptance |
| --- | --- | --- | --- |
| A | `e8f24e3`, `edd060a`, `386a7b1`, `addcaa1` | Channel contract, wrapped WeCom, SDK probe (separate module) | Automated |
| B-D | `7fc24c1` | Configuration scoping, physical columns, credential encryption, lease epoch, two-phase send, two-stage binding, read-only bot, migrations 036/037 | Automated; staging upgrade drill (section 3 of the R1 record) |
| E (R1) | `5d52656`, `57c5450`, `b533691`, `e148fe1` | Feishu direct-message round trip | Passed 2026-11-18, [R1 record](im-r1-acceptance.md) |
| F (R2) | `f9c94e0`, `64e1619` | DingTalk Stream direct-message round trip | Passed 2026-11-19, [R2 record](im-r2-acceptance.md) |
| G | `32e8eea`, `03f9541`, `74bbc34`, `f86881a` | Feishu and DingTalk proactive notifications; DingTalk expired replies resent as proactive direct messages; WeCom web confirmation | Passed 2026-11-20 (not reported item by item), [Stage G record](im-stage-g-acceptance.md) |
| H | `859e0bf`, `96efdf8`, `6df93df` | Data retention and native log cleanup, install configuration, merge into the main branch, migration and rollback handbook | This record |

## 2. Automated results for the final code (`6df93df`, 2026-11-20)

| Scope | Environment | Result |
| --- | --- | --- |
| `go build ./...`, `go vet ./...` | Go 1.26.11 | Passed |
| `gofmt -l internal cmd` | — | All files changed on this branch pass; the listed `internal/domain/workflow.go` and `internal/runtime/workspace_preparation_test.go` are also unformatted on `origin/main` and untouched by this branch |
| `go test -p=2 ./...` (run `scripts/build-chatbot.sh` first) | Local SQLite | Everything passes except the two items below |
| ↳ `cmd/agentflow` `TestSDNotifySendsReadyAndMainPID` | Local machine | Fails, environment-related: the local temp directory path is too long and the unix socket bind reports `invalid argument`; fails the same way on `origin/main@6f606cf` |
| ↳ `internal/runtime` 7 Docker cases | Local machine | Fail because the machine has no Docker; fail the same way on `origin/main@6f606cf` |
| All `internal/repo` MySQL cases | MySQL 8.4.13 | Everything passes except `TestMySQLReadsObserveExternalChangesWithoutReload`, which fails on the baseline too |
| This branch's MySQL cases: lease contention, Stage G statements, data retention | MySQL 8.4.13; MariaDB 10.11 | Passed |
| Feishu fault tests F1-F6, DingTalk fault tests D1-D5 | MySQL 8.4.13 | Passed (123 seconds, 65 seconds) |
| Data retention: retention boundaries, only terminal states cleaned, body purge leaves update time unchanged, no resend or retry after cleanup, expired drafts, batching | SQLite; MySQL 8.4.13; MariaDB | Passed |
| Native log cleanup: in a mixed-source directory only the expired files the mapping points to are deleted; files of other users, the web assistant, unexpired ones, and symlinks pointing outside HOME are kept; Codex is matched by thread ID and the thread index is cleaned; unregistered CLIs are recorded as `unsupported`; shared sessions are skipped | Local temp directory | Passed |
| Frontend `webtest` (`npm run coverage`) | Node 22.23.5 | 222 pass, line coverage 87.89% (threshold 85%) |
| `scripts/test-install.py` | Local machine | 50 pass |
| `scripts/check-public.py`, `scripts/collect-go-notices.py` | Local machine | Passed (95 modules) |
| `govulncheck ./...` | Local machine | Code unaffected (1 vulnerability in a dependency, not called) |
| SDK probe `scripts/im-sdk-probe`: tests and `govulncheck` | Local machine | Passed; no vulnerabilities |
| OpenAPI | Local machine | YAML parses; every `/api/notification*` and `/api/bot*` route in `server.go` has an entry |
| Go coverage gate, real-browser cases, `scan-secrets.sh`, Playwright e2e | — | Not run: they depend on the CI's Linux environment and browsers, and are run by the PR's `platform` and `e2e` workflows |

## 3. Final version upgrade and rollback drill

Environment: local MySQL 8.4.13. The old version is the binary built from `origin/main@6f606cf`, and the new version is the binary built from `6df93df`. Time: 2026-11-20 01:07-01:12.

**Pre-upgrade data** (written through the old version's API, with historical rows added through SQL): 4 WeCom configurations (including a shared Bot ID and one rejected duplicate enable); 4 bindings (normal, shared, orphaned, incomplete); 6 interactions: one replied 200 days ago, one replied 100 days ago, and one each of recently replied, reply failed, pending send, and executing; 4 notification delivery records: sent 200 days ago, still pending since 200 days ago, failed 100 days ago, recently sent; and one pre-upgrade native log file in the user's CLI HOME. Backup with `mysqldump --single-transaction`, 84 KB.

| Step (handbook section 2) | Actual result |
| --- | --- |
| 3. Start the new version with `AGENTFLOW_BOT_WORKERS_ENABLED=false` | Workers disabled; connections `offline`; saving a configuration returns `503 bot_maintenance`. **Data retention did not run**: the 6 interactions and 4 notifications were left as they were, and the log has no `bot retention` |
| 4. 036, run twice | All 15 new columns `present=1`; `wecom` has 4 configurations, 2 receive slots, 0 not backfilled; 0 interactions missing a project. Both runs output the same. The `updated_at` of the 200-day-old interaction was not changed |
| 5. 037, run twice | The shared and orphaned bindings are listed once each; the 2 uniquely owned ones are backfilled; `legacy_unmapped` lists 4. Both runs output the same |
| 6. Credentials | `plaintext=4` → `reencrypt` rewrites 4 → running it again skips 4 → `plaintext=0 kid_h1=4`; no plaintext in the database |
| 8. Restart with workers enabled (default 90/180 days) | Log `bot retention: interaction bodies=2 interactions=1 notification bodies=2 notifications=1 …`. The replied interaction and the sent notification from 200 days ago were deleted; the 100-day-old interaction's body was cleared, `body_purged_at` recorded, and `updated_at` kept its original value; the 100-day-old failed notification's body was cleared with `content_source=purged`, and a retry returns 409; recent records, pending sends, and executing interactions were left as they were; the notification still pending since 200 days ago was not deleted (the notification worker handles it as expired by the original rules); the pre-upgrade native log file is still there |
| New schema | `bot_interactions.body_purged_at` and `send_route`, `notification_deliveries.send_key` and `receipt_source`, `bot_native_sessions.cleanup_detail` and `cleaned_at`, and `bot_user_bindings.target_verified_at` were added by the startup DDL; `bot_pending_drafts` is `utf8mb4_unicode_ci` |
| Rollback A: the old version runs directly on the migrated database | It can start, read the configuration, and hold connections, but the secrets are ciphertext now and the old version cannot use them. **Not supported** |
| Rollback B: restore the backup, then start the old version | The row counts of the 4 tables match the pre-upgrade state (6 interactions, including the records deleted by retention cleanup), secrets are plaintext, and the database has no new columns; the old version reads the 4 bots and holds connections |

The local machine has no real WeCom callbacks, and the WeCom connection stayed in "Reconnecting", the same as in the R1 drill.

## 4. Traceability of the live acceptance checklist (proposal section 11.2)

| ID | WeCom | Feishu | DingTalk | Evidence |
| --- | --- | --- | --- | --- |
| IM-01 Create and rotate bot | Regression item, not run separately | Passed (R1-01, R1-02) | Passed (R2-01, R2-02) | R1 and R2 records; rotation was not run in the live environment, but is covered by automated tests |
| IM-02 Two-stage binding | Regression item, not run separately | Single-person path passed (precondition of R1-05), cross-person not run (waived) | Single-person path passed (R2-04) | `64e1619` fixed the link for plain-text channels |
| IM-03 Original-conversation query | Regression item, not run separately | Passed (R1-05 got a natural-language reply) | Passed (R2-02 first message got a reply) | The three kinds of queries were not reported item by item |
| IM-04 Duplicate inbound | Not run | Not run (waived), F1 and F2 pass | Not run (waived), D1 and D2 pass | Fault tests |
| IM-05 Restart and takeover | Drill step 8: executing changes to "interrupted", pending sends kept | Not run (waived), F4 and F5 pass | Not run (waived), D3 and D4 pass | Fault tests, section 3 of this record |
| IM-06 Unknown send result | Not run | Not run (waived), F5 and F6 pass | Not run (waived) | Automated |
| IM-07 Read-only and permission revocation | Regression item | Write request rejected passed (R1-05); revocation not run (waived) | Not run (waived) | Read-only policy and revocation tests |
| IM-08 WeCom regression and backup send | Not run (waived, R1-12) | — | — | Unit tests; in staging the existing bot is readable, decryptable, and holds connections |
| IM-09 DingTalk reply expiry | — | — | G-07 confirmed passed (not reported item by item) | D5, Stage G service-layer tests |
| IM-10 Proactive notifications | G-10 regression confirmed passed (not reported item by item) | G-01 and G-03 confirmed passed (not reported item by item) | G-02 and G-03 confirmed passed (not reported item by item) | Stage G record |
| IM-11 Manual resend | Not run | Not run | G-07 confirmed passed (not reported item by item) | Automated |
| IM-12 Data upgrade and rollback | Passed (drill environment: section 3 of R1, section 3 of this record) | Same as left | Same as left | The team staging database ran the handbook once at the time of R1; the final version was run only in the drill environment |

**Data retention (Stage H) has no live acceptance item**: cleanup starts only after the default 90 days, and the staging environment has no data that old. It is recommended to temporarily set `AGENTFLOW_BOT_BODY_RETENTION_DAYS=1` and `AGENTFLOW_BOT_RECORD_RETENTION_DAYS=2` on the staging database, watch one pass, and then restore the defaults.

## 5. Feishu and DingTalk web confirmation (added 2026-11-20)

At the acceptance owner's request, "Execution permission" for Feishu and DingTalk gains "Web confirmation", used to create requirements and dispatch or start LOOPs in direct messages. "Auto-run" remains open only to WeCom.

Automated: when saving a configuration, Feishu and DingTalk accept "Read-only" and "Web confirmation" and reject "Auto-run"; web confirmation is run once for each of Feishu and DingTalk: nothing is executed before confirmation, the reply is plain text with the link on its own line, it is created only once after the person confirms, and a repeated confirmation does not execute again; the configuration page shows only two options.

| ID | Scenario | Steps and pass criteria | Status |
| --- | --- | --- | --- |
| W-01 | Feishu creates a requirement | Set Execution permission to "Web confirmation" and ask in a direct message to create a requirement: receive an operation summary and a link on its own line; after the person opens it, signs in, and confirms, the requirement is created once; confirming again only shows the result | Not run |
| W-02 | DingTalk creates a requirement | Same as W-01 | Not run |
| W-03 | Start a LOOP | In Feishu or DingTalk, ask to dispatch a requirement to a LOOP or start a run: after confirmation the run appears on the platform, exactly once | Not run |
| W-04 | Voiding | A different platform account opening the link cannot see the content; after the sender sends `/unbind`, the original link shows as voided | Not run |
| W-05 | Choose a LOOP | In a direct message say "create a requirement: xxx" (no LOOP specified): the summary says "project default · name"; the first item of the dropdown on the confirmation page is "Project default LOOP (name)" and is selected by default, and general templates are also listed; switch to another LOOP on the confirmation page and tick start immediately; after confirmation the requirement is bound to the chosen LOOP and the run appears on the platform | Not run |
| W-06 | Name a LOOP | In a direct message say "create a requirement: xxx, using <some LOOP>": the LOOP in the summary is the one named | Not run |
| W-07 | Feishu confirmation card | Ask for a requirement in a Feishu direct message: receive a confirmation card (not just a link); after clicking "Confirm & start LOOP" receive an "Operation executed… started" message, with one requirement and one run on the platform; clicking again only says it has been executed | Not run |
| W-08 | Card cancel and others clicking | Another bound member clicks the same card: only "Only the initiator can confirm" pops up; after the initiator clicks "Cancel", the card becomes "Canceled, nothing executed" and the buttons disappear | Not run |
| W-09 | Choose a LOOP on the card | Ask Feishu for a requirement: the card has a LOOP dropdown, defaulting to "Project default LOOP (name)"; after choosing another LOOP and clicking "Confirm & start LOOP", the requirement is bound to the chosen LOOP and started | Not run |
| W-10 | Confirm in a group, reply in the group | @-mention the bot in a group to create a requirement, and the initiator clicks confirm: the card buttons immediately turn into a status line, and the execution result appears in the group as a reply to the card; a request started in a direct chat is still answered in the direct chat | Not run |
| W-11 | Choose a repository | The project has two or more repositories and a default repository: ask Feishu for a requirement, and the summary and card say "Repository: project default · name"; after choosing another repository in the card's "Repository" dropdown and confirming, the requirement is bound to the chosen repository; the confirmation page can change it too; when you say "create it in <some repository>", the summary shows that repository | Not run |
| G-11 | @-mention the bot in a group | Add the bot to a group in Feishu and DingTalk each: messages without an @ get no reply; asking with an @ gets a reply, with answers scoped to the speaker's permissions; an unbound member who @-mentions gets a binding link | Not run |
| M-01 | Choose the answer model on creation | Create a Feishu bot, open "Answer model" in step 1, choose a model, and save: the list shows that model; conversation replies use it; it can be changed back to "Default" | Not run |

## 5A. Feishu and DingTalk notification cards (added 2026-11-20)

At the acceptance owner's request, notifications for awaiting-human-confirmation and execution failures are sent in Feishu and DingTalk as cards with buttons, and a click approves directly (handbook section 8.5).

Automated: Feishu cards are interactive messages, the button value carries the action and delivery number, and user text is not rendered as Markdown; DingTalk sends text when no template is filled in and calls `createAndDeliver` when it is (STREAM callback, IM_ROBOT scene, button switch variables); click callbacks of both channels map to card actions, and unknown actions are dropped; a click executes the action through the common inbound path and replies in a direct message, a click by a non-recipient goes into that person's own conversation (and is then handled as expired); a Feishu click works end to end through a waiting node, and a second click says it was already handled; a bot with only notifications does not send cards.

| ID | Scenario | Steps and pass criteria | Status |
| --- | --- | --- | --- |
| C-01 | Feishu card approval | Add the `card.action.trigger` persistent-connection callback in the developer console; run a LOOP with a human-confirmation node: the recipient receives a card, and after clicking "Approve" sees a toast and receives an "Operation completed" message, and the node passes on the platform | Not run |
| C-02 | DingTalk card approval | Create a template per the handbook and fill in the template ID, then same as C-01 | Not run |
| C-03 | Repeated click | Click the same card again: it says expired or already handled, and the node no longer changes | Not run |
| C-04 | Failed node | A script node fails: the card shows "Retry" and "Pass manually", and clicking them gives the right result | Not run |
| C-05 | No template | Clear the template ID in DingTalk: notifications go back to text | Not run |

## 5B. Run progress back to the originating conversation and chat clarification (added 2026-11-20)

At the acceptance owner's request: for a run started from chat, failures, waits, and completion are sent back to the originating conversation (handbook section 8.6); requirements are clarified in Feishu and DingTalk direct and group chats, where every group member can answer, answers are distinguished from chit-chat, the bot asks the speaker when the model is unsure, and saving is limited to the requirement owner, the initiator, and project maintainers (handbook section 8.7).

Automated: after confirming and starting a requirement from a group, the group and the initiator are recorded; node failures, waits, and completion of the run are sent to the group or the initiator according to the origin, a run goes back to only one conversation, events in the few seconds before start are filled in from the requirement's origin, and a run with no origin sends nothing; a group card can be clicked by any bound member, while unbound, read-only, and non-project members are rejected, and the click is queued into the group conversation with the operator named on the card; Feishu sends group messages by `chat_id`, and DingTalk calls the group message API and the `IM_GROUP` card. Clarification: start, questions sent to the conversation, numbered answers, the model judging chit-chat, asking the speaker when unsure (another person's click is rejected), all answered then automatic next round, the answerer written into the next round's input, the conclusion not written into the requirement automatically, an ordinary member unable to save, the owner saving once, every direct-chat message counting as an answer, automatic next round after 3 minutes, pause and resume at 30 minutes, and a command after ending saying there is no clarification in progress; the origin and session statements on MySQL 8.4.

| ID | Scenario | Steps and pass criteria | Status |
| --- | --- | --- | --- |
| O-01 | A run started in a group fails | In a Feishu group @-mention the bot to create a requirement and "Confirm & start LOOP", then make a node fail: the group receives a failure card (reason, Retry, View details), and no notification bot is configured on the LOOP | Not run |
| O-02 | Group member clicks the card | Another project member with a bound account clicks "Retry": the card shows "Someone submitted 'Retry'" and the buttons disappear; the result is replied in the group naming the operator; an unbound member who clicks only gets a notice | Not run |
| O-03 | Waiting and completion | A LOOP with a human-confirmation node: the group receives a pending card, clicking "Approve" continues the run; when the run completes the group receives "LOOP completed" | Not run |
| O-04 | Started in a direct chat | Confirm a start in a direct chat: the messages above go to the initiator and to no group | Not run |
| O-05 | DingTalk group | In a DingTalk group, same as O-01 to O-03 (cards when a card template is filled in, text otherwise) | Not run |
| L-01 | Start clarification in a group | In a Feishu group @-mention the bot and send "clarify <requirement number>": it replies "Clarification started", and a few minutes later the group receives question cards for Q1, Q2… | Not run |
| L-02 | Numbered answers and chit-chat | Two members each @-mention the bot to answer "Q1: …" and "Q2: …": each gets "Recorded"; an unrelated question to the bot gets a normal answer and is not counted in the clarification | Not run |
| L-03 | Confirm when unsure | @-mention the bot with a vague sentence: the bot asks "Is this an answer to Qn?"; someone else clicking the button is rejected, and the person clicks "Yes" and it is recorded | Not run |
| L-04 | Next round | When all are answered the next round starts automatically; or click "Submit answers and start next round"; or pause for 3 minutes and it starts automatically | Not run |
| L-05 | Save permission | After the clarification conclusion appears, an ordinary member clicking "Save clarification" only gets a notice; after the requirement owner, initiator, or maintainer clicks, the conclusion is appended to the requirement description, the status is clarified, and a TAPD/Gongfeng requirement is written back to the source ticket; clicking again says already saved | Not run |
| L-06 | Save and start | Click "Save and start LOOP": the requirement starts, and the run's progress goes back to this group as in O-01 | Not run |
| L-07 | Direct-chat clarification | Clarify in a direct chat: every message counts as an answer, and no confirmation question appears | Not run |
| L-08 | DingTalk | Clarify in a DingTalk group: questions are text, and it completes with text commands such as "next round", "save clarification", and "yes/no" | Not run |
| L-09 | Pause and end | After 30 minutes with no answer a pause notice arrives, and sending "continue clarification" reposts the questions; after sending "end clarification", sending "next round" says there is no clarification in progress | Not run |

## 5D. Nodes ask the conversation questions (added 2026-11-20)

At the acceptance owner's request: when any node of a LOOP needs more information, the question goes to the Feishu or DingTalk conversation matching the run, and an answer in the conversation is submitted to the same node of the same run, which then continues. IM and the platform page handle the same pending node; once it has been answered, the node has ended, or the run was canceled, no further submission is possible, and the speaker's project permission is checked on answering (handbook section 8.8). The pre-start clarification project/LOOP switch is out of scope this time and has been withdrawn.

Automated: for a run started in a group, after a node submits the `human` decision, the group receives "Node needs more information", the question, and how to answer (once each for Feishu and DingTalk; DingTalk does not mention quoting), and the card's "Pending" is the question; after a member @-mentions the bot with "answer: …", the original node of the original run returns to pending execution with the answer, the answer is written into the node feedback and the human-supplied context, the run count is unchanged, and the card becomes invalid; a second answer to the same question (quoted or "answer:") is rejected, and an answer in the group after the platform answered first is rejected; after the run is canceled it is rejected; an unbound member receives a binding link and a read-only member is rejected, with the node unchanged; in Feishu, quoting the question message without a prefix also counts as an answer, and with several questions it lists the numbers and you choose with "answer 1:"; a question from a run started in a direct chat goes to the initiator and can be answered only in their direct chat; an ordinary message does not count as an answer. The Feishu question card has only the answer input box and "Submit answer" (form submit), an empty answer is rejected on the card, and after submission the card is locked and shows the answer; the answer is submitted to the original node through the card, and a second submission is rejected; WeCom questions become text messages (neither the LOOP notification nor the send-back-to-originating-conversation path sends a card), and quoting this message in a reply answers it.

| ID | Scenario | Steps and pass criteria | Status |
| --- | --- | --- | --- |
| Q-01 | Answer a node question in a group | Start a LOOP in a Feishu group and make a node ask for more information: the group receives the question; a member @-mentions the bot with "answer: …": it replies "Answer submitted to 'node'" naming the answerer, the node of the original run re-executes using the answer, and the run list has only this one run | Not run |
| Q-02 | Answer by quoting | In a Feishu group, quote the question message and write the answer directly: same as Q-01 | Not run |
| Q-03 | Submit only once | Answer again after Q-01, or first use "Add information and re-run the current node" on the platform and then answer in the group: it says it was already answered and the node is unaffected | Not run |
| Q-04 | Run canceled | After the node asks, cancel the run and then answer in the group: it says the run was canceled | Not run |
| Q-05 | Permissions | An unbound member answering receives a binding link; a read-only member answering is told they have no execution permission; the node is still waiting | Not run |
| Q-06 | DingTalk | In a DingTalk group @-mention the bot with "answer: …": same as Q-01; the question message only mentions the "answer:" method | Not run |
| Q-07 | Feishu card input box | The question card has only the answer input box, "Submit answer", and "View details", with no "Approve and continue" or "Re-run"; submitting empty shows "Please fill in an answer first"; after filling it in and submitting: the card shows "Someone submitted an answer: …", the input box disappears, and the result is the same as Q-01 | Not run |
| Q-08 | WeCom | In a WeCom group, same as Q-01: the question goes out as a text message, and quoting this message with the answer submits it | Not run |

## 5C. WeCom aligned with Feishu (added 2026-11-20)

At the acceptance owner's request, WeCom gains write-operation confirmation cards, run progress sent back to the originating conversation, and chat clarification, all as cards (handbook sections 8.3, 8.6, and 8.7).

Automated: confirmation card rendering (a multi-choice card has three dropdowns, each with at most 10 items that keep the default and the current selection, with a notice when the list is incomplete; a button card carries the platform jump; after handling it locks into a card of the same kind); a submit event parses the repository, LOOP, and operation, and unknown actions are dropped; another person's submission has no effect, a repository from another project is rejected, and the initiator's submission saves the selection and is queued into the conversation that made the request; end to end through a simulated persistent connection: a card is sent after the reply, the card is updated within the callback after submission, and the execution result is posted to the group; the task ID of a clarification card carries the conversation and button references, and an ordinary member cannot end the clarification; WeCom run origins are delivered by conversation ID and sent through the persistent connection queue (recorded as conversation unavailable when chat is not enabled); quoted WeCom text is recognized as an answer to a question.

| ID | Scenario | Steps and pass criteria | Status |
| --- | --- | --- | --- |
| E-01 | Confirmation card | Set the WeCom bot to "Web confirmation" and @-mention the bot in a group to create a requirement: a card appears after the text summary, with three dropdowns "Repository", "LOOP", and "After submit"; after changing the repository and LOOP, choosing "Confirm & start LOOP", and submitting, the card turns grey and locks, the group receives the execution result, and the requirement is bound to the chosen repository and LOOP and started | Not run |
| E-02 | Someone else submits | Another member submits the same card: the group is told "Only the initiator can confirm this operation", and nothing is executed | Not run |
| E-03 | Progress back to the group | A node of the run started in E-01 fails or waits for handling: the group receives a card, and after another bound member clicks "Retry" or "Approve" the card updates to the result; when the run completes the group receives "LOOP completed" | Not run |
| E-04 | Clarification | In the group @-mention the bot with "clarify <requirement number>": receive the question text and a card with buttons; answer, confirm, and save as in L-02 to L-05 | Not run |

## 6. Open items

1. **DingTalk proactive direct message permission**: the exact permission name and whether `robotCode` can use the Client ID were not reported from the live environment (section 3 of the Stage G record).
2. **Waived items**: the waived items of R1 and R2 and the overall confirmation of Stage G have no item-by-item live evidence, and keep "Not run" or "Confirmed passed (not reported item by item)" as in the tables above.
3. **Multi-replica deployment**: native log cleanup requires `AGENTFLOW_ASSISTANT_SESSION_DIR` to be shared, otherwise other replicas record `missing` (handbook section 9.2).
4. **CLIs with unregistered log locations**: the bot logs of engines such as OpenCode and Kimi Code are recorded as `unsupported` and need manual cleanup.
5. **CI items**: the Go coverage gate, real-browser cases, secret scanning, and e2e are run by the PR's CI, and the CI results are authoritative.
6. **Personal login name in a commit message**: the message of commit `57adbf2` contains an employee login name, and the file was corrected in `c9ea35e`; rewriting the commit message would need a force push and was not done.
