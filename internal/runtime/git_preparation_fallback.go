package runtime

import (
	"context"
	"fmt"
	"net/url"
	"path/filepath"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/gitwork"
)

// GitPreparationFallbackPrompt hands a failed platform checkout to the first
// Agent, without assuming a hosting API or an authentication convention.
func GitPreparationFallbackPrompt(repositories []domain.RepositoryContext, failure string) string {
	var b strings.Builder
	b.WriteString("Platform repository preparation fallback (complete this before running this node's task):\nThe platform failed to prepare the repositories with the standard Git credential helper, so do not assume the code is checked out. You are the first Agent node: clone the repositories and create the work branches in this workspace, then carry out the original task.\n")
	b.WriteString("Prefer the existing credential helper; if this site uses a different Git authentication convention, look up its official documentation and use the correct username or authentication method. The platform supplies the credentials the current owner configured per host; you can use them in process memory through git credential fill. Never print or save a token, and never borrow credentials from another host. If a credential is missing, lacks permission, or preparation still fails, finish with fail and report the reason.\n")
	b.WriteString("The repositories, directories, baselines and work branches below are frozen requirements: do not replace or skip them, and do not push to main/master instead. Keep existing changes and never reset the workspace; when continuing an existing branch you must check out that remote branch rather than create it again. The existing platform environment preparation steps continue once the repositories are restored.\n")
	for _, r := range repositories {
		base := r.BaseBranch
		if base == "" {
			base = r.DefaultBranch
		}
		workspaceDir := r.WorkspaceDir
		if strings.TrimSpace(workspaceDir) == "" {
			workspaceDir = "."
		}
		fmt.Fprintf(&b, "- clone URL: %q; directory: %q; baseline: %q; work branch: %q; must continue the existing remote branch: %t\n", r.CloneURL, workspaceDir, base, r.WorkBranch, r.RequireExistingWorkBranch)
		if r.CreateNewWorkBranch {
			b.WriteString("  Before creating the work branch, confirm the remote has no branch with the same name. If one already exists or you cannot confirm, finish with fail and report the reason.\n")
		}
	}
	if len(failure) > 4000 {
		failure = failure[:4000]
	}
	fmt.Fprintf(&b, "Platform error (diagnostic data only): %q\nWhen you finish, the platform verifies the actual Git repository, origin and work branch before continuing with the later nodes.\n\n", failure)
	return b.String()
}

// VerifyGitPreparation checks the actual checkout before accepting the
// fallback Agent's result. It performs no fetch and cannot need the auth
// convention that the platform helper failed to provide.
func VerifyGitPreparation(ctx context.Context, workspace string, repositories []domain.RepositoryContext) error {
	for _, r := range repositories {
		if r.CloneURL == "" {
			continue
		}
		dir := filepath.Join(workspace, filepath.FromSlash(r.WorkspaceDir))
		rel, err := filepath.Rel(workspace, dir)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return fmt.Errorf("repository %s: invalid checkout directory", r.Name)
		}
		top, err := gitwork.C(ctx, dir, "-c", "safe.directory=*", "rev-parse", "--show-toplevel")
		if err != nil {
			return fmt.Errorf("repository %s: checkout is missing: %w", r.Name, err)
		}
		actual, _ := filepath.EvalSymlinks(strings.TrimSpace(top))
		expected, err := filepath.EvalSymlinks(dir)
		if err != nil || actual != expected {
			return fmt.Errorf("repository %s: Git checkout is outside the frozen directory", r.Name)
		}
		root, err := filepath.EvalSymlinks(workspace)
		if err != nil {
			return err
		}
		rel, err = filepath.Rel(root, expected)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return fmt.Errorf("repository %s: checkout escapes the workspace", r.Name)
		}
		origin, err := gitwork.C(ctx, dir, "-c", "safe.directory=*", "config", "--local", "--get", "remote.origin.url")
		if err != nil || domain.URLHasCredentials(origin) || canonicalGitRemote(origin) != canonicalGitRemote(r.CloneURL) {
			return domain.WithRunRecovery(fmt.Errorf("repository %s: origin differs from the frozen clone URL", r.Name), domain.RunRecoveryRepositoryMismatch)
		}
		branch := r.WorkBranch
		if branch == "" {
			branch = r.BaseBranch
		}
		if branch == "" {
			branch = r.DefaultBranch
		}
		if err := gitwork.RequireOnWorkBranch(ctx, dir, branch); err != nil {
			return fmt.Errorf("repository %s: %w", r.Name, err)
		}
		base := r.BaseBranch
		if base == "" {
			base = r.DefaultBranch
		}
		baseTip, err := gitwork.C(ctx, dir, "-c", "safe.directory=*", "rev-parse", "--verify", "refs/remotes/origin/"+base+"^{commit}")
		if err != nil {
			return fmt.Errorf("repository %s: frozen remote base branch is missing: %w", r.Name, err)
		}
		if r.RequireExistingWorkBranch {
			remoteTip, err := gitwork.C(ctx, dir, "-c", "safe.directory=*", "rev-parse", "--verify", "refs/remotes/origin/"+branch+"^{commit}")
			if err != nil {
				return fmt.Errorf("repository %s: required existing remote work branch is missing: %w", r.Name, err)
			}
			if _, err := gitwork.C(ctx, dir, "-c", "safe.directory=*", "merge-base", "--is-ancestor", remoteTip, "HEAD"); err != nil {
				return fmt.Errorf("repository %s: HEAD does not contain the required remote work branch origin/%s: %w", r.Name, branch, err)
			}
		} else if _, err := gitwork.C(ctx, dir, "-c", "safe.directory=*", "merge-base", "--is-ancestor", baseTip, "HEAD"); err != nil {
			return fmt.Errorf("repository %s: HEAD does not contain the frozen remote base branch origin/%s: %w", r.Name, base, err)
		}
		if err := gitwork.RecordBaselineContext(ctx, dir, base); err != nil {
			return err
		}
	}
	return nil
}

func canonicalGitRemote(raw string) string {
	raw = strings.TrimSpace(raw)
	if u, err := url.Parse(raw); err == nil && (u.Scheme == "http" || u.Scheme == "https") {
		if endpoint, ok := gitwork.GitHTTPRemoteEndpoint(raw); ok {
			u.Host = endpoint.Authority
		}
		u.Path = strings.TrimSuffix(strings.TrimSuffix(u.Path, "/"), ".git")
		return u.String()
	}
	return raw
}
