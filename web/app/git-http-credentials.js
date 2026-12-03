const GIT_HTTP_PLATFORMS = [['github', 'GitHub / GitHub Enterprise'], ['gitlab', 'GitLab'], ['other', lfT('其他平台', 'Other platform')]];

function gitHTTPDefaultUsername(platform) {
  return platform === 'gitlab' ? 'oauth2' : 'x-access-token';
}

function openGitHTTPCredentials(options = {}) {
  const user = state.currentUser;
  if (!user?.id || user.isGuest) return;

  const previous = $('#gitHTTPCredentialDialog');
  if (previous?.open) return;
  const opener = document.activeElement;
  const endpoint = `/api/users/${encodeURIComponent(user.id)}/git-http-credentials`;
  let creds = [];
  let instances = [];
  let editing = null;
  let deleting = '';
  let busy = false;
  let repoCheckOpener = null;

  const dialog = document.createElement('dialog');
  dialog.id = 'gitHTTPCredentialDialog';
  dialog.className = 'git-ssh-dialog git-http-dialog';
  dialog.setAttribute('aria-labelledby', 'gitHTTPCredentialTitle');
  dialog.innerHTML = `
    <header class="git-ssh-dialog-head">
      <h2 id="gitHTTPCredentialTitle">${lfT('Git 访问令牌（按主机）', 'Git access tokens (per host)')}</h2>
      <button type="button" class="credential-btn ghost icon" data-http-cred-close aria-label="${lfT('关闭', 'Close')}">${credentialGlyph('close', 16)}</button>
    </header>
    <p class="git-ssh-description">${lfT('令牌按协议、主机和端口匹配。平台与工作区使用本轮责任人或发言人的凭据。', 'Tokens are matched by protocol, host and port. The platform and workspaces use the credentials of this round\'s owner or speaker.')}</p>
    <p class="git-ssh-status" role="status">${lfT('正在读取凭据…', 'Loading credentials…')}</p>
    <div class="git-ssh-key-list"></div>
    <button type="button" class="credential-btn primary" data-http-cred-add disabled>${lfT('添加令牌', 'Add token')}</button>
    <form class="git-ssh-key-form" hidden>
      <h3></h3>
      <label class="credential-field" data-git-https-instance hidden>
        <span>${lfT('Git 实例', 'Git instance')}</span>
        <div class="credential-input is-plain">
          <select name="instance" class="git-http-select"></select>
        </div>
      </label>
      ${credentialFieldHTML({label:lfT('Git 主机', 'Git host'), name:'host', type:'text', placeholder:lfT('github.com 或 gitlab.example.org:8443', 'github.com or gitlab.example.org:8443'), hint:lfT('手动输入时填写 HTTPS 主机。HTTP 实例由平台管理员授权。', 'When entering one manually, use an HTTPS host. HTTP instances are authorized by a platform admin.')})}
      <label class="credential-field">
        <span>${lfT('平台', 'Platform')}</span>
        <div class="credential-input is-plain">
          <select name="platform" class="git-http-select" aria-label="${lfT('平台', 'Platform')}" aria-describedby="gitHTTPCredentialPlatformHint">
            ${GIT_HTTP_PLATFORMS.map(([value, label]) => `<option value="${value}">${escapeHTML(label)}</option>`).join('')}
          </select>
        </div>
        <small id="gitHTTPCredentialPlatformHint">${lfT('GitHub 和 GitLab 支持 gh / glab 认证和 PR/MR 合并状态同步。其他平台也可由 Agent 创建 PR/MR，合并状态请到托管平台查看。', 'GitHub and GitLab support gh / glab authentication and PR/MR merge-status sync. On other platforms the agent can still create PRs/MRs, but check the hosting platform for merge status.')}</small>
      </label>
      ${credentialFieldHTML({label:lfT('名称', 'Name'), name:'name', type:'text', placeholder:lfT('例如 公司 GitLab', 'e.g. Company GitLab'), hint:null})}
      ${credentialFieldHTML({label:lfT('个人访问令牌', 'Personal access token'), name:'token', placeholder:lfT('粘贴个人访问令牌', 'Paste a personal access token'), hint:lfT('保存后不再显示；编辑时留空保留现有令牌。', 'It is not shown again after saving; leave blank when editing to keep the current token.')})}
      ${credentialFieldHTML({label:lfT('Git 认证用户名（选填）', 'Git auth username (optional)'), name:'username', type:'text', placeholder:'x-access-token', hint:lfT('Git 服务器要求指定用户名时填写。', 'Fill in when the Git server requires a specific username.')})}
      <footer class="git-ssh-form-actions">
        <button type="button" class="credential-btn secondary" data-http-cred-cancel>${lfT('取消', 'Cancel')}</button>
        <button type="submit" class="credential-btn primary">${lfT('保存令牌', 'Save token')}</button>
      </footer>
    </form>
    <form class="git-ssh-key-form" data-http-repo-check hidden>
      <h3>${lfT('检查仓库访问', 'Check repository access')}</h3>
      ${credentialFieldHTML({label:lfT('HTTP 仓库克隆地址', 'HTTP clone URL'), name:'repoUrl', type:'url'})}
      <footer class="git-ssh-form-actions">
        <button type="button" class="credential-btn secondary" data-http-repo-check-cancel>${lfT('取消', 'Cancel')}</button>
        <button type="submit" class="credential-btn primary">${lfT('检查', 'Check')}</button>
      </footer>
    </form>`;

  const list = dialog.querySelector('.git-ssh-key-list');
  const status = dialog.querySelector('.git-ssh-status');
  const add = dialog.querySelector('[data-http-cred-add]');
  const form = dialog.querySelector('form');
  const repoCheck = dialog.querySelector('[data-http-repo-check]');
  const repoURL = repoCheck.elements.repoUrl;
  repoURL.required = true;
  const field = key => form.elements.namedItem(key);
  const [instance, host, platform, name, username, token] = ['instance', 'host', 'platform', 'name', 'username', 'token'].map(field);
  const instanceField = instance.closest('.credential-field');
  const manualFields = [host, platform, name, username].map(input => input.closest('.credential-field'));
  const submit = form.querySelector('button[type="submit"]');
  host.maxLength = 267;
  name.maxLength = 80;
  username.maxLength = 128;
  token.maxLength = 4096;
  host.required = true;

  function setStatus(message = '', error = false) {
    status.textContent = message;
    status.classList.toggle('is-error', error);
    status.hidden = !message;
  }

  function credentialSummary(cred) {
    const platformLabel = (GIT_HTTP_PLATFORMS.find(([value]) => value === cred.platform) || [, cred.platform])[1];
    const tags = [platformLabel, cred.managed ? lfT('平台托管', 'Managed by the platform') : ''].filter(Boolean);
    return `<div class="git-ssh-key-summary"><b>${escapeHTML(cred.name)}</b><small><code>${escapeHTML(cred.host)}</code> · ${tags.map(escapeHTML).join(' · ')}</small></div>`;
  }

  function renderList() {
    list.innerHTML = creds.map(cred => {
      const id = escapeHTML(cred.id);
      const verify = cred.host.startsWith('http://')
        ? `<button type="button" class="credential-btn ghost" data-http-cred-verify="${id}">${lfT('检查仓库访问', 'Check repository access')}</button>`
        : cred.platform !== 'other' || cred.managed ? `<button type="button" class="credential-btn ghost" data-http-cred-verify="${id}">${lfT('校验令牌', 'Verify token')}</button>` : '';
      const actions = cred.managed
        ? verify
        : deleting === cred.id
          ? `<span>${lfT('删除这条令牌？', 'Delete this token?')}</span><button type="button" class="credential-btn ghost" data-http-cred-keep>${lfT('取消', 'Cancel')}</button><button type="button" class="credential-btn danger-solid" data-http-cred-remove="${id}">${lfT('确认删除', 'Delete')}</button>`
          : `${verify}<button type="button" class="credential-btn ghost" data-http-cred-edit="${id}">${lfT('编辑', 'Edit')}</button><button type="button" class="credential-btn ghost" data-http-cred-delete="${id}">${lfT('删除', 'Delete')}</button>`;
      return `<div class="git-ssh-key-row">${credentialSummary(cred)}${actions}</div>`;
    }).join('');
  }

  function openForm(cred) {
    closeRepoCheck(false);
    editing = cred;
    deleting = '';
    renderList();
    form.reset();
    form.hidden = false;
    add.hidden = true;
    form.querySelector('h3').textContent = cred ? lfT('编辑令牌', 'Edit token') : lfT('添加令牌', 'Add token');
    const choices = cred ? [] : instances.filter(item =>
      (!options.platform || item.platform === options.platform) && !creds.some(saved => saved.host === item.host));
    instanceField.hidden = !choices.length;
    instance.innerHTML = choices.length ? `
      <option value="" disabled selected>${lfT('选择实例', 'Select an instance')}</option>
      ${choices.map(item => `<option value="${escapeHTML(item.host)}">${escapeHTML(item.host)}</option>`).join('')}
      <option value="@manual">${lfT('手动输入 HTTPS 主机', 'Enter an HTTPS host')}</option>` : '';
    updateInstanceFields();
    host.value = cred?.host || '';
    host.readOnly = !!cred;
    platform.value = cred?.platform || options.platform || 'github';
    name.value = cred?.name || '';
    name.placeholder = lfT('例如 公司 GitLab', 'e.g. Company GitLab');
    username.value = cred?.username || '';
    username.placeholder = gitHTTPDefaultUsername(platform.value);
    token.required = !cred;
    token.placeholder = cred ? lfT('留空保留现有令牌', 'Leave blank to keep the current token') : lfT('粘贴个人访问令牌', 'Paste a personal access token');
    (cred ? name : instanceField.hidden ? host : instance).focus();
  }

  function updateInstanceFields() {
    const manual = instanceField.hidden || instance.value === '@manual';
    manualFields.forEach(label => { label.hidden = !manual; });
    if (!manual && instance.value.startsWith('http://')) username.closest('.credential-field').hidden = false;
    host.required = manual;
    instance.required = !instanceField.hidden;
    submit.disabled = busy || (!manual && !instance.value);
  }

  function closeForm() {
    form.reset();
    form.hidden = true;
    add.hidden = false;
    editing = null;
    add.focus();
  }

  function setBusy(on) {
    busy = on;
    dialog.toggleAttribute('aria-busy', on);
    updateInstanceFields();
  }

  async function request(method, body, id) {
    if (busy) return;
    closeRepoCheck(false);
    setBusy(true);
    setStatus(method === 'PUT' ? lfT('正在保存…', 'Saving…') : lfT('正在删除…', 'Deleting…'));
    try {
      creds = await api(id ? `${endpoint}/${encodeURIComponent(id)}` : endpoint, {
        method, silent:true, ...(body ? {body:JSON.stringify(body)} : {}),
      });
      storeCredentialUser({...credentialUser(), id:user.id, gitHttpCredentialsConfigured:creds.length > 0, gitHubCredentialConfigured:creds.some(credential=>credential.host==='github.com')});
      renderCredentialGitGroup();
      notifyCredentialsChanged();
      deleting = '';
      renderList();
      if (method === 'PUT') closeForm();
      setStatus(method === 'PUT' ? lfT('令牌已保存', 'Token saved') : lfT('令牌已删除', 'Token deleted'));
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      setBusy(false);
    }
  }

  function closeRepoCheck(restoreFocus = true) {
    repoCheck.hidden = true;
    repoCheck.reset();
    repoCheck.onsubmit = null;
    if (restoreFocus) repoCheckOpener?.focus({preventScroll:true});
    repoCheckOpener = null;
  }

  function openRepoCheck(cred, button) {
    repoCheckOpener = button;
    repoCheck.reset();
    repoURL.placeholder = `${cred.host}/team/repo.git`;
    repoCheck.hidden = false;
    repoURL.focus();
    repoCheck.onsubmit = event => {
      event.preventDefault();
      const repoUrl = repoURL.value.trim();
      if (busy || !repoUrl) return;
      closeRepoCheck();
      return verify(cred, repoUrl);
    };
  }

  async function verify(cred, repoUrl) {
    if (busy) return;
    const body = repoUrl ? JSON.stringify({repoUrl}) : undefined;
    setBusy(true);
    setStatus(lfT('正在校验…', 'Verifying…'));
    try {
      const result = await api(`${endpoint}/${encodeURIComponent(cred.id)}/verify`, {method:'POST', silent:true, ...(body ? {body} : {})});
      if (result?.repositoryReadable) setStatus(lfT('仓库可读', 'Repository is readable'));
      else if (result?.valid) setStatus(result.login ? lfT(`令牌有效，账号 ${result.login}`, `Token is valid, account ${result.login}`) : lfT('令牌有效', 'Token is valid'));
      else setStatus(result?.error || lfT('令牌校验未通过', 'Token verification failed'), true);
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      setBusy(false);
    }
  }

  dialog.onclick = event => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    const action = button.dataset;
    if ('httpCredClose' in action) return dialog.close();
    if ('httpCredCancel' in action) return closeForm();
    if ('httpRepoCheckCancel' in action) return closeRepoCheck();
    if ('httpCredAdd' in action) return openForm(null);
    if (action.httpCredVerify) {
      const cred = creds.find(item => item.id === action.httpCredVerify);
      if (cred?.host.startsWith('http://')) return openRepoCheck(cred, button);
      closeRepoCheck(false);
      if (cred) return verify(cred);
    }
    if (action.httpCredEdit) return openForm(creds.find(cred => cred.id === action.httpCredEdit));
    if (action.httpCredRemove) return request('DELETE', null, action.httpCredRemove);
    if (action.httpCredDelete || 'httpCredKeep' in action) {
      closeRepoCheck(false);
      deleting = action.httpCredDelete || '';
      renderList();
      (list.querySelector('[data-http-cred-remove]') || add).focus();
    }
  };
  host.addEventListener('change', () => {
    if (editing) return;
    const scope = globalThis.LoopForgeGitHTTPSHost(host.value);
    if (scope === 'github.com') platform.value = 'github';
    else if (/(^|\.)gitlab\./.test(scope)) platform.value = 'gitlab';
    username.placeholder = gitHTTPDefaultUsername(platform.value);
    name.placeholder = scope || lfT('例如 公司 GitLab', 'e.g. Company GitLab');
  });
  platform.addEventListener('change', () => { username.placeholder = gitHTTPDefaultUsername(platform.value); });
  instance.addEventListener('change', updateInstanceFields);
  form.onsubmit = event => {
    event.preventDefault();
    if (submit.disabled) return;
    const selected = instanceField.hidden ? null : instances.find(item => item.host === instance.value);
    const body = selected ? {
      host:selected.host, platform:selected.platform, name:selected.host.slice(0, 80), token:token.value,
      ...(selected.host.startsWith('http://') && username.value.trim() ? {username:username.value.trim()} : {}),
    } : {
      host:host.value, platform:platform.value, name:name.value.trim() || globalThis.LoopForgeGitHTTPSHost(host.value),
      username:username.value.trim() || (editing ? '' : gitHTTPDefaultUsername(platform.value)),
      token:token.value,
    };
    if (editing) body.id = editing.id;
    return request('PUT', body);
  };
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' || event.metaKey || event.ctrlKey) event.stopPropagation();
  });
  dialog.addEventListener('cancel', event => {
    if (busy || !repoCheck.hidden) event.preventDefault();
    if (!busy && !repoCheck.hidden) closeRepoCheck();
  });
  dialog.addEventListener('close', () => {
    form.reset();
    dialog.remove();
    (opener?.isConnected ? opener : $('#credentialPanel [data-credential-add-menu="platform"]'))?.focus({preventScroll:true});
  });
  document.body.append(dialog);
  dialog.showModal();
  hydrateCredentialIcons(dialog);
  Promise.all([
    api(endpoint, {silent:true}),
    api('/api/git-https-hosts', {silent:true}).catch(() => []),
    api('/api/git-http-hosts', {silent:true}).catch(() => []),
  ]).then(([items, secureChoices, plainChoices]) => {
    if (!dialog.open) return;
    creds = Array.isArray(items) ? items : [];
    instances = [secureChoices, plainChoices].flatMap(choices => Array.isArray(choices) ? choices : []);
    add.disabled = false;
    setStatus(creds.length ? '' : lfT('还没有配置 Git 访问令牌', 'No Git access tokens configured yet'));
    renderList();
    const selected = creds.find(cred => cred.id === options.id);
    if (selected && !selected.managed) openForm(selected);
    else if (options.add) openForm(null);
  }).catch(error => setStatus(error.message, true));
}
