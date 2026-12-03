# R1 Acceptance Record: Feishu Direct-Message Round Trip

Corresponds to stages A-E of the proposal `docs/proposals/enterprise-im.md` and to the operations guide `docs/im-channels.md`. Status values: Passed, Failed, Not run, Blocked. All times are Beijing time.

## 1. Pinned acceptance commit

| Item | Value |
| --- | --- |
| Branch | `feature/enterprise-im` |
| Acceptance commit | `57c54503c0f25658a043128b00b8cdce1fd82db5` |
| Baseline | `origin/main@e89cda9` |
| Build | `bash scripts/build-chatbot.sh && go build -o bin/agentflow ./cmd/agentflow` (Go 1.26.11, Node 22) |

Only documentation commits were added after this commit, which you can verify with `git diff 57c5450 HEAD --stat -- . ':!docs'`; the output should be empty. If acceptance requires a code fix, a new acceptance commit is produced and a row is added to this table.

## 2. Automated results (2026-11-18)

| Scope | Environment | Result |
| --- | --- | --- |
| Full `go test ./...` | Local machine | 28 packages pass. `cmd/agentflow` (Unix socket path too long) and `internal/runtime` (no Docker) fail the same way on the unmodified baseline |
| `go vet`, `check-public.py`, Go dependency license list | Local machine | Passed |
| `internal/repo` MySQL integration cases | MySQL 8.4.13 | 361 pass. `TestMySQLReadsObserveExternalChangesWithoutReload` fails, and fails on the baseline too (analytics related, unrelated to IM) |
| MySQL cases that need a dedicated database (6 groups) | MySQL 8.4.13 | 41 pass |
| 036/037 migration cases | MySQL 8.4.13, MariaDB 10.11 | Passed. On the first run on 8.4, 037 was found to violate `ONLY_FULL_GROUP_BY`, and this was fixed in the acceptance commit |
| Feishu multi-process fault tests F1-F6 | MySQL 8.4.13 | Passed; see section 5 |
| Frontend `webtest` | Node 22.23.5, official build output | 208 pass, 87.58% coverage (threshold 85%). The acceptance commit did not change the frontend |
| Dependency vulnerability scan | govulncheck v1.9.0 | No vulnerabilities in new dependencies; one in `golang.org/x/crypto` already existed on the baseline and is not reachable |

## 3. Staging upgrade and rollback drill

Environment: MySQL 8.4.13 in a local sandbox (official Debian 12 package, default `sql_mode`). The old version is the binary built from `origin/main@e89cda9`, and the new version is the binary built from the acceptance commit. Time: 2026-11-18 15:28-15:33.

**Pre-upgrade data**: all of it written through the old version's API.

- 4 WeCom configurations:
  - Chat A and chat C;
  - Notification B1 and B2, sharing the same Bot ID;
  - One more duplicate enable was rejected by the old version (409).
- 4 bindings:
  - 1 normal;
  - 1 sharing a Bot ID;
  - 1 orphaned;
  - 1 incomplete.
- 4 interactions: 1 each of replied, reply failed, generated and pending send, and executing.
- Backup: `mysqldump --single-transaction`, 81 KB.

| Step (handbook section 2) | Actual result |
| --- | --- |
| 3. Start the new version with `AGENTFLOW_BOT_WORKERS_ENABLED=false` | The log says workers are disabled; both connections are `offline` and not held; saving a configuration returns `503 bot_maintenance`; reading configuration works |
| 4. 036, run twice | All 15 new columns are `present=1`. `wecom` has 4 configurations, 2 receive slots, and 0 not backfilled; 0 interactions are missing a project. The two runs produce identical output |
| 5. 037, run twice | The shared-Bot-ID and orphaned bindings are listed once each for manual handling; the 2 uniquely owned ones have `config_id` backfilled; `legacy_unmapped` lists 2. The two runs produce identical output |
| 6. `-credential-action` | First `status` shows `plaintext=4`, and `reencrypt` rewrites 4; running `reencrypt` again skips 4; the final `status` shows `plaintext=0 kid_pre1=4`. Every value in the database has the prefix `lf1:pre1:`, and no plaintext can be found |
| 7. Restart with workers enabled | Both receive connections are held with `epoch=1`; credentials decrypt; the executing interaction changes to "The previous run was interrupted…"; the generated pending-send reply is left as is; all 4 interactions now have a project snapshot |
| Post-upgrade endpoints | An old configuration reads back with `credentialFormat=encrypted`, and its write policy is treated as the old auto-run; an old `configVersion` returns `409 config_changed`; a new WeCom bot defaults to `readonly` with the secret encrypted; enabling the same app twice returns `409 receive_slot_taken`; DingTalk returns `409 channel_not_ready`; Feishu with a made-up App ID is validated against the **real Feishu open platform** and returns `400 credential_invalid` (error code 10003), with the configuration not saved; the unconfirmed list can be queried by project |
| Rollback A: run the old version directly on the migrated database | It starts, reads the configuration, and holds connections; but the secrets are ciphertext now and the old version cannot use them. **This kind of rollback is not supported** |
| Rollback B: restore the backup, then start the old version | The row counts of the 4 tables match the pre-upgrade state, secrets are plaintext, and the database has no new columns; the old version reads the 4 bots normally and holds connections |

