// The platform MCP catalog (/api/mcp-market) is no longer shown as a standalone marketplace page, but it is still
// the data source for optional MCPs on generic template roles, marketplace ID/alias mapping and the LOOP dependency preflight,
// so it must be loaded once after startup and when entering the related pages; a failed load may be retried next time.
let mcpMarketCatalogRequest=null,mcpFormRevision=0;
function ensureMCPMarketCatalog(){
  if((state.mcpMarket||[]).length)return Promise.resolve(state.mcpMarket);
  if(!mcpMarketCatalogRequest){
    mcpMarketCatalogRequest=api('/api/mcp-market',{silent:true})
      .then(result=>{state.mcpMarket=Array.isArray(result?.items)?result.items:[];return state.mcpMarket})
      .catch(()=>{mcpMarketCatalogRequest=null;return state.mcpMarket||[]});
  }
  return mcpMarketCatalogRequest;
}
async function loadMCPMarket(){
  try{
    const [,servers]=await Promise.all([ensureMCPMarketCatalog(),api('/api/mcp-servers',{silent:true})]);
    state.data.mcpServers=servers;
    renderMCPManagement();
  }catch(e){toast(e.message)}
}
// mcpMarketMatches mirrors the server's sameMarketItem: an installed row
// belongs to a catalog entry by its market ID or any of the entry's aliases.
function mcpMarketMatches(marketId,item){
  const id=String(marketId||'').toLowerCase();
  if(!id||!item)return false;
  return String(item.id||'').toLowerCase()===id||(item.aliases||[]).some(alias=>String(alias).toLowerCase()===id);
}
function mcpMarketAdded(item,installed){
  return (installed||[]).some(row=>mcpMarketMatches(row.marketId,item));
}
// Catalog entries not yet added to the project. Generic templates bind MCPs
// by these aliases, so they stay installable without a separate market tab.
function mcpCatalogSuggestionsHTML(installed,query){
  const items=(state.mcpMarket||[]).filter(item=>!mcpMarketAdded(item,installed)&&mcpMatchesQuery(item,query));
  if(!items.length)return '';
  const cards=items.map(item=>{
    const docs=safeURL(item.detailUrl||'');
    const tools=(item.toolExamples||[]).map(name=>`<code data-i18n-skip>${escapeHTML(name)}</code>`);
    const inventory=tools.length
      ?`<p>${lfT('工具示例','Example tools')} · ${tools.join(' · ')}</p><p>${lfT('实际可调用工具取决于服务配置和凭据权限。','Available tools depend on the service configuration and your credential permissions.')}</p>`
      :`<p>${lfT('目录未登记工具清单。添加后可测试连接。','No tool inventory is listed. Test the connection after adding the service.')}</p>`;
    return `<article class="mcp-catalog-entry"><strong data-i18n-skip>${escapeHTML(item.name)}</strong><p${item.description?' data-i18n-skip':''}>${escapeHTML(item.description||lfT('暂无用途说明','No description available'))}</p><details><summary>${lfT('接入详情','Setup details')}</summary><p><code>${escapeHTML(item.transport||'http')}</code> · ${mcpAuthSummary(item)}</p>${inventory}${docs!=='#'?`<a href="${escapeHTML(docs)}" target="_blank" rel="noopener noreferrer">${lfT('服务方文档','Provider documentation')}</a>`:''}</details><button class="button ghost small" type="button" data-mcp-install="${escapeHTML(item.id)}" aria-label="${escapeHTML(lfT(`添加 ${item.name}`,`Add ${item.name}`))}">${lfT('添加到项目','Add to project')}</button></article>`;
  });
  return `<section class="mcp-catalog-suggest" aria-label="${lfT('平台目录', 'Platform catalog')}"><div><b>${lfT('平台目录', 'Platform catalog')}</b><span>${lfT('查看用途和凭据要求后，可添加到本项目。','Review each service and its credential requirements before adding it to this project.')}</span></div><div class="mcp-catalog-entries">${cards.join('')}</div></section>`;
}
function mcpAuthSummary(item){
  if(item.authType==='github-token')return lfT('需要个人配置中的 GitHub 授权','Requires GitHub authorization in personal settings');
  if(item.authType==='credential')return escapeHTML(lfT(`需要平台凭据 ${item.credentialKind||''}`,`Requires platform credential ${item.credentialKind||''}`));
  if(Object.keys(item.headers||{}).some(name=>name.toLowerCase()==='authorization'))return lfT('已配置 Authorization 请求头','Authorization header configured');
  return lfT('认证按服务方要求配置','Authentication depends on the service');
}
function mcpProbeMessage(result){
  if(result.code==='ok')return lfT(`连接成功，发现 ${result.toolCount} 个工具。`,`Connected. Found ${result.toolCount} tools.`);
  if(result.code==='credential')return lfT('凭据无法绑定。检查个人授权、平台凭据名或 Authorization 请求头。','Could not bind credentials. Check personal authorization, the platform credential name, or the Authorization header.');
  if(result.code==='egress')return lfT('平台网络策略禁止访问。请核对 HTTPS 地址或联系管理员。','Platform network policy blocked the request. Check the HTTPS URL or contact an administrator.');
  if(result.code==='url')return lfT('URL 无效。请填写服务的 HTTP MCP 地址。','The URL is invalid. Enter the service’s HTTP MCP endpoint.');
  if(result.code==='timeout')return lfT('连接超时。请检查服务状态和平台服务器到该地址的网络。','The connection timed out. Check the service status and network access from the platform server.');
  if(result.code==='http'){
    const status=Number(result.httpStatus)||0;
    if(status===401||status===403)return lfT(`HTTP ${status} · 请检查令牌和权限。`,`HTTP ${status} · Check the token and its permissions.`);
    if(status===404)return lfT('HTTP 404 · 请检查是否填写了 MCP 入口路径。','HTTP 404 · Check the MCP endpoint path.');
    return lfT(`服务返回 HTTP ${status}。`,`The service returned HTTP ${status}.`);
  }
  if(result.code==='protocol')return lfT(`MCP 握手或工具列表请求失败（${result.rpcCode}）。`,`MCP initialization or tool discovery failed (${result.rpcCode}).`);
  return lfT('无法从平台服务器连接。请核对地址、网络和传输协议。','The platform server could not connect. Check the address, network, and transport.');
}
async function probeInstalledMCP(id,button){
  const output=button.closest('article')?.querySelector('[data-mcp-probe-result]');
  if(!output)return;
  button.disabled=true;
  output.textContent=lfT('正在从平台服务器测试…','Testing from the platform server…');
  try{
    const result=await api(`/api/mcp-servers/${encodeURIComponent(id)}/probe`,{method:'POST',silent:true});
    output.textContent=mcpProbeMessage(result);
    output.dataset.result=result.code==='ok'?'ok':'error';
  }catch(error){
    output.textContent=error.message;
    output.dataset.result='error';
  }finally{button.disabled=false}
}
async function installMarketMCP(marketId,button){
  if(!state.projectFilter)return toast(lfT('请先选择项目', 'Select a project first'));
  button.disabled=true;const label=button.textContent;button.textContent=lfT('添加中…', 'Adding…');
  try{
    const saved=await api('/api/mcp-market/install',{method:'POST',body:JSON.stringify({marketId,scope:'project',projectId:state.projectFilter})});
    state.data.mcpServers=[...(state.data.mcpServers||[]).filter(item=>item.id!==saved.id),saved];
    renderMCPManagement();renderAgents();toast(lfT('已添加到当前项目', 'Added to the current project'),'ok');
  }catch(e){toast(e.message,'err');button.disabled=false;button.textContent=label}
}
function scopedMCPInstallations(){
  const uid=state.currentUser&&!state.currentUser.isGuest?Number(state.currentUser.id):0;
  return (state.data?.mcpServers||[]).filter(item=>state.mcpScope==='personal'?item.scope==='personal'&&!item.marketId&&Number(item.ownerUserId)===uid:item.scope==='project'&&item.projectId===state.projectFilter);
}
function mcpSearchHaystack(item){
  return [item.id,item.name,item.description,item.category,item.url,item.marketId,...(item.tags||[]),...(item.aliases||[]),...(item.toolExamples||[])].join(' ').toLowerCase();
}
function mcpMatchesQuery(item,query){
  if(!query)return true;
  const hay=mcpSearchHaystack(item);
  return query.split(/\s+/).every(part=>part&&hay.includes(part));
}
function mcpMarketLogo(item){
  const src=item.marketId||item.official?safeURL(item.iconUrl||''):'#';
  const fallback=`<span class="mcp-logo-fallback">${escapeHTML((item.name||'M')[0])}</span>`;
  return src==='#'?fallback:`<img src="${escapeHTML(src)}" alt="">${fallback}`;
}
function bindMCPLogoFallbacks(root){
  root.querySelectorAll('.mcp-card-logo img').forEach(img=>{
    const fallback=()=>img.parentElement?.classList.add('logo-load-failed');
    img.addEventListener('error',fallback,{once:true});
    if(img.complete&&img.naturalWidth===0)fallback();
  });
}
function mcpImportPlainObject(value){return value&&typeof value==='object'&&!Array.isArray(value)}
function mcpImportStringMap(value,field){
  if(value==null)return {};
  if(!mcpImportPlainObject(value))throw new Error(lfT(`${field} 必须是 JSON 对象`, `${field} must be a JSON object`));
  const out={};for(const [key,item] of Object.entries(value)){if(item==null)continue;if(typeof item==='object')throw new Error(lfT(`${field}.${key} 必须是字符串`, `${field}.${key} must be a string`));out[key]=String(item)}return out;
}
function mcpImportStringList(value,field){
  if(value==null)return [];
  if(!Array.isArray(value))throw new Error(lfT(`${field} 必须是 JSON 数组`, `${field} must be a JSON array`));
  return value.map((item,index)=>{if(typeof item!=='string')throw new Error(lfT(`${field}[${index}] 必须是字符串`, `${field}[${index}] must be a string`));return item});
}
function mcpImportedURL(value){
  const text=String(value||'').trim(),markdown=text.match(/^\[[^\]]+\]\((https?:\/\/[^)\s]+)\)$/i);return markdown?markdown[1]:text;
}
function mcpNormalizeImportedServer(raw,key=''){
  if(!mcpImportPlainObject(raw))throw new Error(lfT('MCP server 配置必须是 JSON 对象', 'The MCP server configuration must be a JSON object'));
  const nested=mcpImportPlainObject(raw.stdio)?raw.stdio:(mcpImportPlainObject(raw.http)?raw.http:{}),value={...raw,...nested};
  let transport=String(value.transport||value.type||'').trim().toLowerCase();
  if(['streamable-http','streamable_http','sse'].includes(transport))transport='http';
  if(!transport)transport=value.url?'http':'stdio';
  if(!['http','stdio'].includes(transport))throw new Error(lfT(`不支持的 MCP transport：${transport}`, `Unsupported MCP transport: ${transport}`));
  const id=String(value.id||key||'').trim(),name=String(value.name||id||'').trim();
  if(!id)throw new Error(lfT('mcp.json 中的 server 缺少标识', 'A server in mcp.json is missing its identifier'));
  const args=value.args==null?[]:value.args;if(!Array.isArray(args))throw new Error(lfT(`${id}.args 必须是数组`, `${id}.args must be an array`));
  const timeout=Number(value.timeoutSec??value.toolTimeoutSec??60);
  if(!Number.isFinite(timeout)||timeout<0||timeout>600)throw new Error(lfT(`${id}.timeoutSec 需在 0–600 之间`, `${id}.timeoutSec must be between 0 and 600`));
  const server={id,name:name||id,description:String(value.description||''),transport,timeoutSec:timeout,url:mcpImportedURL(value.url),authType:String(value.authType||''),headers:mcpImportStringMap(value.headers,'headers'),command:String(value.command||''),args:args.map(item=>String(item)),installScript:String(value.installScript||''),workingDirectory:String(value.workingDirectory??value.cwd??''),pathEntries:mcpImportStringList(value.pathEntries,'pathEntries'),environment:mcpImportStringMap(value.environment??value.env,'env')};
  if(transport==='http'&&!server.url)throw new Error(lfT(`${id} 缺少 HTTP URL`, `${id} is missing an HTTP URL`));
  if(transport==='stdio'&&!server.command)throw new Error(lfT(`${id} 缺少 command`, `${id} is missing a command`));
  return server;
}
function mcpImportCandidates(payload){
  if(!mcpImportPlainObject(payload)&&!Array.isArray(payload))throw new Error(lfT('mcp.json 顶层必须是对象或数组', 'The top level of mcp.json must be an object or an array'));
  const root=mcpImportPlainObject(payload)?(payload.mcpServers??payload.servers??payload):payload;
  if(Array.isArray(root)){if(!root.length)throw new Error(lfT('mcp.json 中没有 server', 'mcp.json contains no servers'));return root.map((item,index)=>mcpNormalizeImportedServer(item,item?.id||`server-${index+1}`))}
  if(!mcpImportPlainObject(root))throw new Error(lfT('mcpServers / servers 必须是对象或数组', 'mcpServers / servers must be an object or an array'));
  if(root.command||root.url||root.stdio||root.http)return [mcpNormalizeImportedServer(root,root.id||'mcp-server')];
  const entries=Object.entries(root).filter(([,item])=>mcpImportPlainObject(item));
  if(!entries.length)throw new Error(lfT('mcp.json 中没有可识别的 server', 'No recognizable servers found in mcp.json'));
  return entries.map(([key,item])=>mcpNormalizeImportedServer(item,key));
}
function mcpParseJSONText(raw){
  let text=String(raw||'').replace(/\u00a0/g,' ').trim();if(!text)throw new Error(lfT('请先粘贴 mcp.json 配置', 'Paste your mcp.json configuration first'));
  const fence=text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);if(fence)text=fence[1].trim();
  try{return JSON.parse(text)}catch{}
  const fragment=text.replace(/;\s*$/,'').replace(/,\s*$/,'');
  try{return JSON.parse(`{${fragment}}`)}catch{throw new Error(lfT('无法解析配置：请检查 JSON 引号、逗号和括号', 'Could not parse the configuration. Check the JSON quotes, commas and brackets.'))}
}
function mcpApplyImportedServer(server){
  const form=$('#customMcpForm');if(!form)return;
  if(!state.editingMCPId)form.elements.id.value=server.id;
  form.elements.name.value=server.name;form.elements.description.value=server.description;form.elements.transport.value=server.transport;form.elements.timeoutSecHttp.value=server.timeoutSec;form.elements.timeoutSecStdio.value=server.timeoutSec;form.elements.url.value=server.url;form.elements.authType.value=server.authType;form.elements.command.value=server.command;form.elements.args.value=server.args.join('\n');form.elements.installScript.value=server.installScript;form.elements.workingDirectory.value=server.workingDirectory;form.elements.pathEntries.value=server.pathEntries.join('\n');
  mcpRenderKV('headers',server.headers);mcpRenderKV('environment',server.environment);mcpSetTransport(server.transport);
}
async function importMCPJSONText(text){
  const candidates=mcpImportCandidates(mcpParseJSONText(text));let selected=candidates[0];
  if(candidates.length>1){
    const listing=candidates.map((item,index)=>lfT(`${index+1}. ${item.id}（${item.transport}）`,`${index+1}. ${item.id} (${item.transport})`)).join(lfT('；', '; '));
    const choice=await afPrompt({title:lfT('选择要导入的 MCP', 'Choose an MCP to import'),message:lfT(`粘贴内容包含 ${candidates.length} 个 server：${listing}`, `The pasted content contains ${candidates.length} servers: ${listing}`),label:lfT('输入序号或标识', 'Enter a number or identifier'),defaultValue:'1'});
    if(choice==null)return;
    const trimmed=choice.trim(),index=/^\d+$/.test(trimmed)?Number(trimmed)-1:-1;selected=index>=0?candidates[index]:candidates.find(item=>item.id===trimmed);
    if(!selected)throw new Error(lfT('没有找到指定的 MCP server', 'The specified MCP server was not found'));
  }
  mcpApplyImportedServer(selected);toast(lfT(`已从 mcp.json 填入 ${selected.name}`, `Filled in ${selected.name} from mcp.json`),'ok');
}
function openCustomMCPModal(item=null,{importConfig=false}={}){
  const revision=++mcpFormRevision;
  const form=$('#customMcpForm'),editing=Boolean(item?.id);state.editingMCPId=editing?item.id:'';form.reset();
  const jsonImport=$('#mcpJsonImport');if(jsonImport)jsonImport.open=importConfig;
  form.elements.scope.value=editing?item.scope:state.mcpScope;form.elements.id.value=editing?item.id:'';form.elements.name.value=editing?item.name||'':'';form.elements.transport.value=editing?item.transport||'http':'http';form.elements.description.value=editing?item.description||'':'';form.elements.authType.value=editing?item.authType||'':'';form.elements.timeoutSecHttp.value=editing?item.timeoutSec||60:60;form.elements.timeoutSecStdio.value=editing?item.timeoutSec||60:60;form.elements.url.value=editing?item.url||'':'';form.elements.command.value=editing?item.command||'':'';form.elements.args.value=editing?(item.args||[]).join('\n'):'';form.elements.installScript.value=editing?item.installScript||'':'';form.elements.workingDirectory.value=editing?item.workingDirectory||'':'';form.elements.pathEntries.value=editing?(item.pathEntries||[]).join('\n'):'';
  mcpRenderKV('environment',editing?item.environment||{}:{});mcpRenderKV('headers',editing?item.headers||{}:{});mcpSetTransport(form.elements.transport.value);mcpUpdateFileSummary(null,editing?item.fileRefs||[]:[]);
  form.elements.scope.disabled=editing;form.elements.id.disabled=editing;$('#customMcpTitle').textContent=editing?lfT('修改自定义 MCP', 'Edit custom MCP'):lfT('添加自定义 MCP', 'Add custom MCP');$('#customMcpSubmit').textContent=editing?lfT('保存修改', 'Save changes'):lfT('添加 MCP', 'Add MCP');
  $('#customMcpSubmit').disabled=false;
  const modal=$('#customMcpModal');
  modal.classList.add('open');
  const firstField=importConfig?$('#mcpJsonInput'):form.elements.name;
  setTimeout(()=>{if(revision===mcpFormRevision&&modal.classList.contains('open'))firstField?.focus()},0);
}
function mcpSetTransport(value){
  $$('[data-mcp-http]').forEach(el=>el.hidden=value!=='http');$$('[data-mcp-stdio]').forEach(el=>el.hidden=value!=='stdio');
  const form=$('#customMcpForm');if(!form)return;form.elements.url.required=value==='http';form.elements.command.required=value==='stdio';
}
function mcpEditor(kind){return $(kind==='headers'?'#mcpHeadersEditor':'#mcpEnvironmentEditor')}
function prepareMCPFormHints(){
  const form=$('#customMcpForm'),args=form?.elements?.args,cwd=form?.elements?.workingDirectory,advanced=form?.querySelector('[data-mcp-stdio] details.mcp-advanced');if(!form||!args||!cwd||!advanced)return;
  const localFile=$('#mcpJsonFile');
  if(localFile)localFile.onchange=async()=>{
    const revision=mcpFormRevision;
    const file=localFile.files[0];
    localFile.value='';
    if(!file)return;
    if(file.size>1024*1024)return toast(lfT('MCP 配置文件不能超过 1 MB。','The MCP configuration file must be 1 MB or smaller.'),'err');
    try{const text=await file.text();if(revision===mcpFormRevision&&$('#customMcpModal').classList.contains('open'))$('#mcpJsonInput').value=text}
    catch(error){toast(error.message,'err')}
  };
  const bearer=form.querySelector('[data-mcp-bearer]');
  if(bearer)bearer.onclick=()=>{
    form.elements.authType.value='';
    form.querySelector('[data-mcp-http] details.mcp-advanced').open=true;
    const editor=mcpEditor('headers');
    const existing=[...editor.querySelectorAll('[data-kv-key]')].find(el=>el.value.trim().toLowerCase()==='authorization');
    const value=existing?.parentElement.querySelector('[data-kv-value]')||mcpAddKVRow('headers','Authorization','Bearer ').querySelector('[data-kv-value]');
    value.focus();
    if(value.value==='******')value.select();
  };
  const addHelp=(label,title)=>{if(label?.querySelector('.field-help'))return;const help=document.createElement('span');help.className='field-help';help.tabIndex=0;help.textContent='?';help.title=title;help.setAttribute('aria-label',title);label.append(' ',help)};
  args.placeholder='server.py\n--stdio';addHelp(args.previousElementSibling,lfT('文件路径相对于上传内容根目录。例如上传根目录中有 server.py，这里填写 server.py。', 'File paths are relative to the root of the uploaded content. For example, if the upload root contains server.py, enter server.py here.'));
  const cwdLabel=cwd.previousElementSibling;cwd.placeholder=lfT('通常留空；例如 packages/my-mcp', 'Usually blank, for example packages/my-mcp');addHelp(cwdLabel,lfT('通常留空。上传 MCP 时相对于上传内容根目录，仅在入口程序依赖子目录作为当前目录时填写。', 'Usually leave blank. When uploading an MCP this is relative to the upload root; set it only if the entry program needs a subdirectory as its working directory.'));
  const envLabel=Array.from(advanced.children).find(el=>el.tagName==='LABEL'&&el.textContent.includes('Environment Variables'));if(!envLabel)return;
  advanced.insertBefore(cwdLabel,envLabel);advanced.insertBefore(cwd,envLabel);let hint=advanced.querySelector('[data-mcp-cwd-hint]');if(!hint){hint=document.createElement('div');hint.className='json-help';hint.dataset.mcpCwdHint='';hint.textContent=lfT('上传文件时默认以内容根目录启动；这里填写的目录也相对于该根目录。', 'Uploaded files start from the content root by default; a directory entered here is also relative to that root.');advanced.insertBefore(hint,envLabel)}
  if(!form.elements.pathEntries){const label=document.createElement('label');label.textContent=lfT('额外 PATH 目录 ', 'Extra PATH directories ');const small=document.createElement('small');small.textContent=lfT('每行一个，相对 $PREFIX', 'One per line, relative to $PREFIX');label.appendChild(small);const input=document.createElement('textarea');input.name='pathEntries';input.rows=3;input.placeholder=lfT('通常留空，例如 tools/bin', 'Usually blank, for example tools/bin');const help=document.createElement('div');help.className='json-help';help.textContent=lfT('npm、pip、Go、Cargo、Composer、Ruby 等常见目录已由平台自动加入 PATH；只有自定义安装目录才需要填写。', 'Common directories for npm, pip, Go, Cargo, Composer, Ruby and similar tools are added to PATH automatically; fill this in only for custom install directories.');advanced.insertBefore(label,envLabel);advanced.insertBefore(input,envLabel);advanced.insertBefore(help,envLabel)}
}
function mcpRenderKV(kind,values){const root=mcpEditor(kind);if(!root)return;root.innerHTML='';Object.entries(values||{}).forEach(([key,value])=>mcpAddKVRow(kind,key,value));}
function mcpAddKVRow(kind,key='',value=''){const root=mcpEditor(kind);if(!root)return;const row=document.createElement('div');row.className='kv-editor-row';row.innerHTML=`<input data-kv-key placeholder="KEY" value="${escapeHTML(key)}"><input data-kv-value ${kind==='headers'?'type="password" autocomplete="new-password"':''} placeholder="VALUE" value="${escapeHTML(value)}"><button type="button" class="button ghost small" data-mcp-kv-del>${lfT('删除', 'Delete')}</button>`;root.appendChild(row);return row;}
function mcpCollectKV(kind){const out={};mcpEditor(kind)?.querySelectorAll('.kv-editor-row').forEach(row=>{const key=row.querySelector('[data-kv-key]')?.value.trim()||'';if(key)out[key]=row.querySelector('[data-kv-value]')?.value||''});return out}
function mcpUpdateFileSummary(files,refs=[]){const count=files?.length||refs.length;const el=$('#mcpFileSummary');if(el)el.textContent=count?lfT(`${count} 个文件${files?.length?'待上传':'已保存'}`, `${count} file${count===1?'':'s'} ${files?.length?'pending upload':'saved'}`):lfT('未上传文件', 'No files uploaded');}
async function uploadMCPSelection(id,files){
  const body=new FormData();for(const file of files){body.append('files',file,file.name);body.append('paths',file.webkitRelativePath||file.name)}
  return api(`/api/mcp-servers/${encodeURIComponent(id)}/files`,{method:'POST',body});
}
async function saveCustomMCP(e){
  e.preventDefault();
  const form=e.currentTarget,button=$('#customMcpSubmit'),modal=$('#customMcpModal'),revision=mcpFormRevision;
  if(button.disabled)return;
  const editing=state.data.mcpServers.find(item=>item.id===state.editingMCPId);
  const scope=form.elements.scope.value,projectId=scope==='project'?state.projectFilter:'',transport=form.elements.transport.value;
  const folderFiles=$('#mcpFolderPick').files;
  const files=transport==='stdio'?Array.from(folderFiles.length?folderFiles:$('#mcpZipPick').files):[];
  const sameModal=()=>revision===mcpFormRevision&&modal.classList.contains('open');
  const server={id:form.elements.id.value.trim(),name:form.elements.name.value.trim(),description:form.elements.description.value.trim(),transport,timeoutSec:Number((transport==='http'?form.elements.timeoutSecHttp:form.elements.timeoutSecStdio).value||60)};
  if(transport==='http')Object.assign(server,{authType:form.elements.authType.value,url:form.elements.url.value.trim(),headers:mcpCollectKV('headers')});
  else Object.assign(server,{command:form.elements.command.value.trim(),args:lines(form.elements.args.value),installScript:form.elements.installScript.value,workingDirectory:form.elements.workingDirectory.value.trim(),pathEntries:lines(form.elements.pathEntries.value),environment:mcpCollectKV('environment')});
  if(editing?.authType==='credential'&&transport==='http'&&!server.authType&&!Object.keys(server.headers||{}).some(key=>key.toLowerCase()==='authorization')){
    Object.assign(server,{authType:editing.authType,credentialKind:editing.credentialKind});
  }
  button.disabled=true;
  button.textContent=editing?lfT('保存中…','Saving…'):lfT('添加中…','Adding…');
  let saved;
  try{
    if(editing){
      Object.assign(server,{id:editing.id,scope:editing.scope,projectId:editing.projectId||'',ownerUserId:editing.ownerUserId||0,marketId:'',iconUrl:''});
      saved=await api('/api/mcp-servers',{method:'PUT',body:JSON.stringify(server)});
    }else{
      saved=await api('/api/mcp-servers/custom',{method:'POST',body:JSON.stringify({server,scope,projectId})});
      if(sameModal())state.mcpScope=scope;
    }
    if(files.length)saved=(await uploadMCPSelection(saved.id,files))||saved;
    if(sameModal()){
      state.editingMCPId='';
      modal.classList.remove('open');
    }
    toast(editing?lfT('自定义 MCP 已更新','Custom MCP updated'):lfT('自定义 MCP 已添加','Custom MCP added'),'ok');
  }catch(err){
    if(saved&&sameModal()){
      state.editingMCPId=saved.id;
      form.elements.id.value=saved.id;
      form.elements.scope.disabled=form.elements.id.disabled=true;
      $('#customMcpTitle').textContent=lfT('修改自定义 MCP','Edit custom MCP');
    }
    toast(saved?lfT(`配置已保存。文件上传失败，请重试。${err.message}`,`Configuration saved. File upload failed. Try again. ${err.message}`):err.message,'err');
  }finally{
    if(revision===mcpFormRevision){
      button.disabled=false;
      button.textContent=state.editingMCPId?lfT('保存修改','Save changes'):lfT('添加 MCP','Add MCP');
    }
    if(saved){
      const index=state.data.mcpServers.findIndex(item=>item.id===saved.id);
      if(index>=0)state.data.mcpServers[index]=saved;
      else state.data.mcpServers.push(saved);
      renderMCPManagement();
      renderAgents();
    }
  }
}
function renderMCPManagement(){
  const grid=$('#mcpMarketGrid'),hint=$('#mcpScopeHint');if(!grid||!hint)return;
  state.mcpTab='installed';
  const personal=state.mcpScope==='personal';
  const importButton=$('#importMcpConfig');
  if(importButton){
    importButton.hidden=!(personal?(state.currentUser&&!state.currentUser.isGuest):state.projectFilter);
    importButton.textContent=lfT('导入 mcp.json','Import mcp.json');
    importButton.onclick=()=>openCustomMCPModal(null,{importConfig:true});
  }
  const scopeSelect=$('#mcpScopeSelect');if(scopeSelect&&scopeSelect.value!==state.mcpScope)scopeSelect.value=state.mcpScope;
  const project=currentProject(),installed=scopedMCPInstallations(),query=state.mcpQuery;
  const matchedInstalled=installed.filter(item=>mcpMatchesQuery(item,query));
  const installedCount=$('#mcpInstalledCount');
  if(installedCount)installedCount.textContent=String(matchedInstalled.length);
  const owner=personal?(userDisplay(state.currentUser)||lfT('当前用户','you')):(project?.name||lfT('未选择项目','no project selected'));
  hint.innerHTML=personal?`<b>${lfT('个人 MCP','Personal MCP')}</b><span data-i18n-data>${escapeHTML(lfT(`仅 ${owner} 可见。`,`Only visible to ${owner}.`))}</span>`:`<b>${lfT('项目 MCP','Project MCP')}</b><span data-i18n-data>${escapeHTML(lfT(`添加到「${owner}」，不会出现在其他项目中。`,`Added to "${owner}"; it won't appear in other projects.`))}</span>`;
  if(personal&&(!state.currentUser||state.currentUser.isGuest)){grid.innerHTML='<div class="mcp-market-empty"><b>'+lfT('登录后才能管理个人 MCP','Sign in to manage personal MCPs')+'</b><p>'+lfT('项目级 MCP 仍可在当前项目中管理。','Project MCPs can still be managed in the current project.')+'</p></div>';return}
  const pagedMCP=paginateList('mcp',matchedInstalled);
  const catalog=personal?'':mcpCatalogSuggestionsHTML(installed,query);
  const cards=pagedMCP.items.map(item=>{
    const id=escapeHTML(item.id),http=item.transport==='http';
    const test=http?`<button class="button ghost small" type="button" data-mcp-probe="${id}">${lfT('测试连接','Test connection')}</button>`:'';
    const debug=http?'<p class="mcp-probe-output" data-mcp-probe-result role="status"></p>':`<details class="mcp-stdio-help"><summary>${lfT('如何在沙箱里验证','Verify in a sandbox')}</summary><p>${lfT('绑定到角色或脚本后，在任务沙箱内运行：','Attach to a role or script and run this inside its sandbox:')} <code>agentflow mcp tools ${id}</code></p></details>`;
    return `<article class="mcp-market-card is-installed"><div class="mcp-card-head"><span class="mcp-card-logo">${mcpMarketLogo(item)}</span><div><h3 data-i18n-skip>${escapeHTML(item.name)}</h3><small${personal?'':' data-i18n-skip'}>${personal?lfT('个人专属', 'Personal only'):escapeHTML(project?.name||item.projectId)}</small></div><span class="mcp-installed-badge ${item.marketId?'is-market':'is-custom'}">${item.marketId?lfT('市场', 'Marketplace'):lfT('自定义', 'Custom')}</span></div><p${item.description?' data-i18n-skip':''}>${escapeHTML(item.description||lfT('暂无说明', 'No description'))}</p><div class="mcp-card-meta"><span>${mcpAuthSummary(item)}</span><span>${escapeHTML(item.transport||'stdio')}</span></div><div class="mcp-card-actions"><div class="mcp-action-buttons">${test}${item.marketId?'':`<button class="button ghost small" type="button" data-mcp-edit="${id}">${lfT('修改','Edit')}</button>`}<button class="button ghost small danger" type="button" data-mcp-remove="${id}">${lfT('移除','Remove')}</button></div></div>${debug}</article>`;
  }).join('');
  grid.innerHTML=catalog+(cards||(query?`<div class="mcp-market-empty"><b>${lfT('没有匹配的 MCP','No matching MCPs')}</b><p>${lfT('换个关键词试试。','Try a different keyword.')}</p></div>`:`<div class="mcp-market-empty"><b>${lfT('当前范围还没有 MCP','No MCPs in this scope yet')}</b><p>${lfT(`点击右上角「添加 MCP」，${personal?'创建个人专属配置':'为本项目接入工具'}。`,`Click "Add MCP" at the top right to ${personal?'create a personal configuration':'connect tools to this project'}.`)}</p></div>`));
  if(cards)grid.insertAdjacentHTML('beforeend',pagerHTML('mcp',pagedMCP));
  bindMCPLogoFallbacks(grid);
  grid.querySelectorAll('[data-mcp-install]').forEach(button=>button.onclick=()=>installMarketMCP(button.dataset.mcpInstall,button));
  grid.querySelectorAll('[data-mcp-edit]').forEach(button=>button.onclick=()=>openCustomMCPModal(state.data.mcpServers.find(item=>item.id===button.dataset.mcpEdit)));
  grid.querySelectorAll('[data-mcp-probe]').forEach(button=>button.onclick=()=>probeInstalledMCP(button.dataset.mcpProbe,button));
  grid.querySelectorAll('[data-mcp-remove]').forEach(button=>button.onclick=()=>removeInstalledMCP(button.dataset.mcpRemove,button));
  bindPager(grid);
}
async function removeInstalledMCP(id,button){
  if(!await afConfirm({title:lfT('移除 MCP 确认', 'Remove MCP'),message:lfT('移除后，引用这个 MCP 的角色将无法再调用它。确定移除？', 'Roles that reference this MCP will no longer be able to call it. Remove it?'),confirmText:lfT('确认移除', 'Remove'),isDanger:true}))return;
  button.disabled=true;
  try{await api(`/api/mcp-servers?id=${encodeURIComponent(id)}`,{method:'DELETE'});state.data.mcpServers=state.data.mcpServers.filter(item=>item.id!==id);renderMCPManagement();renderAgents();toast(lfT('MCP 已移除', 'MCP removed'),'ok')}catch(e){toast(e.message,'err');button.disabled=false}
}
