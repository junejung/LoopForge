# Runner Local Login and Automatic Renewal

Conversation workspaces and the native and Docker sandboxes of a LOOP share the same login preparation logic.
API key mode keeps using personal settings and does not go through the local OAuth refresh manager.

## Codex / Claude Code

The Runner holds the host's original credentials. A task gets only the current access token and a refresh capability scoped to that task,
and never the upstream refresh token. If a task swaps accounts inside its own HOME, forges identity fields, or replaces the refresh token,
cleanup never writes those files back to the host.

- **Codex**: the refresh token in the private `auth.json` is a random per-task handle,
  and `CODEX_REFRESH_TOKEN_URL_OVERRIDE` points to a temporary endpoint on the Runner. The official CLI decides for itself when a refresh is needed,
  and the Runner uses the host's original credentials to ask the OAuth service for it, saves the result, and then returns the access token and the next temporary handle.
  A retry with the same old handle reuses the original response and does not refresh upstream again.
- **Claude Code**: calls back to the Runner over the `oauth_token_refresh` control channel of stream-json,
  and stdin returns the access token. The task's credential file contains no refresh token; a host credential close to expiry is renewed before launch.
  A single LOOP closes its input after receiving the final result; a conversation keeps its input channel open so messages can still be sent.

An ordinary Docker LOOP uses the network specified by `AGENTFLOW_DOCKER_NETWORK`. A conversation workspace and a Docker LOOP containing
Codex account-login nodes use the relay network configuration to connect to callbacks on the runner. A LOOP's prep scripts, terminal, and execution nodes share the same container.

The Claude Code callback was verified to work with the official client at version **2.1.326**, but it is an internal protocol limited to certain entry points
and is not a public, stable SDK type contract. It is currently bound to the `local-agent` entry point, and the bundled install version is 2.1.326.
Older known versions or a failed initialization prompt you to update and never fall back to sending the real refresh token into the sandbox.
It was not accepted with a real Claude subscription; the tests use the official binary, fictitious credentials, and a local simulated auth/model service.

## Concurrency, persistence, and account switching

The same credential source uses an in-process lock and a cross-process file lock. When two LOOPs refresh at the same time, the first one completes the upstream exchange
and the later requests reuse the credentials the host has already updated. Host processes that have joined the same manager also respect this lock.

Before a refresh, the exchange state is recorded; after the response arrives, the complete new credentials are first saved to a private journal, then the host file is replaced atomically and synced to disk.
In the end only a token-free hash receipt is kept, so that another Runner process can recognize the update; the journal is deleted after normal completion.
When the process restarts, the new credentials that were already received are recovered first, so a refresh token that has already been rotated is not reused.
Canceling a task does not cancel an exchange that has already started; it waits at most a separate 30-second limit to save the result.

If the request went out but the response was lost or cannot be parsed, the old access token and the host file are kept;
the same refresh token is never redeemed twice automatically. Renewal can continue only after the host login source is signed in again or another official process updates it.
The client cannot recover a new token it never received. An explicit HTTP 4xx rejection (except 408) may be retried later.

A host sign-out is not revived by the journal; when the host switches accounts, existing tasks do not move over to the new account.
When the credential source is a symlink, the original path is also verified; once the link is deleted or repointed, the old target stops being used, and nothing is written back to the old target during a refresh.
Codex uses the user identity together with the workspace as its anchor; Claude uses the account/organization profile from the trusted host `.claude.json`.
When account profile data is missing, only updates that the manager itself has a receipt for are accepted, and any other change requires restarting the task.

The default private state directory is `LoopForge/runner-auth` under the system user cache directory; you can use
`AGENTFLOW_RUNNER_AUTH_DIR` to specify a persistent directory, which must be outside the task workspace. Directory permissions are `0700` and file permissions `0600`.
A native managed task shadows the original credentials and the refresh directory; Docker gets only a private copy inside the workspace.
When a task ends, the refresh endpoint is closed and the temporary credentials are removed; refresh control messages are not written to the task log.

**An official CLI on the host that was started on its own and has not joined the manager is not bound by this lock.**
The Runner tries to recognize and keep host updates, but re-checking file content is not equivalent to a transaction in which all applications take part.

## Antigravity

The official CLI keeps refreshing on its own in the sandbox's private files. Current Google sign-in was tested to allow concurrent reuse of the same refresh token,
and a normal refresh changes the access token while the refresh token stays the same.

Cleanup requires the refresh token to match the host original, and verifies through Google OIDC userinfo that the new access token
belongs to the original account. When the access token has not changed, the write-back is skipped. Before writing back, it checks that expiry is a timestamp that has not yet passed,
and that an explicitly supplied token type is Bearer. The host's original account profile and refresh token are kept.
When the host has changed, verification fails, or only the refresh token was replaced, the host record is kept.
This does not implement hot updates of an access-only token for long-running tasks, and does not treat a possible future rotation of the Google refresh token as verified behavior.

## Verification

Ordinary tests do not read real local logins. You can enable the following tests explicitly:

```sh
# Official Codex / Claude Code: only a local fictitious auth service; macOS sandbox-exec blocks the external network and access to real credentials
LOOPFORGE_PROBE_CODEX_BIN=/absolute/path/to/codex \
LOOPFORGE_PROBE_CLAUDE_BIN=/absolute/path/to/claude \
go test ./internal/runtime -run 'TestManagedLoginOfficial' -race -count=1

# Real native + Docker, for conversations and LOOPs; uses a Python CLI fixture and fictitious tokens
# python:3.13-alpine must be provided in advance, and on macOS the workspace goes in a user cache directory that Docker already shares
LOOPFORGE_PROBE_AUTH_SANDBOXES=1 \
go test ./internal/runtime -run TestManagedLoginRuntimePaths -race -count=1
```

The real Google refresh experiment for Antigravity is a separate opt-in; for the commands and boundaries, see the
[verification record](proposals/runner-login-writeback-verification.md). It does not share a process with the fictitious auth proxy.
