(() => {
 const content=document.getElementById('content');
 const escape=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 // Plain-text chats (Feishu, DingTalk) auto-link URLs loosely and may append
 // trailing punctuation or percent-escapes, so take the 64-hex token from the
 // fragment or query wherever it appears instead of requiring an exact value.
 const pick=v=>(String(v||'').toLowerCase().match(/[a-f0-9]{64}/)||[''])[0];
 const linked=pick(new URLSearchParams(location.hash.slice(1)).get('request'))||pick(new URLSearchParams(location.search).get('request'));
 let token=linked||sessionStorage.getItem('wecomBindingToken')||'';
 if(location.hash||location.search){history.replaceState(null,'',location.pathname);}
 if(linked){sessionStorage.setItem('wecomBindingToken',linked);}
 async function request(path,body){const response=await fetch(path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,credentials:'same-origin',cache:'no-store'});const data=await response.json();if(!response.ok)throw new Error(data.error||lfT('请求未完成','Request failed'));return data;}
 function failure(error){content.innerHTML=`<p class="error">${escape(error.message)}</p><p>${lfT('请回到聊天中，向机器人发送“绑定账号”获取新链接。','Go back to the chat and send "bind account" to the bot to get a new link.')}</p>`;}
 // Shows what is being bound: channel, Bot, project and the masked sender.
 function summary(data){const rows=[[lfT('渠道','Channel'),data.channelName],[lfT('机器人','Bot'),data.botName],[lfT('项目','Project'),data.projectName],[lfT('发送者','Sender'),data.sender]].filter(([,v])=>v);return rows.length?`<dl id="binding-meta">${rows.map(([k,v])=>`<dt>${escape(k)}</dt><dd>${escape(v)}</dd>`).join('')}</dl>`:'';}
 async function start(){
  if(!/^[a-f0-9]{64}$/.test(token))throw new Error(lfT('绑定链接无效','This binding link is invalid'));
  const auth=await request('/api/auth/current?return_url='+encodeURIComponent(location.origin+location.pathname));
  if(!auth.user||auth.user.isGuest){
   content.innerHTML=`<p>${lfT('请登录你自己的平台账号。登录后仍需由原聊天发送者确认，绑定才会生效。','Sign in with your own platform account. The original chat sender must still confirm before the link takes effect.')}</p><button id="login">${lfT('登录平台','Sign in to the platform')}</button><button class="secondary" id="local" hidden>${lfT('本地验收登录','Local acceptance sign-in')}</button>`;
   document.getElementById('login').onclick=()=>{if(auth.loginUrl)location.href=auth.loginUrl;else failure(new Error(lfT('登录入口不可用','Sign-in is unavailable')));};
   const local=await request('/api/auth/local').catch(()=>({enabled:false}));
   if(local.enabled){const button=document.getElementById('local');button.hidden=false;button.onclick=()=>request('/api/auth/local',{}).then(start).catch(failure);}
   return;
  }
  const data=await request('/api/bot-bindings/status',{token});
  if(data.status==='confirmed'){complete(data.loginName);return;}
  content.innerHTML=`${summary(data)}<p>${lfT('当前平台账号','Current platform account')}</p><p id="account">${escape(auth.user.chineseName)} · ${escape(data.loginName)}</p><p>${lfT('绑定后，Bot 会使用此账号的个人凭据和项目权限执行你的指令。请确认这是你本人使用的账号。','Once linked, the bot runs your instructions with this account\'s personal credentials and project permissions. Make sure this is your own account.')}</p><button id="claim">${lfT('确认平台账号','Confirm platform account')}</button><p><small>${lfT('群里的其他人点击链接不会直接完成绑定。','Other people in the group who open the link cannot complete the binding.')}</small></p>`;
  document.getElementById('claim').onclick=async()=>{const button=document.getElementById('claim');button.disabled=true;try{const result=await request('/api/bot-bindings/claim',{token});if(result.status==='confirmed'){complete(result.loginName);return;}content.innerHTML=`<p>${lfT('最后一步：由原聊天发送者确认','Last step: the original chat sender confirms')}</p><p>${lfT('复制下面的指令，发回提供绑定链接的 Bot。群聊请 @Bot，也可以在同一 Bot 的单聊里发送。','Copy the command below and send it back to the bot that gave you the binding link. In a group chat, @mention the bot; you can also send it in a direct chat with the same bot.')}</p><code id="command">${escape(result.command)}</code><p><button id="copy">${lfT('复制确认指令','Copy confirmation command')}</button></p><p>${lfT(`将关联到 <strong>${escape(result.loginName)}</strong>。请勿转发确认码。`,`This links to <strong>${escape(result.loginName)}</strong>. Do not forward the confirmation code.`)}</p><small>${lfT('等待聊天中的确认，页面会自动更新…','Waiting for confirmation in the chat. This page updates automatically…')}</small>`;document.getElementById('copy').onclick=()=>navigator.clipboard.writeText(result.command).then(()=>{document.getElementById('copy').textContent=lfT('已复制','Copied');}).catch(()=>{document.getElementById('copy').textContent=lfT('请选中上方指令复制','Select the command above to copy it');});poll(result.loginName);}catch(error){failure(error);}};
 }
 function complete(login){sessionStorage.removeItem('wecomBindingToken');content.innerHTML=`<h2>${lfT('已完成关联','Account linked')}</h2><p>${lfT(`当前聊天账号已关联到 <strong>${escape(login)}</strong>。`,`This chat account is now linked to <strong>${escape(login)}</strong>.`)}</p><p>${lfT('请回到 Bot 重新发送刚才的请求。可在平台个人配置中解除绑定。','Go back to the bot and send your request again. You can unlink in your personal settings on the platform.')}</p><a class="button" href="/#/settings">${lfT('查看个人配置','View personal settings')}</a>`;}
 function poll(login){const timer=setInterval(async()=>{try{const data=await request('/api/bot-bindings/status',{token});if(data.status==='confirmed'){clearInterval(timer);complete(login);}}catch(error){clearInterval(timer);failure(error);}},2500);}
 start().catch(failure);
})();
