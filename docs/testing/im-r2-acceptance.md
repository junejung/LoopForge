# R2 Acceptance Record: DingTalk Direct-Message Round Trip

Corresponds to Stage F of the proposal `docs/proposals/enterprise-im.md` and section 4A of the operations guide `docs/im-channels.md`. Status values: Passed, Failed, Not run, Blocked. All times are Beijing time.

## 1. Pinned acceptance commit

| Item | Value |
| --- | --- |
| Branch | `feature/enterprise-im` |
| Acceptance commit | `f9c94e07b87c4de8aaaa19e421cd8fd30f62b86e` |
| Build | `bash scripts/build-chatbot.sh && go build -o bin/agentflow ./cmd/agentflow` (Go 1.26.11, Node 22); Compose deployments as usual |
| Upgrade | Upgrading from the R1 version needs no new database migration: the new `tenantExpected` is stored in the configuration payload and the conversation reply address uses the existing `reply_route` column, so you can simply replace the version |

Only documentation commits were added after this commit. If acceptance requires a code fix, a new acceptance commit is produced and a row is added to this table.

| Fix acceptance commit | Reason |
| --- | --- |
| `64e1619` | In real DingTalk the binding link could not be opened: Feishu and DingTalk messages are plain text, and the closing parenthesis of a Markdown link was taken as part of the URL. The link now goes on its own line, and the binding page extracts the token tolerantly |

## 2. Automated results (2026-11-18)

| Scope | Environment | Result |
| --- | --- | --- |
| DingTalk adapter unit tests: event mapping, credential validation, ping/acknowledgement/store timeout, `disconnect`, heartbeat timeout and late frames, frames during shutdown, cancellation, reply classification, redirect refusal | Local machine, `-race` for 3 consecutive rounds | Passed |
| Service-layer round trip: automatic organization confirmation, cross-organization drop, route encryption and clearing after reply, no automatic resend on unknown result, conversation reply expiry | Local machine | Passed |
| Repo: expected-organization locking, conflict retention, correcting the CorpId, not changeable after locking, route ciphertext bound to the interaction | Local machine | Passed |
| HTTP: missing CorpId, failed credential validation not saved, auto-run forbidden, changing the CorpId after locking rejected | Local machine | Passed |
| Full `go test ./...` | Local machine | Only the environmental failures that are the same as the baseline remain (the Unix socket path in `cmd/agentflow`, Docker in `internal/runtime`) |
| `internal/repo` MySQL integration cases | MySQL 8.4.13 | 362 pass; `TestMySQLReadsObserveExternalChangesWithoutReload` fails on the baseline too |
| Feishu fault tests F1-F6 | MySQL 8.4.13 | Passed; the route-clearing change did not affect Feishu |
| DingTalk fault tests D1-D5 | MySQL 8.4.13 | Passed twice in a row; see section 3 |
| Frontend `webtest` | Node 22.23.5 | 209 pass, 87.61% coverage (threshold 85%) |
| `go vet`, `check-public.py`, dependency license list (92 modules), govulncheck | Local machine | Passed; the newly added DingTalk SDK has no vulnerabilities |

## 3. Fault tests (simulated DingTalk gateway + real MySQL 8.4 + real receiving process)

`internal/botinteraction/dingtalk_fault_mysql_test.go`. The parent process simulates DingTalk's access point, Stream frames, and the conversation webhook, and also simulates the model. The receiver is a child process running production code, killed with SIGKILL to simulate a crash.

| ID | Scenario | Result | Model runs | Webhook calls |
| --- | --- | --- | --- | --- |
| D1 | While the model runs, the same message is delivered with 3 frame IDs; this is also the first message | replied; all 3 acknowledged with 200; the organization is confirmed automatically and `config_version` increases by one | 1 | 1 |
| D2 | Database writes locked for 4 seconds | Acknowledged 500 at 2.507 seconds; handled normally after the redelivery | 1 | 1 |
| D3 | While the model runs, the gateway stops answering with pong, and 3 seconds later a frame arrives late on the old connection (the scenario that would crash the SDK) | The receiving process did not exit and reconnected automatically; the reply went out normally, and new messages after the reconnect were also handled normally | 1 | 1 |
| D4 | The receiving process crashes after the reply request was sent but before the response came back | After the new process takes over, it is recorded as `reply_unknown` and not resent automatically; after a manual resend it is generation 2 and goes out | 1 | 2 (the second is the manual resend) |
| D5 | Before the reply is generated, the conversation webhook has less than 10 seconds of validity left | `reply_failed / route_expired`, the reply content is kept, the route is cleared, and the webhook is not called | 1 | 0 |

