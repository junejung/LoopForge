# IM SDK probe module

This directory is a standalone Go module (`agentflow/scripts/im-sdk-probe`) that pins and verifies the third-party SDK versions evaluated for the enterprise IM proposal; see section 8 of `docs/proposals/enterprise-im.md`. It is not part of the main module's `go.mod`; the main module adds a dependency only when an adapter actually uses an SDK.

```bash
cd scripts/im-sdk-probe
go vet ./... && go test -count=1 -v ./...
go run golang.org/x/vuln/cmd/govulncheck@v1.9.0 ./...
```

When you upgrade any SDK, change the version here first and re-run; if the conclusion changes, update section 8 of the proposal as well.

## Feishu `github.com/larksuite/oapi-sdk-go/v3@v3.13.0`

`TestFeishuStartStopsOnContextCancel`: `ws.Client.Start(ctx)` blocks, and returns `context canceled` once the context is canceled. In the same file, `feishuSurface` confirms at compile time the interfaces phase E will use: the message-receive event header (`app_id`, `tenant_key`, `event_id`), the `uuid` of Message Reply/Create, and the `Query` of `tenant/v2`.

## DingTalk `github.com/open-dingtalk/dingtalk-stream-sdk-go@v0.9.1`

Conclusion: **do not use the `StreamClient` connection loop**; phase F implements a minimal connection layer in the main module. Only the endpoint lookup, the `payload` frame codec and the `chatbot.BotCallbackDataModel` event model are reused.

### Crash reproduction

`TestDingTalkPongTimeoutThenFrame` runs `TestDingTalkPongTimeoutChild` in a child process and asserts that the child exits with this panic.

1. A local HTTP server simulates `POST /v1.0/gateway/connections/open` and returns an endpoint that points to a local WebSocket.
2. Point `WithOpenApiHost` at the local server, use `WithKeepAlive(3s)` and `WithAutoReconnect(false)`, register the bot callback, then call `Start`.
3. The server swallows pings and never replies with a pong. After 3 seconds the SDK sends a ping, and 5 seconds later it decides the pong has timed out and `processLoop` returns.
4. At second 10 the server pushes a text message frame.
5. The process exits with `panic: send on closed channel` (exit status 2).

To view the call stack on its own:

```bash
DT_CHILD=1 go test -count=1 -run TestDingTalkPongTimeoutChild -v ./...
```

```text
panic: send on closed channel

goroutine 20 [running]:
github.com/open-dingtalk/dingtalk-stream-sdk-go/client.(*StreamClient).processLoop.func6()
	$GOMODCACHE/github.com/open-dingtalk/dingtalk-stream-sdk-go@v0.9.1/client/client.go:165 +0x9b
created by github.com/open-dingtalk/dingtalk-stream-sdk-go/client.(*StreamClient).processLoop in goroutine 19
	$GOMODCACHE/github.com/open-dingtalk/dingtalk-stream-sdk-go@v0.9.1/client/client.go:156 +0x2c5
```

### Source locations (`client/client.go`)

| Line | Content | Problem |
| --- | --- | --- |
| 147–149 | `defer close(closeChan)`, `close(pongChan)`, `close(readChan)` | `processLoop` closes three channels when it returns |
| 156–168 | Read goroutine `for { ReadMessage(); readChan <- message }` | No exit signal; keeps reading while the connection stays open |
| 182–197 | A goroutine started after each ping sends `closeChan <- struct{}{}` if no pong arrives within 5 seconds | The timeout only makes the main loop return and does not close `cli.conn` |
| 198–199 | `case <-closeChan: return` | The main loop returning triggers the closes on lines 147–149 |
| 165 | `readChan <- message` | The connection is still readable, so the next frame is written to the closed channel; the panic happens in an SDK goroutine, `processLoop`'s `recover` cannot catch it, and the process exits |

The same path has more: the pong handler on line 152 and the sends on lines 161 and 194 write to closed channels and panic in the same way.

### Other reasons not to adopt it

| Location | Problem |
| --- | --- |
| `Start` (from line 74) | Calls `dialer.Dial` internally, does not accept a context, and may hang while connecting when you stop it |
| `reconnect` (from line 275) | Retries forever with `context.Background()` and may reconnect even after `Close` |
| `chatbot/chatbot_replier.go` `ReplyMessage` | Default redirect policy, a fixed 5-second timeout, and the body of a 200 response is never closed |

### Requirements for the phase F implementation

Cover the official Stream protocol: endpoint authentication (exchange `connections/open` for an endpoint and a ticket), replying to the server's `SYSTEM/ping` plus the client WebSocket heartbeat, context cancellation, `SYSTEM/disconnect` and backoff reconnection after a drop, and an acknowledgement for each `CALLBACK` frame once it is stored. Tests cover frames that arrive late after a pong timeout, frames during shutdown, and connecting and reconnecting while canceling; each requires that the process does not exit and that the connection loop ends on time and can recover.

Implementation: `internal/botinteraction/channel_dingtalk.go`. The single-process tests `TestDingTalkStream*` (3 rounds in a row with `-race`) cover ping/pong, receipts 200/500, storage timeout, `disconnect`, late frames after a heartbeat timeout, frames during shutdown and cancellation; in the multi-process fault test `TestDingTalkFaultMySQL`, D3 reproduces "the gateway stops replying with pongs and then pushes a late frame" in a real child process, and the receiving process does not exit and reconnects automatically.

This probe will fail once upstream fixes the bug (the panic no longer reproduces); reassess then whether to switch to `StreamClient`.
