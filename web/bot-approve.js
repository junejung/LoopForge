(() => {
 const content=document.getElementById('content');
 const escape=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 // The draft ID travels in the fragment; chat clients may append punctuation.
 const pick=v=>(String(v||'').toLowerCase().match(/[a-f0-9]{32}/)||[''])[0];
 const linked=pick(new URLSearchParams(location.hash.slice(1)).get('draft'));
 const id=linked||sessionStorage.getItem('botApproveDraft')||'';
 if(linked){sessionStorage.setItem('botApproveDraft',linked);history.replaceState(null,'',location.pathname);}
 async function request(path,method,body){const response=await fetch(path,{method:method||'GET',headers:method?{'Content-Type':'application/json'}:{},body:method?JSON.stringify(body||{}):undefined,credentials:'same-origin',cache:'no-store'});const data=await response.json().catch(()=>({}));if(!response.ok&&!data.draft)throw new Error(data.error||lfT('请求未完成','Request failed'));return response.ok?data:Object.assign(data.draft,{notice:data.error});}
 function failure(error){content.innerHTML=`<p class="error">${escape(error.message)}</p><p>${lfT('请回到聊天中重新发起请求。','Go back to the chat and send the request again.')}</p>`;}
 const labels={pending:lfT('等待确认','Awaiting approval'),executing:lfT('执行中','Running'),executed:lfT('已执行','Executed'),failed:lfT('部分或全部未完成','Partly or fully incomplete'),needs_review:lfT('执行中断，待核对','Interrupted, needs review'),expired:lfT('已过期','Expired'),cancelled:lfT('已取消','Cancelled')};
 function meta(d){const rows=[[lfT('机器人','Bot'),d.botName],[lfT('项目','Project'),d.projectName],[lfT('状态','Status'),labels[d.status]||d.status],[lfT('有效期至','Valid until'),d.status==='pending'?new Date(d.expiresAt).toLocaleString():'']].filter(([,v])=>v);return `<dl>${rows.map(([k,v])=>`<dt>${escape(k)}</dt><dd>${escape(v)}</dd>`).join('')}</dl>`;}
 function render(d){
  const ops=`<ol>${(d.operations||[]).map(o=>`<li>${escape(String(o).replace(/^\d+\.\s*/,''))}</li>`).join('')}</ol>`;
  // i18n:zh-compat Success lines start with "已完成"/"已启动" (legacy servers and stored drafts) or an English Completed/Done/Started prefix.
  const results=d.results?.length?`<p>${lfT('执行结果','Results')}</p><ol>${d.results.map(r=>`<li class="${/^(已(完成|启动)|(completed|done|started)\b)/i.test(r)?'ok':'error'}">${escape(r)}</li>`).join('')}</ol>`:'';
  const notice=d.notice?`<p class="error">${escape(d.notice)}</p>`:d.reason?`<p class="${d.status==='needs_review'?'error':''}">${escape(d.reason)}</p>`:'';
  if(d.status==='pending'){
   // New requirements: pick the LOOP and whether to start it right away.
   // The first option is the project default (empty value), like the
   // requirement form on the platform.
   const options=i=>`<option value="" ${i.workflowId?'':'selected'}>${lfT(`项目默认 LOOP（${escape(i.defaultWorkflowName||'按来源默认')}）`,`Project default LOOP (${escape(i.defaultWorkflowName||'source default')})`)}</option>`+(d.workflows||[]).map(w=>`<option value="${escape(w.id)}" ${w.id===i.workflowId?'selected':''}>${escape(w.name)}</option>`).join('');
   // The repository: the project default first (empty value), then the
   // project's repositories. Shown when the project has any.
   const repos=d.repositories||[];
   const repoOptions=i=>`<option value="" ${i.repositoryId?'':'selected'}>${i.defaultRepositoryName?lfT(`项目默认仓库（${escape(i.defaultRepositoryName)}）`,`Project default repository (${escape(i.defaultRepositoryName)})`):lfT('不绑定仓库（项目未设默认仓库）','No repository (project has no default)')}</option>`+repos.map(r=>`<option value="${escape(r.id)}" ${r.id===i.repositoryId?'selected':''}>${escape(r.name)}</option>`).join('');
   const repoField=i=>repos.length?`<label>${lfT('仓库','Repository')}<br><select class="repo">${repoOptions(i)}</select></label>`:'';
   const sops=(d.newIssues||[]).length?`<p>${lfT(`新需求使用的${repos.length?'仓库和 ':''}LOOP`,`${repos.length?'Repository and LOOP':'LOOP'} for new requirements`)}</p>${d.newIssues.map(i=>`<div class="sop" data-index="${i.index}"><strong>${escape(i.title)}</strong>${repoField(i)}<label>LOOP<br><select class="wf">${options(i)}</select></label><label><input type="checkbox"> ${lfT('创建后立即启动这个 LOOP','Start this LOOP right after creating')}</label></div>`).join('')}`:'';
   content.innerHTML=`${meta(d)}<p>${lfT('Bot 将使用你的平台账号和项目权限执行以下操作：','The bot will run the following with your platform account and project permissions:')}</p>${ops}${sops}${notice}<p><button id="confirm">${lfT('确认执行','Confirm & run')}</button> <button class="secondary" id="cancel">${lfT('取消','Cancel')}</button></p><small>${lfT('每个确认链接只能执行一次；重复点击不会重复执行。',`Each confirmation link works once. Clicking again won't run it a second time.`)}</small>`;
   const choice=el=>{const c={index:Number(el.dataset.index),workflowId:el.querySelector('select.wf').value,start:el.querySelector('input[type=checkbox]').checked};const repo=el.querySelector('select.repo');if(repo)c.repositoryId=repo.value;return c;};
   document.getElementById('confirm').onclick=()=>act('confirm',{choices:[...content.querySelectorAll('.sop')].map(choice)});
   document.getElementById('cancel').onclick=()=>act('cancel');
   return;
  }
  content.innerHTML=`${meta(d)}${ops}${notice}${results}${d.status==='executing'?`<small>${lfT('正在执行，页面会自动刷新…','Running. This page refreshes automatically…')}</small>`:''}<p><a class="button" href="/#/dashboard">${lfT('返回平台','Back to platform')}</a></p>`;
  if(d.status==='executing')setTimeout(()=>load().catch(failure),2500);
 }
 async function act(kind,body){content.querySelectorAll('button').forEach(b=>b.disabled=true);try{render(await request(`/api/bot-drafts/${id}/${kind}`,'POST',body))}catch(error){failure(error)}}
 async function load(){render(await request(`/api/bot-drafts/${id}`))}
 async function start(){
  if(!/^[a-f0-9]{32}$/.test(id))throw new Error(lfT('确认链接无效','This confirmation link is invalid'));
  const auth=await request('/api/auth/current?return_url='+encodeURIComponent(location.origin+location.pathname));
  if(!auth.user||auth.user.isGuest){
   content.innerHTML=`<p>${lfT('请登录与聊天账号绑定的平台账号后确认。','Sign in with the platform account linked to your chat account, then confirm.')}</p><button id="login">${lfT('登录平台','Sign in to the platform')}</button>`;
   document.getElementById('login').onclick=()=>{if(auth.loginUrl)location.href=auth.loginUrl;else failure(new Error(lfT('登录入口不可用','Sign-in is unavailable')));};
   return;
  }
  await load();
 }
 start().catch(failure);
})();
