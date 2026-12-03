document.getElementById('loginTheme').onclick = () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('agentflow.theme.v3', next);
};

const $ = id => document.getElementById(id);
let mode = 'login', signup = false;

// The password endpoints answer a wrong password and the rate limit in English
// only; show them in the page language like every other message here.
const DISABLED_MESSAGE = () => lfT('账号已停用，请联系平台管理员', 'This account has been disabled. Contact a platform administrator.');
function authErrorMessage(status, payload, creating) {
  if (payload?.code === 'account_disabled') return DISABLED_MESSAGE();
  if (status === 429) return lfT('尝试次数过多，请一分钟后再试', 'Too many attempts. Try again in a minute.');
  if (!creating && status === 401) return lfT('用户名或密码错误', 'Invalid username or password');
  return payload?.error || lfT('操作失败', 'Request failed');
}

function render() {
  const creating = mode !== 'login';
  $('loginSubtitle').textContent = mode === 'setup' ? lfT('创建管理员账号', 'Create the administrator account') : creating ? lfT('创建你的账号', 'Create your account') : lfT('登录你的交付工作台', 'Sign in to your delivery workspace');
  $('setupNotice').hidden = mode !== 'setup';
  $('confirmField').hidden = !creating;
  $('passwordRule').hidden = !creating;
  $('loginForm').elements.confirm.required = creating;
  $('loginForm').elements.password.autocomplete = creating ? 'new-password' : 'current-password';
  $('loginSubmit').textContent = mode === 'setup' ? lfT('创建并进入', 'Create and continue') : creating ? lfT('注册并进入', 'Sign up') : lfT('登录', 'Sign in');
  $('loginSwitch').hidden = mode === 'setup' || !signup;
  $('switchText').textContent = creating ? lfT('已有账号？', 'Already have an account?') : lfT('还没有账号？', 'No account yet?');
  $('switchMode').textContent = creating ? lfT('登录', 'Sign in') : lfT('注册', 'Sign up');
  $('loginContact').hidden = mode === 'setup' || signup;
  $('loginError').textContent = '';
}

// Keep the sign-up state in the URL so a reload (switching the language reloads
// the page) or a shared link opens the same form.
function setMode(next) {
  mode = next;
  const hash = mode === 'register' ? '#register' : '';
  if (location.hash !== hash) history.replaceState(history.state, '', location.pathname + location.search + hash);
  render();
}
$('switchMode').onclick = () => setMode(mode === 'login' ? 'register' : 'login');

// Switching the language reloads the page; carry the form mode and the user
// name across that one reload. Passwords are never written to storage.
const DRAFT_KEY = 'loopforge.login.draft';
window.addEventListener('loopforge:lang-leave', () => {
  try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({mode, login: $('loginForm').elements.login.value})); } catch { /* Storage blocked: the form starts empty. */ }
});
let draft = null;
try { draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null'); sessionStorage.removeItem(DRAFT_KEY); } catch { draft = null; }
if (draft && typeof draft.login === 'string') $('loginForm').elements.login.value = draft.login.slice(0, 64);

fetch('/api/auth/setup')
  .then(response => response.ok ? response.json() : null)
  .catch(() => null)
  .then(state => {
    if (!state) {
      $('loginContact').hidden = false;
      showDisabledNotice();
      return;
    }
    signup = !!state.signupEnabled;
    if (state.needsSetup) mode = 'setup';
    else if ((location.hash === '#register' || draft?.mode === 'register') && signup) mode = 'register';
    setMode(mode);
    showDisabledNotice();
    if (draft?.login && mode !== 'setup') $('loginForm').elements.password.focus();
  });

// The workbench sends a disabled account here with ?reason=disabled once its
// session is refused; say why instead of showing an empty form.
function showDisabledNotice() {
  if (mode === 'login' && new URLSearchParams(location.search).get('reason') === 'disabled') $('loginError').textContent = DISABLED_MESSAGE();
}

$('loginForm').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget, button = $('loginSubmit'), error = $('loginError');
  const creating = mode !== 'login';
  if (creating && form.elements.password.value !== form.elements.confirm.value) {
    error.textContent = lfT('两次输入的密码不一致', 'Passwords do not match');
    return;
  }
  button.disabled = true;
  error.textContent = '';
  try {
    const response = await fetch(creating ? '/api/auth/register' : '/api/auth/password', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({login: form.elements.login.value.trim(), password: form.elements.password.value}),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(authErrorMessage(response.status, payload, creating));
    location.replace('/');
  } catch (err) { error.textContent = err.message; button.disabled = false; }
};
