const renderSOPCatalogBase=renderSOPCatalog;
renderSOPCatalog=function(){renderSOPCatalogBase();const success=document.querySelector('.overview-metric.success span');if(success)success.textContent=lfT('成功完成的运行','Successful runs');const successSmall=document.querySelector('.overview-metric.success small');if(successSmall)successSmall.textContent=lfT('累计成功次数','Total successes')};
boot().catch(e=>{finishBootLoader();document.body.innerHTML=`<pre style="padding:30px">${lfT('启动失败：','Failed to start: ')}${escapeHTML(e.message)}</pre>`});