## 4. R2 live-environment acceptance (item by item)

The live environment means a real DingTalk organization and pilot accounts. On 2026-11-19, the acceptance owner deployed `64e1619` on the staging instance and completed the passing items below; the other items were not run individually in the live environment. "Existing evidence" is results from automated or simulated environments and cannot substitute for live acceptance.

| ID | Scenario | Steps and pass criteria | Status | Existing evidence |
| --- | --- | --- | --- | --- |
| R2-01 | Credential validation | Save with a wrong Client Secret and see `credential_invalid` without saving; save with the correct one and it succeeds, with the status "Organization pending confirmation" | Passed (correct path) | HTTP tests |
| R2-02 | Automatic organization confirmation | Enter the correct CorpId and have a pilot member send the first direct message: the organization is confirmed automatically, **this message gets a normal reply**, and the connection is not interrupted | Passed | D1, service-layer tests |
| R2-03 | Organization conflict | Enter a wrong CorpId on purpose and send a message: the status is "Organization conflict" and only the "completing organization confirmation" notice is received; after correcting the CorpId and sending again, it returns to normal | Not run | Repo tests |
| R2-04 | Two-stage binding | Same as R1-03: member B sending A's confirmation code fails, and A sending it succeeds | Passed (single-person path, after `64e1619`) | Binding tests (shared with Feishu) |
| R2-05 | Read-only query | Query project status, LOOP progress, and own to-dos; all get a reply in the original conversation | Not run | Read-only policy tests |
| R2-06 | Write request | Ask to create a requirement: told to use the platform pages, and the platform gains no data | Not run | Read-only policy tests; R1-05 passed in the Feishu live environment |
| R2-07 | Duplicate delivery | Send a message during the 4 seconds of `FLUSH TABLES WITH READ LOCK` on the test database: only one reply and only one interaction | Not run | D1, D2 |
| R2-08 | Restart recovery | Restart the container while the model is handling: receive one "The previous run was interrupted" reply; Stream reconnects automatically | Not run | D3, D4 |
| R2-09 | Conversation reply expiry | Record the real length of `sessionWebhookExpiredTime`; after it expires, the result on the records page shows "Conversation reply authorization expired" and cannot be resent | Not run | D5 |
| R2-10 | Non-text and group chat | Send an image and get a "Text only" notice; @-mentioning the bot in a group gets no reply and the group message counter on the connection increases | Not run | Service-layer tests |
| R2-11 | Permission revocation and unbinding | Same as R1-08 | Not run | Permission revocation tests |
| R2-12 | Regression | Feishu and WeCom bots send and receive normally on the same version | Not run | F1-F6, full regression |

### Acceptance conclusion

At 20:06 on 2026-11-19, the acceptance owner confirmed that R2 has no problems and proceeded to Stage G, for deployed version `feature/enterprise-im@64e1619`.

- Passed in the live environment: R2-01 (correct path), R2-02, R2-04 (single-person binding).
- The remaining items were not run individually in the live environment and were waived by the acceptance owner; the evidence is in the table above and the fault tests in section 3. Results of later pilot testing are added to this table and do not change the conclusion.
- Facts from the live environment: the first direct message confirmed the organization automatically, which shows that `chatbotCorpId` agrees with the console CorpId; the reply was delivered normally, which shows that the sessionWebhook is within the allow list (`oapi.dingtalk.com/robot/sendBySession`); whether `robotCode` equals the Client ID was not recorded, and Stage G's proactive direct messages send with the Client ID, so a failed test send shows DingTalk's error code.

**Facts to record in the live environment**:
- Whether the format of `chatbotCorpId` exactly matches the CorpId shown in the console determines whether R2-02 can confirm automatically;
- Whether the raw event has a `robotCode`, and whether it equals the Client ID;
- The domain and path of the sessionWebhook. If it is not `oapi.dingtalk.com/robot/sendBySession`, the message is recorded as `untrusted_webhook` and dropped; report it so the allow list can be adjusted.

## 5. Prerequisites for live acceptance

1. **DingTalk internal enterprise app**: enable the bot capability, choose Stream as the message receiving mode, and publish it to the pilot members. Provide the Client ID, Client Secret, and the organization CorpId; for the setup, see section 4A.1 of the handbook.
2. **Deployment**: deploy acceptance commit `f9c94e0` or a later documentation commit; the machine must be able to reach `api.dingtalk.com` and `oapi.dingtalk.com`. Stream is an outbound connection and needs no inbound port.
3. **Pilot accounts**: two ordinary project members, each with personal model credentials configured.