The local machine has no real WeCom or Feishu callbacks, so the WeCom connection stayed in "Reconnecting". This is expected, and real WeCom send and receive is verified in R1-12.

## 4. Behavior change test: natural-language answers

Baseline comparison: on `origin/main`, when the model gave a plain natural-language answer to a query without calling the terminal tool, the model ran 3 times and finally returned "the assistant did not submit a reply".

All 9 cases in `internal/httpapi/bot_natural_reply_test.go` pass:

| Case | Model runs | Result |
| --- | --- | --- |
| Natural-language answer (existing WeCom, auto-run) | 1 | Adopted |
| Natural-language answer (read-only) | 1 | Adopted |
| First round is progress only ("Let me check first"), second round gives the answer | 2 | The second round's answer is adopted |
| First round is empty, second round gives the answer | 2 | The second round's answer is adopted |
| Protocol JSON with a draft | 3 | Not adopted; fails |
| Protocol JSON without a draft, second round gives the answer | 2 | JSON not adopted; the second round's answer is adopted |
| CLI exits with failure (output contains an answer) | 3 | Not adopted; fails |
| No output in all three tries | 3 | Fails |
| The answer contains personal credentials | 1 | Adopted, with credentials replaced by `[redacted]` |

This set of tests found and fixed one problem: after the draft in protocol JSON was filtered out during parsing, the remaining "A requirement will be created" was once sent out as the reply. Now only plain text is adopted.

## 5. Fault tests (simulated Feishu platform + real MySQL 8.4 + real receiving process)

`internal/botinteraction/feishu_fault_mysql_test.go`. The parent process simulates the Feishu open platform, including the persistent connection, protobuf frames, Message Reply, and one-hour `uuid` deduplication, and also simulates the model. The receiver is a child process running production code, killed with SIGKILL to simulate a crash. After the fix it ran twice in total (the second time on the acceptance commit), with the same results.

| ID | Scenario | Interaction state | Model runs | Reply requests | User received | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| F1 | While the model is running, the same message is delivered with 3 different event IDs | replied | 1 | 1 | 1 | All 3 deliveries acknowledged with 200 |
| F2 | Database writes locked for 4 seconds (`FLUSH TABLES WITH READ LOCK`), exceeding the 3-second acknowledgement window | replied | 1 | 1 | 1 | Acknowledged 500 at 2.501 seconds; the redelivery acknowledged 200. Before the fix this scenario got no acknowledgement and the test failed |
| F3 | The persistent connection drops while the model runs | replied | 1 | 1 | 1 | Reconnects automatically, and later new messages are handled normally |
| F4 | The receiving process crashes while the model runs | replied | 1 | 1 | 1 | Another process takes over after 46 seconds with `epoch=2`; it sends the "interrupted" notice and does not re-run the model |
| F5 | The receiving process crashes after the reply request was delivered but before the response came back | replied | 1 | 2 (same `uuid`) | 1 | The new process retries with the original key and the platform deduplicates |
| F6 | The reply response is lost (no response for 12 seconds) | replied | 1 | 2 (same `uuid`) | 1 | Retries with the original key after 5 seconds |

Final check: all 7 interactions are `replied`, with no leftover `sending` or `reply_unknown`.

## 6. R1 live-environment acceptance (item by item)

