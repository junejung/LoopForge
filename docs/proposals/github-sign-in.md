# Unified GitHub sign-in and repository authorization

Status: design proposal. The sign-in and account creation logic has not been changed yet.

## User flow

The sign-in page offers "Continue with GitHub" as the recommended entry point, and keeps username and password as an alternative. On a user's first GitHub sign-in, a platform account is created automatically, provided the deployment allows registration. A user who already has a linked account goes straight to the workbench. Users never have to fill in a username, password, and password confirmation separately.

After signing in, users can try everything that does not need a code repository right away. When a user adds a repository, we then connect GitHub on demand and let them pick the repository. Never require private-repository read and write access just to enter the platform.

Users with an existing password account first sign in the usual way, then explicitly choose "Link GitHub sign-in". After linking, their projects, run history, permissions, and credentials are all kept.

## Boundary between sign-in and code access

| Purpose | Result | Credential handling |
| --- | --- | --- |
| Sign in to the platform | Resolve the GitHub user identity, create or look up the platform account, and issue the platform's own session cookie | A token used only for sign-in is never written to GitToken and never overwrites existing repository credentials |
| Link a sign-in method | Associate the currently signed-in, freshly re-verified user with a GitHub identity | Requires explicit confirmation; accounts are never merged automatically by matching username or email |
| Connect a repository | After the user explicitly consents, obtain code access and list the repositories they can reach | The repository token stays in the user's credential scope, and available capabilities follow the permissions GitHub actually returns |

Both purposes can use the same GitHub OAuth App and share the authorization client, device code, and error-handling infrastructure. Account linking, platform sessions, authorization purpose, and token storage must still be handled separately. Revoking repository authorization must not be treated as deleting the platform account, and unlinking the platform sign-in must not implicitly delete repository credentials.

## Web OAuth redirect versus PIN

- Platforms with a fixed domain should prefer web OAuth: click the button, approve on GitHub, and return to the platform, with no separate registration form. The server is configured with the Client ID, Client Secret, and trusted callback URL, and validates state, PKCE, the browser-initiated state, and the authorization purpose.
- Self-hosted instances can offer PIN sign-in. It needs no web callback configured for arbitrary user domains and no distributed Client Secret, and it reuses the existing device-code authorization.
- A PIN flow requires the user to see, copy, and enter a device code, so it is not a one-click web sign-in that skips code entry. The label should say "Sign in with a device code" so it does not promise more than the flow delivers.
- A single fixed web callback cannot cover every self-hosted domain. If we later offer a unified sign-in relay service, it needs its own design for instance registration, trusted redirects, and session handoff; the current local authorization design does not implicitly introduce it.
- Repository connection already ships with the public Client ID of the LoopForge app registered by the maintainers, so users do not have to create their own app. That does not mean the GitHub registration and sign-in proposed here are implemented. Never borrow another tool's Client ID, and never require users to enter a PAT before signing in.

## Code changes needed

1. `internal/httpapi/github_auth.go` currently requires a signed-in user and saves the authorization result directly to that user's GitToken. That flow is repository connection and cannot be used as a registration entry point as is.
2. Pending authorization records are currently keyed by platform user ID. Anonymous sign-in must be bound to a separate, short-lived, unpredictable browser-initiated state. All anonymous users must not share user ID 0, and a platform session must never be established from a GitHub username or flow ID submitted by the browser alone.
3. `internal/httpapi/auth_tokens.go` needs to explicitly allow the GitHub sign-in capability query, sign-in start, and callback and polling endpoints. These endpoints verify the origin, session state, and authorization purpose themselves. Repository connection still requires a signed-in user, so the auth-related APIs must not be opened up wholesale.
4. Add a persistent external-identity mapping to UsersRepo that identifies the identity by provider and the numeric user ID GitHub returns, with a unique constraint. The GitHub login, display name, and email must never be used to link an existing account automatically. Renaming the GitHub account must not create a duplicate platform account.
5. `authSetup` and `authRegister` currently look only at `LocalAccountCount()`. Adding GitHub registration directly would make a deployment that already has a GitHub account still look like a first-time deployment, so a later password registration could wrongly become admin. Unify the initialization state and first-admin check, and guarantee that only one initial admin is created even when different sign-in methods and API instances race.
6. Automatic GitHub account creation must respect the existing registration switch. With registration closed, already linked accounts can still sign in, but unknown identities cannot join the instance automatically. A successful GitHub identity check does not grant access to the deployment.
7. Reuse the platform's existing user IDs, project ownership, permissions, and signed cookies. Later GitHub sign-ins must not recreate the account, reset its role, or overwrite other executor credentials. Username conflicts must be handled explicitly, and a same-named local account must never be taken over silently.
8. Handle sign-in authorization and repository token refresh separately. When a repository token is revoked or expires, show "Reconnect repository" rather than invalidating the platform account and local password with it. Before the last usable sign-in method is removed, require the user to set up a replacement.

New models follow the UsersRepo domain ownership. Use only the existing incremental table creation or explicit SQL, and add no startup-time data migration or seeding.

## UI

- Sign-in page: show the recommended button when a GitHub configuration is available. When it is not configured, keep the password entry and state clearly that the administrator has not enabled GitHub sign-in. Never show a primary button that returns a 503 after the click.
- When a web callback is configured, use web OAuth. When only a device code is configured, show the device-code flow with clear instructions.
- First sign-in: do not force a model key or repository setup. Offer a key-free example and optional next steps first.
- Personal settings: show "GitHub sign-in linked" and "GitHub repository connected" separately, and explain what switching or unlinking affects.
- Repository picker: offer an authorization entry point when not connected. When the required repository permissions are already granted, go straight to choosing a repository and avoid pointless re-authorization. Choosing a GitHub repository only determines the project binding; it does not narrow the OAuth repo authorization scope.

## Acceptance criteria

- A brand-new GitHub identity can register and sign in; signing in again with the same identity yields the same user; renaming the GitHub account does not change the platform user ID.
- A same-named local account is neither merged nor taken over; linking from a local account a GitHub identity that already belongs to another user is explicitly rejected.
- Sign-in authorization never writes a low-privilege token to GitToken or overwrites existing repository authorization.
- Multiple anonymous browsers, multiple tabs, callback replay, user denial, timeout, and a service restart all have a deterministic outcome.
- With registration closed, an unknown GitHub identity cannot self-register, while already linked users sign in normally.
- When password registration and GitHub registration happen concurrently, the first admin is determined correctly, and a GitHub-only deployment no longer shows the first-time password setup.
- Web OAuth and the device code use the same identity mapping, and repository authorization uses a clearly different authorization purpose.
- Once a real Client ID is configured, verify real web sign-in, real PIN sign-in, and real repository selection separately. When it is not configured, do not claim real acceptance is complete.

## Official references

- [GitHub OAuth web and device-code authorization](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)
- [One OAuth App can use tokens with different permissions for sign-in and private-repository access](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#creating-multiple-tokens-for-oauth-apps)
- [OAuth scopes](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)
