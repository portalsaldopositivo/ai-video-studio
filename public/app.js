(async () => {
  const loginScreen=document.querySelector("#login-screen");
  const loginForm=document.querySelector("#login-form");
  const loginError=document.querySelector("#login-error");
  let authState={authenticated:false,configured:true};
  try {
    const response=await fetch("/api/auth/session",{headers:{accept:"application/json"},cache:"no-store"});
    authState=await response.json();
  } catch {}
  if(!authState.authenticated){
    document.body.classList.remove("authenticated");
    loginScreen.hidden=false;
    if(!authState.configured) loginError.textContent="A senha privada ainda não está configurada. Primeiro adiciona STUDIO_ACCESS_PASSWORD nos Secrets da Cloudflare.";
    loginForm.addEventListener("submit",async event=>{
      event.preventDefault();
      const button=loginForm.querySelector('[type="submit"]');
      button.disabled=true; loginError.textContent="";
      try {
        const response=await fetch("/api/auth/login",{method:"POST",headers:{"content-type":"application/json","accept":"application/json"},body:JSON.stringify({password:loginForm.elements.password.value})});
        const data=await response.json().catch(()=>({}));
        if(!response.ok) throw new Error(data.message||"Não foi possível iniciar sessão.");
        location.reload();
      } catch(error){loginError.textContent=error.message;}
      finally{button.disabled=false;}
    });
    return;
  }
  document.body.classList.add("authenticated");
  const $ = (s, root=document) => root.querySelector(s);
  const state = { projects: [], currentProject: null, series: [], currentSeries: null, characters: [], locations: [], episodes: [], scenes: [], currentEpisode: null, episodeCharacters: [], creatingEpisodeCharacter: false, activeMode: null, sourceView: "home", mediaItems: [], mediaFilter: "all", mediaTrash: false, pendingProjectTool: null };
  const status = $("#notice"), projectList = $("#project-list"), workspace = $("#project-workspace"), projectForm = $("#project-form"), seriesForm = $("#series-form");
  const views = [".hero",".mode-grid","#home-projects","#studio-page","#workspace-placeholder","#project-workspace","#series-workspace","#episode-workspace"];
  function notify(message,type="info"){status.querySelector("span").textContent=message;status.dataset.type=type;status.hidden=false;}
  function hideNotice(){status.hidden=true;}
  function escapeText(value){return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
  async function api(path,options={}){const response=await fetch(path,{...options,headers:{"accept":"application/json",...(options.body?{"content-type":"application/json"}:{}),...(options.headers||{})}});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||"Não foi possível concluir o pedido.");return data;}
  function modeName(mode){return mode==="hybrid"?"Híbrido":"Totalmente IA";}
  function parseJsonField(value,fallback){try{return typeof value==="string"?JSON.parse(value):value??fallback;}catch{return fallback;}}
  function hideAll(){views.forEach(s=>{const el=$(s);if(el)el.hidden=true;});}
  function showHome(){state.activeMode=null;state.currentProject=null;state.currentSeries=null;hideAll();$(".hero").hidden=false;$(".mode-grid").hidden=false;$("#home-projects").hidden=true;$("#workspace-placeholder").hidden=true;window.scrollTo({top:0,behavior:"smooth"});}
  function renderCards(target,items,source){if(!items.length){target.innerHTML='<div class="empty-state"><strong>Ainda não existem projetos nesta área</strong><p>Cria o primeiro para começar.</p></div>';return;}target.innerHTML=items.map(p=>'<article class="project-card"><div class="project-card-top"><span class="project-mode">'+modeName(p.mode)+'</span><span class="project-status">'+escapeText(p.status||"draft")+'</span></div><h3>'+escapeText(p.title)+'</h3><p>'+escapeText(p.description||"Sem descrição.")+'</p><button class="button button-secondary open-project" data-id="'+escapeText(p.id)+'">Abrir projeto →</button></article>').join("");target.querySelectorAll(".open-project").forEach(b=>b.addEventListener("click",()=>{state.sourceView=source;openProject(b.dataset.id);}));}
  async function deleteRecoverable(type,id,label){if(!confirm("Enviar "+label+" para a Lixeira? Poderás restaurar mais tarde."))return;try{await api("/api/"+type+"/"+encodeURIComponent(id),{method:"DELETE"});notify(label+" enviado para a Lixeira.","success");if(type==="characters")await loadCharacters();if(type==="locations")await loadLocations();if(type==="episodes")await loadEpisodes();if(type==="scenes")await loadScenes();}catch(e){notify(e.message,"error");}}
  async function loadTrash(){const d=await api("/api/trash");const items=d.items||[];$("#trash-list").innerHTML=items.length?items.map(x=>'<article class="record-card"><div class="record-card-heading"><strong>'+escapeText(x.title||"Sem título")+'</strong><button class="text-button restore-trash" data-type="'+escapeText(x.entity_type)+'" data-id="'+escapeText(x.id)+'">Restaurar</button></div><small>'+escapeText(({characters:"Personagem",locations:"Cenário",episodes:"Episódio",scenes:"Cena"})[x.entity_type]||x.entity_type)+' · '+escapeText(x.deleted_at||"")+'</small></article>').join(""):'<p class="mini-empty">A Lixeira está vazia.</p>';$("#trash-list").querySelectorAll(".restore-trash").forEach(b=>b.addEventListener("click",async()=>{try{await api("/api/trash/"+b.dataset.type+"/"+encodeURIComponent(b.dataset.id)+"/restore",{method:"POST"});await loadTrash();if(b.dataset.type==="characters")await loadCharacters();if(b.dataset.type==="locations")await loadLocations();if(b.dataset.type==="episodes")await loadEpisodes();if(b.dataset.type==="scenes")await loadScenes();notify("Elemento restaurado.","success");}catch(e){notify(e.message,"error");}}));}
  async function resetRecord(type,id,label){if(!confirm("Repor "+label+" ao estado inicial? O título e o número serão mantidos; o conteúdo e as associações serão limpos."))return;try{await api("/api/reset/"+type+"/"+encodeURIComponent(id),{method:"POST"});if(type==="episodes")await loadEpisodes();else await loadScenes();notify(label+" reposto ao estado inicial.","success");}catch(e){notify(e.message,"error");}}
  function renderProjects(){renderCards(projectList,state.projects.filter(p=>p.mode==="ai"||p.mode==="hybrid"),"home");}
  function renderModeProjects(){renderCards($("#mode-project-list"),state.projects.filter(p=>p.mode===state.activeMode),"studio");}
  function openStudio(mode){state.activeMode=mode;state.sourceView="studio";state.currentProject=null;state.currentSeries=null;hideAll();$("#studio-page").hidden=false;$("#studio-title").textContent=mode==="ai"?"Estúdio totalmente IA":"Estúdio híbrido";$("#studio-eyebrow").textContent=mode==="ai"?"CRIAÇÃO COM INTELIGÊNCIA ARTIFICIAL":"CRIAÇÃO E EDIÇÃO HÍBRIDA";$("#studio-description").textContent=mode==="ai"?"Cria séries e vídeos a partir de ideias e livros, com personagens, cenários, episódios, diálogos, vozes e música.":"Combina os teus próprios ficheiros com ferramentas de IA: imagens, vídeos, narração, música, legendas e montagem.";renderModeProjects();window.scrollTo({top:0,behavior:"smooth"});}
  async function loadProjects(){const d=await api("/api/projects");state.projects=d.projects||d.projetos||[];renderProjects();if(state.activeMode)renderModeProjects();}
  async function openProject(id){try{const d=await api("/api/projects/"+encodeURIComponent(id));state.currentProject=d.project;const p=d.project;hideAll();workspace.hidden=false;$("#workspace-title").textContent=p.title;$("#workspace-description").textContent=p.description||"Sem descrição.";$("#workspace-mode").textContent=modeName(p.mode);await loadSeries();workspace.scrollIntoView({behavior:"smooth",block:"start"});}catch(e){notify(e.message,"error");}}
  function focusProjectTool(tool){const targets={characters:"#character-list",locations:"#location-list",episodes:"#episode-list",scenes:"#episode-list",media:"#project-tool-media",production:"#project-tool-production"};if(tool==="trash"){$("#open-trash").click();return;}const target=$(targets[tool]||"#series-workspace");if(target)target.scrollIntoView({behavior:"smooth",block:"start"});if(tool==="scenes")notify("Escolhe um episódio na lista para abrir e gerir as respetivas cenas.","info");}
  async function openProjectTool(tool){if(!state.currentProject)return;state.pendingProjectTool=tool;if(!state.series.length){notify("Para abrir esta ferramenta, cria primeiro a série onde vais organizar personagens, cenários, episódios e cenas.","info");$("#series-dialog").showModal();return;}if(state.series.length===1){await openSeries(state.series[0].id);focusProjectTool(tool);state.pendingProjectTool=null;return;}notify("Escolhe a série onde queres abrir esta ferramenta.","info");$("#series-list").scrollIntoView({behavior:"smooth",block:"center"});}
  async function loadSeries(){if(!state.currentProject)return;const d=await api("/api/series?project_id="+encodeURIComponent(state.currentProject.id));state.series=d.series||[];const list=$("#series-list");if(!state.series.length){list.innerHTML='<div class="mini-empty">Ainda não existem séries neste projeto.</div>';return;}list.innerHTML=state.series.map(s=>'<button class="series-card series-open" data-id="'+escapeText(s.id)+'"><span><span class="project-mode">'+escapeText(s.genre||"Série")+'</span><strong>'+escapeText(s.title)+'</strong><small>'+escapeText(s.description||"Sem descrição.")+'</small></span><span class="series-arrow">›</span></button>').join("");list.querySelectorAll(".series-open").forEach(b=>b.addEventListener("click",async()=>{const tool=state.pendingProjectTool;await openSeries(b.dataset.id);if(tool){focusProjectTool(tool);state.pendingProjectTool=null;}}));}
  async function createProject(e){e.preventDefault();const f=new FormData(projectForm),payload={title:String(f.get("title")||"").trim(),description:String(f.get("description")||"").trim(),mode:String(f.get("mode")||"ai")};if(!payload.title)return notify("Escreve um nome para o projeto.","error");const btn=projectForm.querySelector('[type="submit"]');btn.disabled=true;try{const d=await api("/api/projects",{method:"POST",body:JSON.stringify(payload)});projectForm.reset();$("#project-dialog").close();await loadProjects();if(d.project?.id){state.sourceView=state.activeMode?"studio":"home";await openProject(d.project.id);}notify("Projeto criado e guardado na base de dados.","success");}catch(e){notify(e.message,"error");}finally{btn.disabled=false;}}
  async function createSeries(e){e.preventDefault();if(!state.currentProject)return;const f=new FormData(seriesForm),payload={project_id:state.currentProject.id,title:String(f.get("title")||"").trim(),genre:String(f.get("genre")||"").trim(),description:String(f.get("description")||"").trim(),style:String(f.get("style")||"").trim()};if(!payload.title)return notify("Escreve um nome para a série.","error");try{await api("/api/series",{method:"POST",body:JSON.stringify(payload)});seriesForm.reset();$("#series-dialog").close();await loadSeries();notify("Série guardada com sucesso.","success");}catch(e){notify(e.message,"error");}}
  async function openSeries(id){try{const d=await api("/api/series/"+encodeURIComponent(id));state.currentSeries=d.series;hideAll();$("#series-workspace").hidden=false;$("#series-workspace-title").textContent=d.series.title;$("#series-workspace-description").textContent=d.series.description||"Gere aqui as personagens, cenários e episódios desta série.";await Promise.all([loadCharacters(),loadLocations(),loadEpisodes()]);await loadMedia().catch(e=>{$("#media-list").innerHTML='<p class="mini-empty">Biblioteca indisponível: '+escapeText(e.message)+'</p>';});await loadProduction();await loadTimelines();$("#series-workspace").scrollIntoView({behavior:"smooth",block:"start"});}catch(e){notify(e.message,"error");}}

  function mediaOwnerOptions(){
    const type=$("#media-owner-type").value, select=$("#media-owner-id");
    let items=[];
    if(type==="project")items=[{id:state.currentProject.id,name:state.currentProject.title}];
    if(type==="series")items=[{id:state.currentSeries.id,name:state.currentSeries.title}];
    if(type==="character")items=state.characters.map(x=>({id:x.id,name:x.name}));
    if(type==="location")items=state.locations.map(x=>({id:x.id,name:x.name}));
    if(type==="episode")items=state.episodes.map(x=>({id:x.id,name:"E"+x.episode_number+" — "+x.title}));
    if(type==="scene")items=state.mediaScenes||[];
    select.innerHTML=items.map(x=>'<option value="'+escapeText(x.id)+'">'+escapeText(x.name)+'</option>').join("")||'<option value="">Não existem destinos disponíveis</option>';
  }
  async function loadMedia(){
    if(!state.currentProject||!state.currentSeries)return;
    const owner=$("#media-owner-type");if(!owner.dataset.ready){owner.dataset.ready="1";owner.addEventListener("change",mediaOwnerOptions);}
    const scenes=await Promise.all(state.episodes.map(async ep=>{const d=await api("/api/scenes?episode_id="+encodeURIComponent(ep.id));return (d.scenes||[]).map(x=>({id:x.id,name:"E"+ep.episode_number+" · Cena "+x.scene_number+" — "+(x.title||"Sem título")}));}));
    state.mediaScenes=scenes.flat();mediaOwnerOptions();
    const d=await api("/api/media?project_id="+encodeURIComponent(state.currentProject.id));
    state.mediaItems=d.media||[];state.mediaTrash=false;renderMedia();
  }
  function mediaCard(item,trash=false){
    const url="/api/media/"+encodeURIComponent(item.id)+"/file",kind=item.asset_type;
    let preview=trash?'<div class="audio-preview">♻<small>Ficheiro na lixeira</small></div>':kind==="image"?'<img loading="lazy" src="'+url+'" alt="'+escapeText(item.file_name)+'">':kind==="video"?'<video controls preload="metadata" src="'+url+'"></video>': '<div class="audio-preview">♫<audio controls preload="metadata" src="'+url+'"></audio></div>';
    const size=(item.file_size/1024/1024).toFixed(2)+" MB";
    const ownerLabel=({project:"Projeto",series:"Série",character:"Personagem",location:"Cenário",episode:"Episódio",scene:"Cena"})[item.owner_type]||item.owner_type;
    const actions=trash?'<button class="text-button restore-media" data-id="'+item.id+'">Restaurar</button>':'<button class="text-button attach-media" data-id="'+item.id+'">Associar ao destino selecionado</button> <button class="text-button replace-media" data-id="'+item.id+'">Substituir</button> <button class="text-button delete-media" data-id="'+item.id+'">Apagar</button>';
    return '<article class="media-card"><div class="media-preview">'+preview+'</div><div class="media-card-body"><strong title="'+escapeText(item.file_name)+'">'+escapeText(item.file_name)+'</strong><small>'+kind.toUpperCase()+' · '+size+'</small><small>'+ownerLabel+' · '+(item.attachment_count||1)+' associação(ões)</small><div class="media-card-actions">'+actions+'</div></div></article>';
  }
  function renderMedia(){
    const list=$("#media-list"),items=state.mediaItems.filter(x=>state.mediaFilter==="all"||x.asset_type===state.mediaFilter);
    list.innerHTML=items.length?items.map(x=>mediaCard(x,state.mediaTrash)).join(""):'<p class="mini-empty">'+(state.mediaTrash?"A Lixeira de mídia está vazia.":"Ainda não existem ficheiros nesta biblioteca.")+'</p>';
    list.querySelectorAll(".attach-media").forEach(b=>b.addEventListener("click",async()=>{const ownerType=$("#media-owner-type").value,ownerId=$("#media-owner-id").value;if(!ownerId)return notify("Escolhe primeiro o destino onde queres reutilizar este ficheiro.","error");try{await api("/api/media/"+encodeURIComponent(b.dataset.id)+"/attach",{method:"POST",body:JSON.stringify({owner_type:ownerType,owner_id:ownerId})});await refreshMediaView();notify("Ficheiro associado ao destino selecionado.","success");}catch(e){notify(e.message,"error");}}));
    list.querySelectorAll(".delete-media").forEach(b=>b.addEventListener("click",async()=>{if(!confirm("Enviar este ficheiro para a Lixeira? Poderás restaurá-lo."))return;try{await api("/api/media/"+encodeURIComponent(b.dataset.id),{method:"DELETE"});await loadMedia();notify("Ficheiro enviado para a Lixeira.","success");}catch(e){notify(e.message,"error");}}));
    list.querySelectorAll(".restore-media").forEach(b=>b.addEventListener("click",async()=>{try{await api("/api/media/"+encodeURIComponent(b.dataset.id)+"/restore",{method:"POST"});await loadMedia();notify("Ficheiro restaurado.","success");}catch(e){notify(e.message,"error");}}));
    list.querySelectorAll(".replace-media").forEach(b=>b.addEventListener("click",()=>{const input=document.createElement("input");input.type="file";input.accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,audio/mpeg,audio/mp4,audio/wav,audio/x-wav,audio/ogg,audio/webm";input.onchange=async()=>{const file=input.files?.[0];if(!file)return;const form=new FormData();form.append("file",file);try{const r=await fetch("/api/media/"+encodeURIComponent(b.dataset.id)+"/replace",{method:"POST",body:form});const data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data.message||"Não foi possível substituir.");await loadMedia();notify("Ficheiro substituído.","success");}catch(e){notify(e.message,"error");}};input.click();}));
  }
  async function refreshMediaView(){
    if(state.mediaTrash){const d=await api("/api/media/trash?project_id="+encodeURIComponent(state.currentProject.id));state.mediaItems=d.media||[];}
    else{const d=await api("/api/media?project_id="+encodeURIComponent(state.currentProject.id));state.mediaItems=d.media||[];}
    renderMedia();
  }
  async function uploadMedia(){
    const files=[...$("#media-files").files];if(!files.length)return notify("Escolhe pelo menos um ficheiro antes de carregar em Enviar.","error");
    const type=$("#media-owner-type").value,ownerId=$("#media-owner-id").value;
    if(!ownerId)return notify("Escolhe o destino do ficheiro.","error");
    const button=$("#upload-media");button.disabled=true;
    try{
      for(let i=0;i<files.length;i++){
        const file=files[i];if(file.size>25*1024*1024)throw new Error(file.name+" ultrapassa o limite de 25 MB.");
        notify("A enviar "+(i+1)+"/"+files.length+": "+file.name+"…","info");
        const form=new FormData();form.append("file",file);form.append("project_id",state.currentProject.id);form.append("owner_type",type);form.append("owner_id",ownerId);
        const response=await fetch("/api/media/upload",{method:"POST",body:form,credentials:"same-origin"});const data=await response.json().catch(()=>({}));
        if(!response.ok)throw new Error(data.message||"Falha ao enviar "+file.name+".");
      }
      $("#media-files").value="";await loadMedia();notify(files.length+" ficheiro(s) enviado(s) para a Biblioteca de Mídia.","success");
    }catch(e){await loadMedia().catch(()=>{});notify(e.message,"error");}
    finally{button.disabled=false;}
  }


  const productionStatusLabel=s=>({draft:"Rascunho",waiting_provider:"À espera de fornecedor",queued:"Na fila",starting:"A iniciar",processing:"Em processamento",completed:"Concluído",failed:"Falhou",cancelled:"Cancelado"}[s]||s);
  const productionDate=s=>s?new Date(s).toLocaleString():"—";
  async function loadProduction(){
    if(!state.currentProject)return;
    $("#production-mode-label").textContent=modeName(state.currentProject.mode);
    $("#ai-adapt-panel").hidden=state.currentProject.mode!=="ai";
    const [p,j,i,c]=await Promise.all([
      api("/api/production/providers"),
      api("/api/production/jobs?project_id="+encodeURIComponent(state.currentProject.id)),
      api("/api/production/imports?project_id="+encodeURIComponent(state.currentProject.id)),
      api("/api/production/checkpoints?project_id="+encodeURIComponent(state.currentProject.id))
    ]);
    $("#provider-replicate").textContent=p.providers?.replicate?.configured?"Ligado":"Não configurado";
    $("#provider-fal").textContent=p.providers?.fal?.configured?"Ligado":"Não configurado";
    $("#production-provider").querySelectorAll('option[value="cloudflare"],option[value="replicate"],option[value="fal"]').forEach(o=>{const key=o.value;const label=key==="cloudflare"?"Cloudflare AI — vídeo/imagem":key==="fal"?"fal.ai":"Replicate";o.disabled=false;o.textContent=label+(key==="cloudflare"?(p.providers?.[key]?.configured?" — binding ligado (ver faturação)":" — binding indisponível"):(p.providers?.[key]?.configured?" — disponível":" — ainda não configurado"));});
    $("#batch-provider").querySelectorAll('option[value="cloudflare"],option[value="replicate"],option[value="fal"]').forEach(o=>{const key=o.value;const label=key==="cloudflare"?"Cloudflare AI — vídeo/imagem":key==="fal"?"fal.ai":"Replicate";o.disabled=false;o.textContent=label+(key==="cloudflare"?(p.providers?.[key]?.configured?" — binding ligado (ver faturação)":" — binding indisponível"):(p.providers?.[key]?.configured?" — disponível":" — ainda não configurado"));});
    $("#production-episode").innerHTML='<option value="">Projeto/série inteira</option>'+state.episodes.map(x=>'<option value="'+escapeText(x.id)+'">E'+escapeText(x.episode_number)+' — '+escapeText(x.title)+'</option>').join("");
    refreshBatchEpisodeOptions();
    renderProductionJobs(j.jobs||[]);
    renderProductionImports(i.imports||[]);
    renderProductionCheckpoints(c.checkpoints||[]);
  }
  function renderProductionJobs(items){
    $("#production-job-count").textContent=items.length+" trabalho(s)";
    $("#production-job-list").innerHTML=items.length?items.map(x=>'<article class="production-job-card"><div class="production-job-top"><strong>'+escapeText(({video:"Vídeo",image:"Imagem",voice:"Voz/narração",music:"Música",storyboard:"Storyboard",assembly:"Montagem"})[x.job_type]||x.job_type)+'</strong><span class="job-status job-'+escapeText(x.status)+'">'+escapeText(productionStatusLabel(x.status))+'</span></div><p>'+escapeText(x.prompt||"Plano de montagem")+'</p><small>'+escapeText(x.provider||"Sem fornecedor")+(x.model?" · "+escapeText(x.model):"")+' · '+productionDate(x.created_at)+'</small><div class="job-progress"><span style="width:'+Math.max(0,Math.min(100,Number(x.progress)||0))+'%"></span></div><div class="production-job-actions"><button type="button" class="text-button job-refresh" data-id="'+escapeText(x.id)+'">Atualizar estado</button><button type="button" class="text-button job-resume" data-id="'+escapeText(x.id)+'">Retomar/verificar</button><button type="button" class="text-button job-cancel" data-id="'+escapeText(x.id)+'">Cancelar</button>'+(x.asset_id?'<a class="text-button" href="/api/media/'+escapeText(x.asset_id)+'/file" target="_blank" rel="noopener">Abrir ficheiro guardado</a>':x.result_url?'<a class="text-button" href="'+escapeText(x.result_url)+'" target="_blank" rel="noopener">Abrir resultado temporário</a>':"")+'</div>'+(x.error_message?'<small class="job-error">'+escapeText(x.error_message)+'</small>':"")+'</article>').join(""):'<p class="mini-empty">Ainda não existem trabalhos de produção neste projeto.</p>';
    $("#production-job-list").querySelectorAll(".job-refresh,.job-resume,.job-cancel").forEach(b=>b.addEventListener("click",async()=>{const action=b.classList.contains("job-refresh")?"refresh":b.classList.contains("job-resume")?"resume":"cancel";try{await api("/api/production/jobs/"+encodeURIComponent(b.dataset.id)+"/"+action,{method:"POST"});await loadProduction();notify(action==="cancel"?"Trabalho cancelado.":"Estado do trabalho atualizado.","success");}catch(e){notify(e.message,"error");}}));
  }
  function renderProductionImports(items){
    $("#production-import-list").innerHTML=items.length?items.map(x=>'<div class="compact-item"><span><strong>'+escapeText(x.file_name)+'</strong><small>'+Number(x.characters||0).toLocaleString()+' caracteres · '+productionDate(x.created_at)+'</small></span><button type="button" class="text-button delete-import" data-id="'+escapeText(x.id)+'">Apagar</button></div>').join(""):'<p class="mini-empty">Ainda não há documentos importados.</p>';
    $("#production-import-list").querySelectorAll(".delete-import").forEach(b=>b.addEventListener("click",async()=>{if(!confirm("Apagar este documento importado?"))return;try{await api("/api/production/imports/"+encodeURIComponent(b.dataset.id),{method:"DELETE"});await loadProduction();notify("Documento removido.","success");}catch(e){notify(e.message,"error");}}));
  }
  function renderProductionCheckpoints(items){
    $("#production-checkpoint-list").innerHTML=items.length?items.map(x=>'<div class="compact-item"><span><strong>'+escapeText(x.checkpoint_name)+'</strong><small>'+productionDate(x.created_at)+'</small></span><span class="field-hint">Guardado</span></div>').join(""):'<p class="mini-empty">Ainda não há checkpoints guardados.</p>';
  }
  async function submitProductionBatch(e){
    e.preventDefault();
    if(!state.currentProject||!state.currentSeries)return notify("Abre primeiro uma série do projeto.","error");
    const form=e.currentTarget,episodeId=$("#batch-episode").value,provider=$("#batch-provider").value;
    const types=[...form.querySelectorAll('input[name="types"]:checked')].map(x=>x.value);
    if(!episodeId)return notify("Escolhe o episódio que queres produzir.","error");
    if(!types.length)return notify("Seleciona pelo menos um tipo de conteúdo.","error");
    const button=form.querySelector('[type="submit"]'),status=$("#production-batch-status");
    button.disabled=true;status.textContent="A preparar os pedidos de produção para todas as cenas…";
    try{
      const result=await api("/api/production/batch",{method:"POST",body:JSON.stringify({project_id:state.currentProject.id,episode_id:episodeId,provider,types})});
      status.textContent=result.message+" "+result.count+" trabalho(s) criado(s) para "+result.scenes+" cena(s).";
      await loadProduction();notify("Produção automática iniciada. Consulta os estados na fila de produção.","success");
    }catch(error){status.textContent=error.message;notify(error.message,"error");}
    finally{button.disabled=false;}
  }
  function refreshBatchEpisodeOptions(){
    const select=$("#batch-episode");if(!select)return;
    const previous=select.value;
    select.innerHTML='<option value="">Escolhe um episódio</option>'+state.episodes.map(x=>'<option value="'+escapeText(x.id)+'">E'+escapeText(x.episode_number)+' — '+escapeText(x.title)+'</option>').join("");
    if(state.episodes.some(x=>x.id===previous))select.value=previous;
  }
  async function submitProductionJob(e){
    e.preventDefault();const form=e.currentTarget,fd=new FormData(form),type=String(fd.get("job_type")),provider=String(fd.get("provider")||""),episode=String(fd.get("episode_id")||""),prompt=String(fd.get("prompt")||"").trim();
    if(type!=="assembly"&&!prompt)return notify("Escreve a descrição do que pretendes produzir.","error");
    const button=form.querySelector('[type="submit"]');button.disabled=true;
    try{const d=await api("/api/production/jobs",{method:"POST",body:JSON.stringify({project_id:state.currentProject.id,series_id:state.currentSeries?.id||null,episode_id:episode||null,mode:state.currentProject.mode,job_type:type,provider:type==="assembly"||type==="storyboard"?"":provider,prompt,input:{prompt,mode:state.currentProject.mode,episode_id:episode||null}})});form.reset();await loadProduction();notify(d.message||"Trabalho guardado.","success");}
    catch(err){notify(err.message,"error");}finally{button.disabled=false;}
  }
  async function saveProductionImport(){
    const file=$("#production-import-file").files?.[0],textValue=$("#production-import-text").value.trim();
    if(!file&&!textValue)return notify("Escolhe um ficheiro TXT/MD ou cola o texto do documento.","error");
    try{let content=textValue,name="Texto colado",type="text/plain";if(file){if(file.size>2*1024*1024)throw new Error("O ficheiro de texto não pode ultrapassar 2 MB.");content=await file.text();name=file.name;type=file.type||"text/plain";if(!content.trim())throw new Error("O documento está vazio ou não contém texto legível.");}
      await api("/api/production/imports",{method:"POST",body:JSON.stringify({project_id:state.currentProject.id,series_id:state.currentSeries?.id||null,file_name:name,file_type:type,content_text:content,metadata:{source:"studio_import"}})});
      $("#production-import-file").value="";$("#production-import-text").value="";await loadProduction();notify("Documento guardado no projeto. Já pode ser usado como referência para o guião.","success");
    }catch(e){notify(e.message,"error");}
  }
  async function saveProductionCheckpoint(){
    const name=$("#checkpoint-name").value.trim();if(!name)return notify("Dá um nome ao checkpoint.","error");
    try{await api("/api/production/checkpoints",{method:"POST",body:JSON.stringify({project_id:state.currentProject.id,series_id:state.currentSeries?.id||null,episode_id:state.currentEpisode?.id||null,checkpoint_name:name,state:{mode:state.currentProject.mode,project_id:state.currentProject.id,series_id:state.currentSeries?.id||null,episode_id:state.currentEpisode?.id||null,episodes:state.episodes.map(x=>x.id),saved_at:new Date().toISOString()}})});$("#checkpoint-name").value="";await loadProduction();notify("Checkpoint guardado. Os dados de origem continuam preservados.","success");}
    catch(e){notify(e.message,"error");}
  }


  let timelineState={id:null,title:"",clips:[]};
  function renderTimeline(){
    const box=$("#timeline-clips");
    box.innerHTML=timelineState.clips.length?timelineState.clips.map((x,i)=>'<div class="timeline-clip"><span><strong>'+escapeText(x.track.toUpperCase())+' · '+escapeText(x.file_name)+'</strong><small>Início '+Number(x.start).toFixed(1)+'s · Duração '+Number(x.duration).toFixed(1)+'s</small></span><button type="button" class="text-button timeline-remove" data-index="'+i+'">Retirar</button></div>').join(""):'<p class="mini-empty">Ainda não há elementos na montagem.</p>';
    box.querySelectorAll(".timeline-remove").forEach(b=>b.addEventListener("click",()=>{timelineState.clips.splice(Number(b.dataset.index),1);renderTimeline();}));
  }
  async function loadTimelines(){
    const panel=$("#hybrid-timeline-panel");panel.hidden=state.currentProject?.mode!=="hybrid";if(panel.hidden)return;
    const items=state.mediaItems||[];
    $("#timeline-asset").innerHTML='<option value="">Escolhe um ficheiro</option>'+items.map(x=>'<option value="'+escapeText(x.id)+'">'+escapeText(x.file_name)+' ('+escapeText(x.asset_type)+')</option>').join("");
    const d=await api("/api/production/timelines?project_id="+encodeURIComponent(state.currentProject.id));
    $("#timeline-saved-list").innerHTML=(d.timelines||[]).map(x=>'<div class="compact-item"><span><strong>'+escapeText(x.title)+'</strong><small>'+(x.clips||[]).length+' elemento(s) · '+productionDate(x.updated_at)+'</small></span><button type="button" class="text-button timeline-open" data-id="'+escapeText(x.id)+'">Abrir</button></div>').join("")||'<p class="mini-empty">Ainda não há montagens guardadas.</p>';
    $("#timeline-saved-list").querySelectorAll(".timeline-open").forEach(b=>b.addEventListener("click",()=>openTimeline(b.dataset.id)));
  }
  async function openTimeline(id){
    try{const d=await api("/api/production/timelines?project_id="+encodeURIComponent(state.currentProject.id));const t=(d.timelines||[]).find(x=>x.id===id);if(!t)return;timelineState={id:t.id,title:t.title,clips:t.clips||[]};$("#timeline-title").value=t.title;renderTimeline();notify("Montagem carregada.","success");}
    catch(e){notify(e.message,"error");}
  }
  function addTimelineClip(){
    const assetId=$("#timeline-asset").value,asset=state.mediaItems.find(x=>x.id===assetId);
    if(!asset)return notify("Escolhe primeiro um ficheiro da Biblioteca de Mídia.","error");
    const start=Number($("#timeline-start").value),duration=Number($("#timeline-duration").value);
    if(!Number.isFinite(start)||start<0||!Number.isFinite(duration)||duration<=0)return notify("Indica um início e uma duração válidos.","error");
    timelineState.clips.push({asset_id:asset.id,file_name:asset.file_name,asset_type:asset.asset_type,track:$("#timeline-track").value,start,duration});
    renderTimeline();
  }
  async function saveTimeline(){
    const title=$("#timeline-title").value.trim();if(!title)return notify("Dá um nome à montagem.","error");
    try{const d=await api("/api/production/timelines",{method:"POST",body:JSON.stringify({id:timelineState.id||undefined,project_id:state.currentProject.id,series_id:state.currentSeries?.id||null,title,clips:timelineState.clips,settings:{fps:30,canvas:"1920x1080"}})});timelineState.id=d.timeline.id;timelineState.title=title;await loadTimelines();notify("Montagem guardada com sucesso. Ainda não foi renderizada/exportada.","success");}
    catch(e){notify(e.message,"error");}
  }

  async function loadCharacters(){const d=await api("/api/characters?series_id="+encodeURIComponent(state.currentSeries.id));state.characters=d.characters||[];$("#character-list").innerHTML=state.characters.length?state.characters.map(x=>'<article class="record-card"><div class="record-card-heading"><strong>'+escapeText(x.name)+'</strong><span><button type="button" class="text-button edit-character" data-id="'+escapeText(x.id)+'">Editar</button> <button type="button" class="text-button delete-character" data-id="'+escapeText(x.id)+'">Apagar</button></span></div><p>'+escapeText(x.appearance||x.personality||"Sem descrição.")+'</p><small>'+escapeText(parseJsonField(x.reference_assets,[]).length)+' referência(s) visual(is)</small></article>').join(""):'<p class="mini-empty">Ainda não existem personagens.</p>';$("#character-list").querySelectorAll(".delete-character").forEach(b=>b.addEventListener("click",()=>deleteRecoverable("characters",b.dataset.id,"esta personagem")));$("#character-list").querySelectorAll(".edit-character").forEach(b=>b.addEventListener("click",()=>editCharacter(b.dataset.id)));}
  function editCharacter(id){const x=state.characters.find(item=>item.id===id);if(!x)return;const f=$("#character-form");f.dataset.editId=id;f.elements.name.value=x.name||"";f.elements.appearance.value=x.appearance||"";f.elements.personality.value=x.personality||"";const voice=parseJsonField(x.voice_profile,{});f.elements.voice_profile.value=voice.description||"";f.elements.reference_assets.value=parseJsonField(x.reference_assets,[]).join("\n");$("#character-dialog h2").textContent="Editar personagem";f.querySelector('[type="submit"]').textContent="Guardar alterações";$("#character-dialog").showModal();}
  async function loadLocations(){const d=await api("/api/locations?series_id="+encodeURIComponent(state.currentSeries.id));state.locations=d.locations||[];$("#location-list").innerHTML=state.locations.length?state.locations.map(x=>'<article class="record-card"><div class="record-card-heading"><strong>'+escapeText(x.name)+'</strong><span><button type="button" class="text-button edit-location" data-id="'+escapeText(x.id)+'">Editar</button> <button type="button" class="text-button delete-location" data-id="'+escapeText(x.id)+'">Apagar</button></span></div><p>'+escapeText(x.description||"Sem descrição.")+'</p><small>'+escapeText(x.visual_style||"Estilo visual não definido.")+'</small><small>'+escapeText(parseJsonField(x.reference_assets,[]).length)+' referência(s) visual(is)</small></article>').join(""):'<p class="mini-empty">Ainda não existem cenários.</p>';$("#location-list").querySelectorAll(".delete-location").forEach(b=>b.addEventListener("click",()=>deleteRecoverable("locations",b.dataset.id,"este cenário")));$("#location-list").querySelectorAll(".edit-location").forEach(b=>b.addEventListener("click",()=>editLocation(b.dataset.id)));}
  function editLocation(id){const x=state.locations.find(item=>item.id===id);if(!x)return;const f=$("#location-form");f.dataset.editId=id;f.elements.name.value=x.name||"";f.elements.description.value=x.description||"";f.elements.visual_style.value=x.visual_style||"";f.elements.reference_assets.value=parseJsonField(x.reference_assets,[]).join("\n");$("#location-dialog h2").textContent="Editar cenário";f.querySelector('[type="submit"]').textContent="Guardar alterações";$("#location-dialog").showModal();}
  async function loadEpisodes(){const d=await api("/api/episodes?series_id="+encodeURIComponent(state.currentSeries.id));state.episodes=d.episodes||[];$("#episode-list").innerHTML=state.episodes.length?state.episodes.map(x=>'<article class="record-card episode-card"><div class="record-card-heading"><span class="project-mode">EPISÓDIO '+escapeText(x.episode_number)+'</span><span><button type="button" class="text-button edit-episode" data-id="'+escapeText(x.id)+'">Editar</button> <button type="button" class="text-button reset-episode" data-id="'+escapeText(x.id)+'">Repor</button> <button type="button" class="text-button delete-episode" data-id="'+escapeText(x.id)+'">Apagar</button></span></div><strong>'+escapeText(x.title)+'</strong><p>'+escapeText(x.synopsis||"Sem sinopse.")+'</p><small>'+escapeText(x.status||"draft")+'</small><button type="button" class="button button-secondary open-episode" data-id="'+escapeText(x.id)+'">Gerir cenas →</button></article>').join(""):'<p class="mini-empty">Ainda não existem episódios.</p>';$("#episode-list").querySelectorAll(".delete-episode").forEach(b=>b.addEventListener("click",()=>deleteRecoverable("episodes",b.dataset.id,"este episódio")));$("#episode-list").querySelectorAll(".reset-episode").forEach(b=>b.addEventListener("click",()=>resetRecord("episodes",b.dataset.id,"o episódio")));$("#episode-list").querySelectorAll(".edit-episode").forEach(b=>b.addEventListener("click",()=>editEpisode(b.dataset.id)));$("#episode-list").querySelectorAll(".open-episode").forEach(b=>b.addEventListener("click",()=>openEpisode(b.dataset.id)));}
  function editEpisode(id){const x=state.episodes.find(item=>item.id===id);if(!x)return;const form=$("#episode-form");form.dataset.editId=id;form.elements.episode_number.value=x.episode_number;form.elements.title.value=x.title||"";form.elements.synopsis.value=x.synopsis||"";$("#episode-dialog h2").textContent="Editar episódio";form.querySelector('[type="submit"]').textContent="Guardar alterações";$("#episode-dialog").showModal();}
  async function openEpisode(id){try{const d=await api("/api/episodes/"+encodeURIComponent(id));state.currentEpisode=d.episode;hideAll();$("#episode-workspace").hidden=false;$("#episode-workspace-title").textContent=d.episode.title;$("#episode-workspace-description").textContent=d.episode.synopsis||"Organiza as cenas, diálogos, imagem e som deste episódio.";await loadEpisodeCharacters();await Promise.all([loadEpisodeLocations(),loadScenes()]);$("#episode-workspace").scrollIntoView({behavior:"smooth",block:"start"});}catch(e){notify(e.message,"error");}}
  async function loadEpisodeCharacters(){if(!state.currentEpisode)return;const [assigned,available]=await Promise.all([api("/api/episode-characters?episode_id="+encodeURIComponent(state.currentEpisode.id)),api("/api/characters?series_id="+encodeURIComponent(state.currentSeries.id))]);state.episodeCharacters=assigned.episode_characters||[];state.characters=available.characters||[];const chosen=new Set(state.episodeCharacters.map(x=>x.character_id));$("#episode-character-select").innerHTML='<option value="">Escolhe uma personagem da série</option>'+state.characters.filter(x=>!chosen.has(x.id)).map(x=>'<option value="'+escapeText(x.id)+'">'+escapeText(x.name)+'</option>').join("");$("#add-episode-character").disabled=!state.characters.some(x=>!chosen.has(x.id));$("#episode-character-list").innerHTML=state.episodeCharacters.length?state.episodeCharacters.map(x=>'<article class="record-card"><div class="record-card-heading"><strong>'+escapeText(x.name)+'</strong><button type="button" class="text-button remove-episode-character" data-id="'+escapeText(x.id)+'">Retirar deste episódio</button></div><p>'+escapeText(x.appearance||"Aparência não definida.")+'</p><small>Personalidade: '+escapeText(x.personality||"Não definida")+'</small><small>Voz: '+escapeText(parseJsonField(x.voice_profile,{}).description||"Não definida")+'</small></article>').join(""):'<p class="mini-empty">Ainda não foram escolhidas personagens para este episódio.</p>';$("#episode-character-list").querySelectorAll(".remove-episode-character").forEach(button=>button.addEventListener("click",async()=>{try{await api("/api/episode-characters/"+encodeURIComponent(button.dataset.id),{method:"DELETE"});await loadEpisodeCharacters();notify("Personagem retirada deste episódio. Continua guardada na série.","success");}catch(e){notify(e.message,"error");}}));}

  async function loadEpisodeLocations(){if(!state.currentEpisode)return;const d=await api("/api/episode-locations?episode_id="+encodeURIComponent(state.currentEpisode.id));const items=d.items||[];const chosen=new Set(items.map(x=>x.location_id));$("#episode-location-select").innerHTML=state.locations.map(x=>'<option value="'+escapeText(x.id)+'">'+escapeText(x.name)+'</option>').join("");[...$("#episode-location-select").options].forEach(o=>o.selected=chosen.has(o.value));$("#episode-location-list").innerHTML=items.length?items.map(x=>'<article class="record-card"><strong>'+escapeText(x.name)+'</strong><p>'+escapeText(x.description||x.visual_style||"")+'</p></article>').join(""):'<p class="mini-empty">Ainda não foram associados cenários a este episódio.</p>';}
  async function prepareSceneRelations(id){const form=$("#scene-form"),chars=form.elements.scene_characters,loc=form.elements.scene_location;chars.innerHTML=state.episodeCharacters.map(x=>'<option value="'+escapeText(x.character_id)+'">'+escapeText(x.name)+'</option>').join("");loc.innerHTML='<option value="">Não definido</option>'+state.locations.map(x=>'<option value="'+escapeText(x.id)+'">'+escapeText(x.name)+'</option>').join("");if(id){const [cast,place]=await Promise.all([api("/api/scene-cast?scene_id="+encodeURIComponent(id)),api("/api/scene-location?scene_id="+encodeURIComponent(id))]);const chosen=new Set((cast.items||[]).map(x=>x.character_id));[...chars.options].forEach(o=>o.selected=chosen.has(o.value));loc.value=place.items?.[0]?.location_id||"";}else{[...chars.options].forEach(o=>o.selected=false);loc.value="";}}
  async function saveSceneRelations(id){const ids=[...$("#scene-form").elements.scene_characters.selectedOptions].map(o=>o.value),loc=$("#scene-form").elements.scene_location.value;await Promise.all([api("/api/scene-cast",{method:"POST",body:JSON.stringify({owner_id:id,ids})}),api("/api/scene-location",{method:"POST",body:JSON.stringify({owner_id:id,ids:loc?[loc]:[]})})]);}

  async function loadScenes(){if(!state.currentEpisode)return;const d=await api("/api/scenes?episode_id="+encodeURIComponent(state.currentEpisode.id));state.scenes=d.scenes||[];$("#scene-list").innerHTML=state.scenes.length?state.scenes.map(x=>'<article class="record-card"><div class="record-card-heading"><strong>Cena '+escapeText(x.scene_number)+' — '+escapeText(x.title||"Sem título")+'</strong><span><button type="button" class="text-button edit-scene" data-id="'+escapeText(x.id)+'">Editar</button> <button type="button" class="text-button reset-scene" data-id="'+escapeText(x.id)+'">Repor</button> <button type="button" class="text-button delete-scene" data-id="'+escapeText(x.id)+'">Apagar</button></span></div><p>'+escapeText(x.description||"Sem descrição.")+'</p><small>'+escapeText(x.status||"pending")+'</small></article>').join(""):'<p class="mini-empty">Ainda não existem cenas neste episódio.</p>';$("#scene-list").querySelectorAll(".delete-scene").forEach(b=>b.addEventListener("click",()=>deleteRecoverable("scenes",b.dataset.id,"esta cena")));$("#scene-list").querySelectorAll(".reset-scene").forEach(b=>b.addEventListener("click",()=>resetRecord("scenes",b.dataset.id,"a cena")));$("#scene-list").querySelectorAll(".edit-scene").forEach(b=>b.addEventListener("click",()=>editScene(b.dataset.id)));}
  async function editScene(id){const x=state.scenes.find(item=>item.id===id);if(!x)return;const form=$("#scene-form");form.dataset.editId=id;form.elements.scene_number.value=x.scene_number;form.elements.title.value=x.title||"";form.elements.description.value=x.description||"";const dialogue=parseJsonField(x.dialogue,[]);form.elements.dialogue.value=Array.isArray(dialogue)?dialogue.map(v=>typeof v==="string"?v:(v.character? v.character+": ":"")+ (v.text||"")).join("\n"):"";const audio=parseJsonField(x.audio_config,{});form.elements.audio_config.value=audio.description||"";form.elements.visual_prompt.value=x.visual_prompt||"";$("#scene-dialog h2").textContent="Editar cena";form.querySelector('[type="submit"]').textContent="Guardar alterações";await prepareSceneRelations(id);$("#scene-dialog").showModal();}
  async function submitEntity(formId,dialogId,endpoint,makePayload,reload){const form=$(formId),f=new FormData(form);try{await api(endpoint,{method:"POST",body:JSON.stringify(makePayload(f))});form.reset();$(dialogId).close();await reload();notify("Registo guardado com sucesso.","success");}catch(e){notify(e.message,"error");}}
  $("#new-project").addEventListener("click",()=>{state.activeMode=null;$("#new-project-mode").value="ai";$("#project-dialog").showModal();});
  $("#studio-new-project").addEventListener("click",()=>{$("#new-project-mode").value=state.activeMode||"ai";$("#project-dialog").showModal();});
  $("#close-project-dialog").addEventListener("click",()=>$("#project-dialog").close());
  document.querySelectorAll("[data-project-tool]").forEach(button=>button.addEventListener("click",()=>openProjectTool(button.dataset.projectTool).catch(error=>notify(error.message,"error"))));
  $("#new-series").addEventListener("click",()=>$("#series-dialog").showModal());
  $("#close-series-dialog").addEventListener("click",()=>$("#series-dialog").close());
  projectForm.addEventListener("submit",createProject);seriesForm.addEventListener("submit",createSeries);
  $("#mode-ai").addEventListener("click",()=>openStudio("ai"));$("#mode-hybrid").addEventListener("click",()=>openStudio("hybrid"));
  $("#studio-back-home").addEventListener("click",showHome);
  $("#back-to-projects").addEventListener("click",()=>state.sourceView==="studio"&&state.activeMode?openStudio(state.activeMode):showHome());
  $("#back-to-project-workspace").addEventListener("click",()=>openProject(state.currentProject.id));
  $("#refresh-projects").addEventListener("click",()=>loadProjects().then(()=>notify("Lista atualizada.","success")).catch(e=>notify(e.message,"error")));
  $("#dismiss-notice").addEventListener("click",hideNotice);
  document.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",()=>$("#"+b.dataset.close).close()));
  $("#open-trash").addEventListener("click",async()=>{try{await loadTrash();$("#trash-dialog").showModal();}catch(e){notify(e.message,"error");}});
  $("#new-character").addEventListener("click",()=>{const f=$("#character-form");f.reset();delete f.dataset.editId;$("#character-dialog h2").textContent="Nova personagem";f.querySelector('[type="submit"]').textContent="Guardar personagem";$("#character-dialog").showModal();});
  $("#new-location").addEventListener("click",()=>{const f=$("#location-form");f.reset();delete f.dataset.editId;$("#location-dialog h2").textContent="Novo cenário";f.querySelector('[type="submit"]').textContent="Guardar cenário";$("#location-dialog").showModal();});
  $("#new-episode").addEventListener("click",()=>{const f=$("#episode-form");f.reset();delete f.dataset.editId;f.elements.episode_number.value=String((state.episodes.at(-1)?.episode_number||0)+1);$("#episode-dialog h2").textContent="Novo episódio";f.querySelector('[type="submit"]').textContent="Guardar episódio";$("#episode-dialog").showModal();});
  $("#back-to-series").addEventListener("click",()=>openSeries(state.currentSeries.id));
  $("#save-episode-locations").addEventListener("click",async()=>{try{const ids=[...$("#episode-location-select").selectedOptions].map(o=>o.value);await api("/api/episode-locations",{method:"POST",body:JSON.stringify({owner_id:state.currentEpisode.id,ids})});await loadEpisodeLocations();notify("Cenários do episódio guardados.","success");}catch(e){notify(e.message,"error");}});
  $("#add-episode-character").addEventListener("click",async()=>{const characterId=$("#episode-character-select").value;if(!characterId)return;try{await api("/api/episode-characters",{method:"POST",body:JSON.stringify({episode_id:state.currentEpisode.id,character_id:characterId})});await loadEpisodeCharacters();notify("Personagem adicionada ao episódio.","success");}catch(e){notify(e.message,"error");}});
  $("#new-episode-character").addEventListener("click",()=>{state.creatingEpisodeCharacter=true;const f=$("#character-form");f.reset();delete f.dataset.editId;$("#character-dialog h2").textContent="Nova personagem para este episódio";f.querySelector('[type="submit"]').textContent="Criar e adicionar";$("#character-dialog").showModal();});
  $("#new-scene").addEventListener("click",()=>{const f=$("#scene-form");f.reset();delete f.dataset.editId;f.elements.scene_number.value=String((state.scenes.at(-1)?.scene_number||0)+1);$("#scene-dialog h2").textContent="Nova cena";f.querySelector('[type="submit"]').textContent="Guardar cena";prepareSceneRelations().then(()=>$("#scene-dialog").showModal()).catch(err=>notify(err.message,"error"));});
  $("#character-form").addEventListener("submit",async e=>{e.preventDefault();const f=e.currentTarget,id=f.dataset.editId;const payload={name:String(new FormData(f).get("name")||"").trim(),appearance:String(new FormData(f).get("appearance")||""),personality:String(new FormData(f).get("personality")||""),voice_profile:{description:String(new FormData(f).get("voice_profile")||"")},reference_assets:String(new FormData(f).get("reference_assets")||"").split("\\n").map(v=>v.trim()).filter(Boolean)};try{await api(id?"/api/characters/"+encodeURIComponent(id):"/api/characters",{method:id?"PATCH":"POST",body:JSON.stringify(id?payload:{...payload,series_id:state.currentSeries.id})});f.reset();delete f.dataset.editId;$("#character-dialog").close();$("#character-dialog h2").textContent="Nova personagem";f.querySelector('[type="submit"]').textContent="Guardar personagem";await loadCharacters();if(state.creatingEpisodeCharacter&&!id&&state.currentEpisode){const created=state.characters.find(x=>x.name===payload.name);if(created)await api("/api/episode-characters",{method:"POST",body:JSON.stringify({episode_id:state.currentEpisode.id,character_id:created.id})});state.creatingEpisodeCharacter=false;await loadEpisodeCharacters();}notify(id?"Personagem atualizada.":"Personagem guardada com sucesso.","success");}catch(err){state.creatingEpisodeCharacter=false;notify(err.message,"error");}});
  $("#location-form").addEventListener("submit",async e=>{e.preventDefault();const f=e.currentTarget,id=f.dataset.editId,fd=new FormData(f);const payload={name:String(fd.get("name")||"").trim(),description:String(fd.get("description")||""),visual_style:String(fd.get("visual_style")||""),reference_assets:String(fd.get("reference_assets")||"").split("\n").map(v=>v.trim()).filter(Boolean)};try{await api(id?"/api/locations/"+encodeURIComponent(id):"/api/locations",{method:id?"PATCH":"POST",body:JSON.stringify(id?payload:{...payload,series_id:state.currentSeries.id})});f.reset();delete f.dataset.editId;$("#location-dialog").close();$("#location-dialog h2").textContent="Novo cenário";f.querySelector('[type="submit"]').textContent="Guardar cenário";await loadLocations();notify(id?"Cenário atualizado.":"Cenário guardado com sucesso.","success");}catch(err){notify(err.message,"error");}});
  $("#episode-form").addEventListener("submit",async e=>{e.preventDefault();const f=e.currentTarget,id=f.dataset.editId,fd=new FormData(f),payload={episode_number:Number(fd.get("episode_number")),title:String(fd.get("title")||"").trim(),synopsis:String(fd.get("synopsis")||"")};try{await api(id?"/api/episodes/"+encodeURIComponent(id):"/api/episodes",{method:id?"PATCH":"POST",body:JSON.stringify(id?payload:{...payload,series_id:state.currentSeries.id,status:"draft"})});f.reset();delete f.dataset.editId;$("#episode-dialog").close();$("#episode-dialog h2").textContent="Novo episódio";f.querySelector('[type="submit"]').textContent="Guardar episódio";await loadEpisodes();notify(id?"Episódio atualizado.":"Episódio guardado com sucesso.","success");}catch(err){notify(err.message,"error");}});
  $("#scene-form").addEventListener("submit",async e=>{e.preventDefault();const f=e.currentTarget,id=f.dataset.editId,fd=new FormData(f),lines=String(fd.get("dialogue")||"").split("\n").map(v=>v.trim()).filter(Boolean),payload={scene_number:Number(fd.get("scene_number")),title:String(fd.get("title")||""),description:String(fd.get("description")||""),dialogue:lines,visual_prompt:String(fd.get("visual_prompt")||""),audio_config:{description:String(fd.get("audio_config")||"")}};try{const saved=await api(id?"/api/scenes/"+encodeURIComponent(id):"/api/scenes",{method:id?"PATCH":"POST",body:JSON.stringify(id?payload:{...payload,episode_id:state.currentEpisode.id,status:"pending"})});const sceneId=id||saved.scene?.id||saved.scenes?.id;if(sceneId)await saveSceneRelations(sceneId);f.reset();delete f.dataset.editId;$("#scene-dialog").close();$("#scene-dialog h2").textContent="Nova cena";f.querySelector('[type="submit"]').textContent="Guardar cena";await loadScenes();notify(id?"Cena atualizada.":"Cena guardada com sucesso.","success");}catch(err){notify(err.message,"error");}});



  $("#start-episode-batch").addEventListener("click",async()=>{
    const types=[];
    if($("#batch-image").checked)types.push("image");
    if($("#batch-voice").checked)types.push("voice");
    if($("#batch-music").checked)types.push("music");
    if($("#batch-video").checked)types.push("video");
    if(!types.length)return notify("Seleciona pelo menos um tipo de produção.","error");
    if(!state.currentEpisode||!state.currentProject)return notify("Abre primeiro um episódio.","error");
    const button=$("#start-episode-batch"),result=$("#batch-result");
    button.disabled=true;result.textContent="A preparar tarefas para todas as cenas…";
    try{
      const data=await api("/api/production/batch",{method:"POST",body:JSON.stringify({project_id:state.currentProject.id,episode_id:state.currentEpisode.id,provider:$("#batch-provider").value,types})});
      result.textContent=data.count+" tarefas criadas para "+data.scenes+" cenas. Abre o Centro de Produção da série para acompanhar os resultados.";
      await loadProduction().catch(()=>{});
      notify(data.message||"Produção do episódio preparada.","success");
    }catch(error){result.textContent=error.message;notify(error.message,"error");}
    finally{button.disabled=false;}
  });

  $("#timeline-render").addEventListener("click",async()=>{
    if(!timelineState.id)return notify("Guarda primeiro a montagem antes de exportar.","error");
    const button=$("#timeline-render"),status=$("#timeline-render-status");button.disabled=true;status.textContent="A enviar montagem para renderização…";
    try{await api("/api/production/render",{method:"POST",body:JSON.stringify({project_id:state.currentProject.id,timeline_id:timelineState.id,resolution:$("#timeline-resolution").value,aspect_ratio:$("#timeline-aspect").value,fps:30})});status.textContent="Exportação iniciada. Acompanha o trabalho no Centro de Produção.";await loadProduction();notify("Montagem enviada para exportação MP4.","success");}
    catch(error){status.textContent=error.message;notify(error.message,"error");}
    finally{button.disabled=false;}
  });
  $("#timeline-add-clip").addEventListener("click",addTimelineClip);
  $("#timeline-save").addEventListener("click",saveTimeline);
  $("#timeline-new").addEventListener("click",()=>{timelineState={id:null,title:"",clips:[]};$("#timeline-title").value="";renderTimeline();});

  async function submitAIAdaptation(e){
    e.preventDefault();
    if(!state.currentProject||state.currentProject.mode!=="ai")return notify("Abre um projeto no modo Totalmente IA para usar esta ferramenta.","error");
    const form=e.currentTarget,fd=new FormData(form),button=form.querySelector("[type=submit]"),status=$("#ai-adapt-status");
    const payload={project_id:state.currentProject.id,title:String(fd.get("title")||"").trim(),genre:String(fd.get("genre")||"").trim(),animation_style:String(fd.get("animation_style")||"3d"),episode_count:Number(fd.get("episode_count")||2),source_text:String(fd.get("source_text")||"").trim()};
    if(payload.source_text.length<80)return notify("O texto precisa de pelo menos 80 caracteres.","error");
    button.disabled=true;status.textContent="A IA está a analisar a história e a criar personagens, cenários, episódios e cenas…";
    try{const result=await api("/api/production/adapt",{method:"POST",body:JSON.stringify(payload)});status.textContent=result.message+" "+result.episodes+" episódio(s), "+result.scenes+" cenas.";form.reset();await loadSeries();notify("Adaptação criada e guardada. Abre a nova série na lista para rever as cenas.","success");}
    catch(error){status.textContent=error.message;notify(error.message,"error");}
    finally{button.disabled=false;}
  }

  $("#ai-adapt-form").addEventListener("submit",submitAIAdaptation);
  $("#ai-adapt-file").addEventListener("change",async e=>{const file=e.target.files&&e.target.files[0];if(!file)return;if(file.size>2*1024*1024){notify("O ficheiro de texto não pode ultrapassar 2 MB.","error");e.target.value="";return;}try{const value=await file.text();$("#ai-adapt-form [name=source_text]").value=value;const title=$("#ai-adapt-form [name=title]");if(!title.value)title.value=file.name.replace(/\\.[^.]+$/,"");notify("Texto carregado. Revê o conteúdo antes de adaptar.","success");}catch(error){notify("Não foi possível ler este ficheiro.","error");}});
  $("#production-job-form").addEventListener("submit",submitProductionJob);
  $("#production-batch-form").addEventListener("submit",submitProductionBatch);
  $("#refresh-production").addEventListener("click",()=>loadProduction().then(()=>notify("Centro de produção atualizado.","success")).catch(e=>notify(e.message,"error")));
  $("#save-production-import").addEventListener("click",saveProductionImport);
  $("#save-production-checkpoint").addEventListener("click",saveProductionCheckpoint);
  $("#production-job-type").addEventListener("change",()=>{$("#production-provider").disabled=["assembly","storyboard"].includes($("#production-job-type").value);});
  function syncCloudflareBatchTypes(){
    const cloudflare=$("#batch-provider").value==="cloudflare";
    ["voice","music"].forEach(type=>{
      const option=$("#production-batch-form input[name='types'][value='"+type+"']");
      if(option){if(cloudflare)option.checked=false;option.disabled=cloudflare;const label=option.closest("label");if(label)label.title=cloudflare?"Este tipo será ativado numa integração Cloudflare de áudio. Por agora, escolhe Replicate/fal.ai.":"";}
    });
  }
  $("#batch-provider").addEventListener("change",syncCloudflareBatchTypes);

  $("#upload-media").addEventListener("click",uploadMedia);
  $("#refresh-media").addEventListener("click",()=>refreshMediaView().then(()=>notify("Biblioteca atualizada.","success")).catch(e=>notify(e.message,"error")));
  $("#toggle-media-trash").addEventListener("click",async()=>{state.mediaTrash=!state.mediaTrash;$("#toggle-media-trash").textContent=state.mediaTrash?"← Voltar à biblioteca":"Ver ficheiros apagados";await refreshMediaView().catch(e=>notify(e.message,"error"));});
  document.querySelectorAll(".media-filter").forEach(b=>b.addEventListener("click",()=>{state.mediaFilter=b.dataset.type;document.querySelectorAll(".media-filter").forEach(x=>x.classList.toggle("active",x===b));renderMedia();}));

    api("/api/health").then(h=>{const ready=h.checks?.database==="connected"&&h.checks?.media_storage==="connected";$("#connection-label").textContent=ready?"Armazenamento ligado":"Verificar ligações";$("#connection-dot").classList.toggle("offline",!ready);}).catch(()=>{$("#connection-label").textContent="API indisponível";$("#connection-dot").classList.add("offline");});
  showHome();
  loadProjects().catch(e=>{projectList.innerHTML='<div class="empty-state"><strong>Não foi possível carregar os projetos</strong><p>Verifica a ligação e tenta novamente.</p></div>';notify(e.message,"error");});
})();