The live environment means a real Feishu tenant and pilot accounts. Live deployment: the user's staging instance, `feature/enterprise-im@e148fe1`, completed around 17:55 on 2026-11-18. The "Status" column below follows the live-environment pass criteria, and "Existing evidence" is results from the drill or simulated environments, which cannot substitute for live acceptance.

| ID | Status | Existing evidence | Still needed |
| --- | --- | --- | --- |
| R1-01 Credential validation | Passed | Error path: the real Feishu open platform returned 10003 → `credential_invalid`, not saved (section 3). Correct path: after the user deployed `e148fe1` on 2026-11-18 (Go code identical to `57c5450`), saving with a real app succeeded and the admin page health status showed "Message permission available" (user screenshot) | — |
| R1-02 Organization confirmation | Passed | On 2026-11-18 the admin page showed the organization confirmed and the connection healthy (user screenshot); the fixed notice before confirmation and no disconnect after confirmation were checked by the user, who confirmed "verified, no problem" | — |
| R1-03 Two-stage binding | Not run (acceptance waiver) | Single-person binding worked end to end: after the pilot member bound, they got a model reply (R1-05). The cross-person confirmation being rejected passes in tests, but the live environment did not report it | Member B sends A's confirmation code in their own direct message; the result should be a failure |
| R1-04 Read-only query | Not run (acceptance waiver) | The bound member got a normal natural-language reply (R1-05), so the model credentials work; results for the three kinds of queries (status, LOOP progress, to-dos) were not reported | Screenshots or interaction records of the replies to the three queries |
| R1-05 Write request | Passed | On 2026-11-18 the request "create a requirement titled R1 write test" was answered by the bot saying read-only mode cannot create one and to use the platform pages; the user confirmed the platform gained no such requirement. This also verified "adopt the natural-language answer directly" in the live environment (section 4) | — |
| R1-06 Duplicate delivery | Not run (acceptance waiver) | F1 and F2 pass | Real platform redelivery |
| R1-07 Restart recovery | Not run (acceptance waiver) | F4, F5, and staging step 7 pass | Staging instance |
| R1-08 Permission revocation and unbinding | Not run (acceptance waiver) | Tests: permission revocation and unbinding take effect on the next round | Pilot members |
| R1-09 Non-text and group chat | Not run (acceptance waiver) | Service-layer tests: images get a notice; group chat is counted and then ignored | Feishu app |
| R1-10 Cross-organization | Not run (acceptance waiver) | Service-layer tests: events from other organizations are dropped and recorded as `tenant_mismatch` | A second organization, or change the release scope of the test organization |
| R1-11 Unknown delivery | Not run (acceptance waiver) | F5 and F6 pass; the 55-minute window boundary has a unit test | Outbound network control on the staging instance |
| R1-12 WeCom regression | Not run (acceptance waiver) | Unit tests pass; in staging, the existing bot is readable, credentials decrypt, and connections are held | A real existing WeCom bot |
| R1-13 Upgrade migration | Passed (drill environment) | Section 3: 036/037 give identical results on both runs, `plaintext=0`, and rollback B passes | Run it once more on the team staging database per handbook section 2 |

### Acceptance conclusion

At 21:48 on 2026-11-18, the acceptance owner confirmed that **R1 acceptance passed**, for deployed version `feature/enterprise-im@e148fe1` (Go code identical to acceptance commit `57c5450`).

- Passed in the live environment: R1-01, R1-02, R1-05.
- Passed in the drill environment: R1-13.
- The remaining items were not run individually in the live environment and were waived by the acceptance owner; the evidence for those capabilities is the automated tests in the table above and the fault tests in section 5.
- If any of these items are tested later in the pilot, add the results to this table; the conclusion does not change.

## 7. Prerequisites for live acceptance

1. **Feishu app**: a self-built enterprise app with the bot capability, a persistent-connection subscription to `im.message.receive_v1`, the permissions from section 4.1 of `docs/im-channels.md` enabled, and published to the pilot members.
2. **Staging instance**:
   - Deploy acceptance commit `57c5450`;
   - It can reach `open.feishu.cn` (the persistent connection is outbound and needs no inbound port);
   - `AGENTFLOW_PUBLIC_URL` must be openable from the pilot members' browsers, as the binding page depends on it;
   - Set `AGENTFLOW_CREDENTIAL_KEYS`;
   - Use MySQL 8.4.
3. **Pilot accounts**: two ordinary project members, each with personal model credentials configured.
4. **WeCom regression**: one WeCom bot already in use.
