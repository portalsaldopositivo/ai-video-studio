const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const id=()=>crypto.randomUUID();
const stamp=()=>new Date().toISOString();
const parse=(v,fallback={})=>{try{return typeof v==="string"?JSON.parse(v):v??fallback}catch{return fallback}};
async function ensure(db){
  for(const table of ["characters","locations","episodes","scenes"]){const cols=await db.prepare("PRAGMA table_info("+table+")").all();if((cols.results||[]).length&&!(cols.results||[]).some(x=>x.name==="deleted_at"))await db.prepare("ALTER TABLE "+table+" ADD COLUMN deleted_at TEXT").run();}
  await db.prepare("CREATE TABLE IF NOT EXISTS scene_characters (id TEXT PRIMARY KEY,scene_id TEXT NOT NULL,character_id TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(scene_id,character_id))").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS scene_locations (id TEXT PRIMARY KEY,scene_id TEXT NOT NULL,location_id TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(scene_id,location_id))").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS episode_characters (id TEXT PRIMARY KEY,episode_id TEXT NOT NULL,character_id TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(episode_id,character_id))").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS episode_locations (id TEXT PRIMARY KEY,episode_id TEXT NOT NULL,location_id TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(episode_id,location_id))").run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS production_jobs (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, series_id TEXT, episode_id TEXT, scene_id TEXT,
    mode TEXT NOT NULL, job_type TEXT NOT NULL, provider TEXT, model TEXT, status TEXT NOT NULL,
    prompt TEXT, input_json TEXT NOT NULL DEFAULT '{}', output_json TEXT NOT NULL DEFAULT '{}',
    provider_job_id TEXT, status_url TEXT, result_url TEXT, error_message TEXT,
    progress INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP, completed_at TEXT
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS production_job_steps (
    id TEXT PRIMARY KEY, job_id TEXT NOT NULL, step_key TEXT NOT NULL, title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', input_json TEXT NOT NULL DEFAULT '{}',
    output_json TEXT NOT NULL DEFAULT '{}', error_message TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(job_id,step_key)
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS project_imports (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, series_id TEXT, file_name TEXT NOT NULL,
    file_type TEXT NOT NULL, content_text TEXT NOT NULL, metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`).run();
  const jobCols=await db.prepare("PRAGMA table_info(production_jobs)").all();
  if(!(jobCols.results||[]).some(x=>x.name==="asset_id"))await db.prepare("ALTER TABLE production_jobs ADD COLUMN asset_id TEXT").run();
  if(!(jobCols.results||[]).some(x=>x.name==="result_content_type"))await db.prepare("ALTER TABLE production_jobs ADD COLUMN result_content_type TEXT").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS hybrid_timelines (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, series_id TEXT, episode_id TEXT, title TEXT NOT NULL, clips_json TEXT NOT NULL DEFAULT '[]', settings_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT DEFAULT CURRENT_TIMESTAMP, created_at TEXT DEFAULT CURRENT_TIMESTAMP)").run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS production_checkpoints_v2 (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, series_id TEXT, episode_id TEXT, scene_id TEXT,
    job_id TEXT, checkpoint_name TEXT NOT NULL, state_json TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`).run();
}
function providerModel(env,provider,type){
  const upper=String(type||"video").toUpperCase();
  if(provider==="cloudflare"){
    if(type==="video")return env.CLOUDFLARE_VIDEO_MODEL||"xai/grok-imagine-video";
    if(type==="image")return env.CLOUDFLARE_IMAGE_MODEL||"xai/grok-imagine-image";
    return null;
  }
  if(provider==="replicate")return env["REPLICATE_"+upper+"_MODEL"]||(type==="video"?(env.REPLICATE_VIDEO_MODEL||"minimax/hailuo-2.3"):null);
  if(provider==="fal")return env["FAL_"+upper+"_MODEL"]||(type==="video"?env.FAL_VIDEO_MODEL:null);
  return null;
}
function providers(env){
  const result={};
  for(const type of ["video","image","voice","music"]){
    result[type]={
      cloudflare:{configured:!!(env.AI&&providerModel(env,"cloudflare",type)),model:providerModel(env,"cloudflare",type),capability:type},
      replicate:{configured:!!(env.REPLICATE_API_TOKEN&&providerModel(env,"replicate",type)),model:providerModel(env,"replicate",type),capability:type},
      fal:{configured:!!(env.FAL_KEY&&providerModel(env,"fal",type)),model:providerModel(env,"fal",type),capability:type}
    };
  }
  result.cloudflare={configured:!!(env.AI&&providerModel(env,"cloudflare","video")),model:providerModel(env,"cloudflare","video"),capability:"video",gateway:env.CLOUDFLARE_AI_GATEWAY_ID||"default",billing_note:"O binding está disponível; a autenticação e a faturação do AI Gateway têm de estar ativas."};
  result.replicate={configured:!!(env.REPLICATE_API_TOKEN&&providerModel(env,"replicate","video")),model:providerModel(env,"replicate","video"),capability:"video"};
  result.fal={configured:!!(env.FAL_KEY&&providerModel(env,"fal","video")),model:providerModel(env,"fal","video"),capability:"video"};
  return result;
}
const findOutputUrl=value=>{
  if(typeof value==="string"&&/^https?:\/\//i.test(value))return value;
  if(Array.isArray(value)){for(const item of value){const found=findOutputUrl(item);if(found)return found;}}
  if(value&&typeof value==="object"){for(const key of ["url","video_url","image_url","audio_url","download_url"]){const found=findOutputUrl(value[key]);if(found)return found;}for(const key of ["video","image","audio","output","result","data"]){const found=findOutputUrl(value[key]);if(found)return found;}}
  return null;
};
async function startProvider(env,provider,input,type="video"){
  const model=providerModel(env,provider,type);
  if(provider==="cloudflare"){
    if(!env.AI||!model)throw fail("A IA da Cloudflare não está disponível neste ambiente.",409);
    if(!["video","image"].includes(type))throw fail("A integração Cloudflare atual gera vídeo e imagem. Para voz e música, escolhe um fornecedor compatível.",409);
    const prompt=String(input.prompt||"").trim();
    if(!prompt)throw fail("O pedido à IA da Cloudflare precisa de um prompt.",400);
    const payload=type==="video"?{
      prompt,
      aspect_ratio:["1:1","16:9","9:16","4:3","3:4","3:2","2:3"].includes(input.aspect_ratio)?input.aspect_ratio:"16:9",
      duration:Math.max(1,Math.min(15,Number(input.duration)||5)),
      resolution:input.resolution==="480p"?"480p":"720p"
    }:{
      prompt,
      aspect_ratio:["1:1","16:9","9:16","4:3","3:4","3:2","2:3"].includes(input.aspect_ratio)?input.aspect_ratio:"16:9"
    };
    const gatewayId=String(env.CLOUDFLARE_AI_GATEWAY_ID||"default").trim()||"default";
    let data;
    try{
      data=await env.AI.run(model,payload,{gateway:{id:gatewayId}});
    }catch(error){
      throw fail("Falha na Cloudflare AI ("+model+"): "+String(error?.message||error)+". Confirma se o AI Gateway existe, está autenticado e tem Unified Billing/créditos ou uma chave BYOK válida.",502);
    }
    const resultUrl=findOutputUrl(data?.result||data);
    const state=String(data?.state||data?.status||"").toLowerCase();
    if(!resultUrl)throw fail(data?.error||data?.message||"A Cloudflare respondeu sem um URL de ficheiro. Estado: "+(state||"não informado")+". Confirma o modelo e a faturação do AI Gateway.",502);
    return {model,provider_job_id:null,status_url:null,result_url:resultUrl,provider_status:"succeeded",raw:data};
  }
  if(provider==="replicate"){
    if(!env.REPLICATE_API_TOKEN||!model)throw fail("Replicate não está configurado para "+type+". Define REPLICATE_API_TOKEN e REPLICATE_"+type.toUpperCase()+"_MODEL nos Secrets/Variables da Cloudflare.",409);
    // O endpoint unificado aceita modelos oficiais (owner/name), modelos comunitários
    // (owner/name:version) e IDs de versão. Não enviar metadados internos do estúdio
    // como campos de entrada do modelo: cada modelo valida o seu próprio schema.
    const replicateInput={...(input.replicate_input&&typeof input.replicate_input==="object"?input.replicate_input:{}),prompt:String(input.prompt||"").trim()};
    if(!replicateInput.prompt)throw fail("O pedido ao Replicate precisa de um prompt.",400);
    const isModelSlug=String(model).includes("/");
    const endpoint=isModelSlug?"https://api.replicate.com/v1/models/"+model+"/predictions":"https://api.replicate.com/v1/predictions";
    const payload=isModelSlug?{input:replicateInput}:{version:model,input:replicateInput};
    const response=await fetch(endpoint,{method:"POST",headers:{"Authorization":"Bearer "+env.REPLICATE_API_TOKEN,"Content-Type":"application/json","Prefer":"wait=1"},body:JSON.stringify(payload)});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw fail(data.detail||data.title||data.error||"O Replicate recusou o pedido de geração.",502);
    return {model,provider_job_id:data.id||null,status_url:data.urls?.get||null,result_url:findOutputUrl(data.output),provider_status:data.status||"starting",raw:data};
  }
  if(provider==="fal"){
    if(!env.FAL_KEY||!model)throw fail("fal.ai não está configurado para "+type+". Define FAL_KEY e FAL_"+type.toUpperCase()+"_MODEL nos Secrets/Variables da Cloudflare.",409);
    const response=await fetch("https://queue.fal.run/"+model,{method:"POST",headers:{"Authorization":"Key "+env.FAL_KEY,"Content-Type":"application/json"},body:JSON.stringify(input)});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw fail(data.detail||data.message||"O fal.ai recusou o pedido de geração.",502);
    return {model,provider_job_id:data.request_id||null,status_url:data.status_url||null,result_url:data.response_url||null,provider_status:"queued",raw:data};
  }
  throw fail("Escolhe Replicate ou fal.ai como fornecedor.");
}
async function saveGeneratedAsset(env,job,resultUrl){
  if(!env.MEDIA_BUCKET||!resultUrl||job.asset_id)return job.asset_id||null;
  const response=await fetch(resultUrl);
  if(!response.ok)throw fail("A geração terminou, mas não foi possível descarregar o ficheiro final.",502);
  const contentType=(response.headers.get("content-type")||"application/octet-stream").split(";")[0].toLowerCase();
  const allowed=job.job_type==="video"?contentType.startsWith("video/"):job.job_type==="image"?contentType.startsWith("image/"):contentType.startsWith("audio/");
  if(!allowed)throw fail("O fornecedor devolveu um formato inesperado para "+job.job_type+".",502);
  const length=Number(response.headers.get("content-length")||0);
  if(length>25*1024*1024)throw fail("O resultado excede o limite de armazenamento automático de 25 MB.",413);
  const bytes=await response.arrayBuffer();
  if(bytes.byteLength>25*1024*1024)throw fail("O resultado excede o limite de armazenamento automático de 25 MB.",413);
  const ext=contentType.includes("mp4")?".mp4":contentType.includes("webm")?".webm":contentType.includes("png")?".png":contentType.includes("jpeg")?".jpg":contentType.includes("wav")?".wav":contentType.includes("mpeg")?".mp3":contentType.includes("ogg")?".ogg":contentType.includes("gif")?".gif":".bin";
  const assetId=id(),key="media/"+job.project_id+"/"+assetId;
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS media_files (id TEXT PRIMARY KEY,project_id TEXT NOT NULL,owner_type TEXT NOT NULL,owner_id TEXT NOT NULL,asset_type TEXT NOT NULL,file_name TEXT NOT NULL,storage_key TEXT NOT NULL UNIQUE,content_type TEXT NOT NULL,file_size INTEGER NOT NULL,metadata TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,deleted_at TEXT)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS media_attachments (id TEXT PRIMARY KEY,media_id TEXT NOT NULL,owner_type TEXT NOT NULL,owner_id TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(media_id,owner_type,owner_id))").run();
  await env.MEDIA_BUCKET.put(key,bytes,{httpMetadata:{contentType,cacheControl:"private, no-store"}});
  const ownerType=job.scene_id?"scene":job.episode_id?"episode":"project";
  const ownerId=job.scene_id||job.episode_id||job.project_id;
  try{
    await env.DB.prepare("INSERT INTO media_files (id,project_id,owner_type,owner_id,asset_type,file_name,storage_key,content_type,file_size,metadata) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .bind(assetId,job.project_id,ownerType,ownerId,job.job_type==="video"?"video":job.job_type==="image"?"image":"audio","gerado-"+job.job_type+"-"+assetId.slice(0,8)+ext,key,contentType,bytes.byteLength,JSON.stringify({generated:true,job_id:job.id,provider:job.provider})).run();
    await env.DB.prepare("INSERT OR IGNORE INTO media_attachments (id,media_id,owner_type,owner_id) VALUES (?,?,?,?)").bind(id(),assetId,ownerType,ownerId).run();
    await env.DB.prepare("UPDATE production_jobs SET asset_id=?,result_content_type=?,updated_at=? WHERE id=?").bind(assetId,contentType,stamp(),job.id).run();
  }catch(error){await env.MEDIA_BUCKET.delete(key);throw error;}
  return assetId;
}
async function refreshProvider(env,job){
  if(!job.provider_job_id){if(job.status==="completed"&&job.result_url&&!job.asset_id&&env.MEDIA_BUCKET){try{await saveGeneratedAsset(env,job,job.result_url);}catch(error){await env.DB.prepare("UPDATE production_jobs SET error_message=?,updated_at=? WHERE id=?").bind("Resultado externo concluído; cópia para a Biblioteca de Mídia pendente: "+error.message,stamp(),job.id).run();}return await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(job.id).first();}return job;}
  let response,data;
  if(job.provider==="replicate"){
    if(!env.REPLICATE_API_TOKEN)return job;
    response=await fetch("https://api.replicate.com/v1/predictions/"+job.provider_job_id,{headers:{"Authorization":"Bearer "+env.REPLICATE_API_TOKEN}});
    data=await response.json().catch(()=>({}));
    if(!response.ok)throw fail("Não foi possível consultar o estado no Replicate.",502);
    const result=findOutputUrl(data.output);
    const status=data.status==="succeeded"?"completed":data.status==="failed"||data.status==="canceled"?"failed":data.status==="starting"||data.status==="processing"?"processing":job.status;
    await env.DB.prepare("UPDATE production_jobs SET status=?,progress=?,result_url=COALESCE(?,result_url),output_json=?,error_message=?,updated_at=?,completed_at=? WHERE id=?")
      .bind(status,status==="completed"?100:status==="processing"?50:job.progress,result,JSON.stringify(data),data.error||null,stamp(),status==="completed"?stamp():null,job.id).run();
  }else if(job.provider==="fal"&&job.status_url){
    if(!env.FAL_KEY)return job;
    response=await fetch(job.status_url,{headers:{"Authorization":"Key "+env.FAL_KEY}});
    data=await response.json().catch(()=>({}));
    if(!response.ok)throw fail("Não foi possível consultar o estado no fal.ai.",502);
    const rawStatus=String(data.status||"").toUpperCase();
    const status=rawStatus==="COMPLETED"?"completed":rawStatus==="FAILED"?"failed":rawStatus==="IN_PROGRESS"?"processing":job.status;
    let result=job.result_url;
    if(status==="completed"&&job.status_url){
      const resultUrl=job.result_url;
      const rr=await fetch(resultUrl,{headers:{"Authorization":"Key "+env.FAL_KEY}});
      const rd=await rr.json().catch(()=>({}));
      result=findOutputUrl(rd)||result;
      data.result=rd;
    }
    await env.DB.prepare("UPDATE production_jobs SET status=?,progress=?,result_url=COALESCE(?,result_url),output_json=?,error_message=?,updated_at=?,completed_at=? WHERE id=?")
      .bind(status,status==="completed"?100:status==="processing"?50:job.progress,result,JSON.stringify(data),data.error||null,stamp(),status==="completed"?stamp():null,job.id).run();
  }
  let fresh=await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(job.id).first();
  if(fresh?.status==="completed"&&fresh.result_url&&!fresh.asset_id&&env.MEDIA_BUCKET){try{await saveGeneratedAsset(env,fresh,fresh.result_url);}catch(error){await env.DB.prepare("UPDATE production_jobs SET error_message=?,updated_at=? WHERE id=?").bind("Resultado externo concluído; falhou a cópia para a Biblioteca de Mídia: "+error.message,stamp(),job.id).run();}}
  return await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(job.id).first();
}

const b64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
async function signedMediaUrl(request,env,assetId){
  const secret=env.MEDIA_SIGNING_SECRET||env.STUDIO_ACCESS_PASSWORD;
  if(!secret)throw fail("Define MEDIA_SIGNING_SECRET ou STUDIO_ACCESS_PASSWORD para permitir a montagem externa.",409);
  const expires=Math.floor(Date.now()/1000)+3600;
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const signature=b64url(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(assetId+"."+expires)));
  return new URL("/media-public/"+encodeURIComponent(assetId)+"?expires="+expires+"&signature="+signature,request.url).toString();
}
async function submitShotstack(env,edit){
  if(!env.SHOTSTACK_API_KEY)throw fail("Define SHOTSTACK_API_KEY nos Secrets da Cloudflare para exportar MP4.",409);
  const version=env.SHOTSTACK_ENV==="stage"?"stage":"v1";
  const response=await fetch("https://api.shotstack.io/edit/"+version+"/render",{method:"POST",headers:{"x-api-key":env.SHOTSTACK_API_KEY,"content-type":"application/json","accept":"application/json"},body:JSON.stringify(edit)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw fail(data.message||data.error||"O serviço de montagem recusou o vídeo.",502);
  return {id:data.response?.id||data.id,status:data.response?.status||"queued",raw:data};
}
async function refreshShotstack(env,job){
  if(!env.SHOTSTACK_API_KEY||!job.provider_job_id)return job;
  const version=env.SHOTSTACK_ENV==="stage"?"stage":"v1";
  const response=await fetch("https://api.shotstack.io/edit/"+version+"/render/"+encodeURIComponent(job.provider_job_id),{headers:{"x-api-key":env.SHOTSTACK_API_KEY,"accept":"application/json"}});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw fail("Não foi possível consultar a exportação MP4.",502);
  const info=data.response||data.data||{};
  const rawStatus=String(info.status||"").toLowerCase();
  const status=["done","completed"].includes(rawStatus)?"completed":["failed","cancelled"].includes(rawStatus)?"failed":["queued","rendering","saving","processing"].includes(rawStatus)?"processing":job.status;
  const result=info.url||info.output?.url||job.result_url;
  await env.DB.prepare("UPDATE production_jobs SET status=?,progress=?,result_url=COALESCE(?,result_url),output_json=?,error_message=?,updated_at=?,completed_at=? WHERE id=?")
    .bind(status,status==="completed"?100:status==="processing"?60:job.progress,result,JSON.stringify(data),info.error||null,stamp(),status==="completed"?stamp():null,job.id).run();
  let fresh=await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(job.id).first();
  if(status==="completed"&&result&&!fresh.asset_id&&env.MEDIA_BUCKET){
    try{
      const downloaded=await fetch(result);
      if(!downloaded.ok)throw fail("A exportação terminou, mas o MP4 não pôde ser descarregado.",502);
      const type=(downloaded.headers.get("content-type")||"video/mp4").split(";")[0];
      const length=Number(downloaded.headers.get("content-length")||0);
      if(length>200*1024*1024)throw fail("O MP4 excede 200 MB e ficou disponível no link temporário do fornecedor.",413);
      const size=Number(downloaded.headers.get("content-length")||0);
      if(size>200*1024*1024)throw fail("O MP4 excede 200 MB e ficou disponível no link temporário do fornecedor.",413);
      const assetId=id(),key="media/"+job.project_id+"/"+assetId;
      await env.DB.prepare("CREATE TABLE IF NOT EXISTS media_files (id TEXT PRIMARY KEY,project_id TEXT NOT NULL,owner_type TEXT NOT NULL,owner_id TEXT NOT NULL,asset_type TEXT NOT NULL,file_name TEXT NOT NULL,storage_key TEXT NOT NULL UNIQUE,content_type TEXT NOT NULL,file_size INTEGER NOT NULL,metadata TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,deleted_at TEXT)").run();
      await env.DB.prepare("CREATE TABLE IF NOT EXISTS media_attachments (id TEXT PRIMARY KEY,media_id TEXT NOT NULL,owner_type TEXT NOT NULL,owner_id TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(media_id,owner_type,owner_id))").run();
      await env.MEDIA_BUCKET.put(key,downloaded.body,{httpMetadata:{contentType:type,cacheControl:"private, no-store"}});
      await env.DB.prepare("INSERT INTO media_files (id,project_id,owner_type,owner_id,asset_type,file_name,storage_key,content_type,file_size,metadata) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(assetId,job.project_id,job.episode_id?"episode":"project",job.episode_id||job.project_id,"video","exportacao-"+job.id.slice(0,8)+".mp4",key,type,size,JSON.stringify({generated:true,render_provider:"shotstack",job_id:job.id})).run();
      await env.DB.prepare("INSERT OR IGNORE INTO media_attachments (id,media_id,owner_type,owner_id) VALUES (?,?,?,?)").bind(id(),assetId,job.episode_id?"episode":"project",job.episode_id||job.project_id).run();
      await env.DB.prepare("UPDATE production_jobs SET asset_id=?,result_content_type=? WHERE id=?").bind(assetId,type,job.id).run();
      fresh=await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(job.id).first();
    }catch(error){await env.DB.prepare("UPDATE production_jobs SET error_message=? WHERE id=?").bind("MP4 concluído no fornecedor; cópia para R2 pendente: "+error.message,job.id).run();}
  }
  return fresh;
}

async function adaptStoryWithAI(request,env){
  if(!env.AI)throw fail('Workers AI não está ligado neste ambiente. Ativa o binding AI nas definições do Worker.',409);
  const body=await request.json().catch(()=>({}));
  if(!body.project_id)throw fail('Indica o projeto.');
  const project=await env.DB.prepare('SELECT id,mode FROM projects WHERE id=?').bind(body.project_id).first();
  if(!project)throw fail('Projeto não encontrado.',404);
  if(project.mode!=='ai')throw fail('A adaptação automática pertence ao modo Totalmente IA.',409);
  const source=String(body.source_text||'').trim();
  if(source.length<80)throw fail('O texto precisa de pelo menos 80 caracteres.');
  if(source.length>40000)throw fail('O texto ultrapassa o limite de 40 mil caracteres.',413);
  const title=String(body.title||'Nova série').trim().slice(0,160);
  const genre=String(body.genre||'Animação').trim().slice(0,120);
  const style=body.animation_style==='2d'?'Animação 2D':'Animação 3D';
  const count=Math.max(1,Math.min(3,Number(body.episode_count)||2));
  const model=String(env.STUDIO_TEXT_MODEL||'@cf/meta/llama-3.1-8b-instruct-fast');
  const system='És argumentista e realizador de animação. Escreve em português. Adapta fielmente o material fornecido. Cria cenas com ações físicas, movimento corporal, expressões, gestos e movimento de câmara. Mantém as personagens visualmente consistentes.';
  const prompt='Cria uma série '+style+' do género '+genre+' com exatamente '+count+' episódios. Título: '+title+'. Responde apenas JSON válido neste formato: '+JSON.stringify({description:'resumo',characters:[{name:'nome',appearance:'aparência visual consistente',personality:'personalidade',voice_profile:'perfil vocal'}],locations:[{name:'nome',description:'descrição',visual_style:'estilo'}],episodes:[{title:'título',synopsis:'sinopse',scenes:[{title:'título',description:'ação com movimento',dialogue:[{character:'nome',text:'fala'}],visual_prompt:'prompt de vídeo detalhado com movimento, gestos, câmara, luz e continuidade',audio_config:'som e música',characters:['nome'],locations:['nome']}]}]})+'. Regras: 2 cenas por episódio, 2 a 4 personagens, 1 a 3 cenários. Os nomes nas cenas devem corresponder aos nomes definidos. Não inventes acontecimentos que contrariem o texto. Material de origem:\n'+source;
  let generated;
  try{generated=await env.AI.run(model,{messages:[{role:'system',content:system},{role:'user',content:prompt}],max_tokens:5000,temperature:0.45});}catch(error){throw fail('Erro ao gerar adaptação: '+String(error.message||error),502);}
  let raw=String(generated.response||'').trim();
  if(raw.startsWith('```'))raw=raw.replace(/^```[a-zA-Z]*\s*/,'').replace(/\s*```$/,'');
  const first=raw.indexOf('{'),last=raw.lastIndexOf('}');
  if(first<0||last<=first)throw fail('A IA não devolveu uma estrutura completa. Tenta um texto mais curto.',502);
  let data;try{data=JSON.parse(raw.slice(first,last+1));}catch(error){throw fail('A resposta da IA não veio em JSON válido. Tenta novamente.',502);}
  const chars=(Array.isArray(data.characters)?data.characters:[]).slice(0,4);
  const places=(Array.isArray(data.locations)?data.locations:[]).slice(0,3);
  const episodes=(Array.isArray(data.episodes)?data.episodes:[]).slice(0,count);
  if(!episodes.length)throw fail('A IA não criou episódios. Tenta novamente.',502);
  const seriesId=id(),batch=[];
  batch.push(env.DB.prepare('INSERT INTO series (id,project_id,title,description,genre,style,bible) VALUES (?,?,?,?,?,?,?)').bind(seriesId,project.id,title,String(data.description||'').slice(0,4000),genre,style,JSON.stringify({animation_style:style,continuity:'Manter aparência, voz e personalidade consistentes.'})));
  const charIds=new Map(),placeIds=new Map();
  for(const c of chars){const name=String(c.name||'Personagem').trim().slice(0,160),cid=id();charIds.set(name,cid);batch.push(env.DB.prepare('INSERT INTO characters (id,series_id,name,personality,appearance,voice_profile,reference_assets) VALUES (?,?,?,?,?,?,?)').bind(cid,seriesId,name,String(c.personality||'').slice(0,2000),String(c.appearance||'').slice(0,4000),JSON.stringify({description:String(c.voice_profile||'Voz natural em português')}),'[]'));}
  for(const p of places){const name=String(p.name||'Cenário').trim().slice(0,160),pid=id();placeIds.set(name,pid);batch.push(env.DB.prepare('INSERT INTO locations (id,series_id,name,description,visual_style,reference_assets) VALUES (?,?,?,?,?,?)').bind(pid,seriesId,name,String(p.description||'').slice(0,3000),String(p.visual_style||style).slice(0,2000),'[]'));}
  let sceneCount=0;
  for(let ei=0;ei<episodes.length;ei++){const ep=episodes[ei],eid=id(),usedChars=new Set(),usedPlaces=new Set();batch.push(env.DB.prepare('INSERT INTO episodes (id,series_id,title,episode_number,synopsis,status) VALUES (?,?,?,?,?,?)').bind(eid,seriesId,String(ep.title||('Episódio '+(ei+1))).slice(0,160),ei+1,String(ep.synopsis||'').slice(0,4000),'draft'));
    const scenes=(Array.isArray(ep.scenes)?ep.scenes:[]).slice(0,2);
    for(let si=0;si<scenes.length;si++){const sc=scenes[si],sid=id();batch.push(env.DB.prepare('INSERT INTO scenes (id,episode_id,scene_number,title,description,dialogue,visual_prompt,audio_config,status) VALUES (?,?,?,?,?,?,?,?,?)').bind(sid,eid,si+1,String(sc.title||('Cena '+(si+1))).slice(0,160),String(sc.description||'').slice(0,4000),JSON.stringify(Array.isArray(sc.dialogue)?sc.dialogue:[]),String(sc.visual_prompt||sc.description||'').slice(0,10000),JSON.stringify({description:String(sc.audio_config||'')}),'pending'));
      for(const n of (Array.isArray(sc.characters)?sc.characters:[])){const cid=charIds.get(String(n).trim());if(cid){usedChars.add(cid);batch.push(env.DB.prepare('INSERT OR IGNORE INTO scene_characters (id,scene_id,character_id) VALUES (?,?,?)').bind(id(),sid,cid));}}
      for(const n of (Array.isArray(sc.locations)?sc.locations:[])){const pid=placeIds.get(String(n).trim());if(pid){usedPlaces.add(pid);batch.push(env.DB.prepare('INSERT OR IGNORE INTO scene_locations (id,scene_id,location_id) VALUES (?,?,?)').bind(id(),sid,pid));}}sceneCount++;}
    for(const cid of usedChars)batch.push(env.DB.prepare('INSERT OR IGNORE INTO episode_characters (id,episode_id,character_id) VALUES (?,?,?)').bind(id(),eid,cid));
    for(const pid of usedPlaces)batch.push(env.DB.prepare('INSERT OR IGNORE INTO episode_locations (id,episode_id,location_id) VALUES (?,?,?)').bind(id(),eid,pid));
  }
  await env.DB.batch(batch);
  await env.DB.prepare('INSERT INTO production_checkpoints_v2 (id,project_id,series_id,checkpoint_name,state_json) VALUES (?,?,?,?,?)').bind(id(),project.id,seriesId,'Estrutura narrativa criada por IA',JSON.stringify({series_id:seriesId,animation_style:style,episodes:episodes.length,scenes:sceneCount,created_at:stamp()})).run();
  return json({created:true,series:{id:seriesId,title:title,description:String(data.description||''),genre:genre,style:style},episodes:episodes.length,scenes:sceneCount,characters:chars.length,locations:places.length,model:model,message:'Série, personagens, cenários, episódios e cenas criados e guardados.'},201);
}
export async function handleProduction(request,env,url){
  if(!env.DB)return json({error:"database_not_configured",message:"A base de dados não está configurada neste ambiente."},503);
  await ensure(env.DB);
  const path=url.pathname;
  if(path==="/api/production/adapt"&&request.method==="POST")return await adaptStoryWithAI(request,env);
  if(path==="/api/production/providers"&&request.method==="GET")return json({providers:providers(env),generation_ready:Object.values(providers(env)).some(x=>x.configured),note:"Cloudflare AI gera vídeo e imagem pelo binding AI; os modelos de terceiros do catálogo exigem Unified Billing ou configuração de fornecedor no AI Gateway."});
  if(path==="/api/production/batch"&&request.method==="POST"){
    const body=await request.json().catch(()=>({}));
    if(!body.project_id||!body.episode_id)throw fail("Indica o projeto e o episódio.");
    const project=await env.DB.prepare("SELECT id,mode FROM projects WHERE id=?").bind(body.project_id).first();
    const episode=await env.DB.prepare("SELECT e.id,e.title,e.synopsis,e.series_id,s.project_id,s.title AS series_title,s.genre,s.style,s.bible FROM episodes e JOIN series s ON s.id=e.series_id WHERE e.id=? AND s.project_id=? ").bind(body.episode_id,body.project_id).first();
    if(!project||!episode)throw fail("Projeto ou episódio não encontrado.",404);
    const scenes=await env.DB.prepare("SELECT * FROM scenes WHERE episode_id=? ORDER BY scene_number").bind(episode.id).all();
    if(!(scenes.results||[]).length)throw fail("Este episódio ainda não tem cenas.");
    const provider=String(body.provider||"replicate");
    const requested=Array.isArray(body.types)?body.types:["image","voice","video"];
    const types=[...new Set(requested.filter(x=>["image","voice","music","video"].includes(x)))];
    if(!types.length)throw fail("Seleciona pelo menos um tipo de produção.");
    if(provider==="cloudflare"&&types.some(type=>!["video","image"].includes(type)))throw fail("A integração Cloudflare já está disponível para vídeo e imagem. Para voz e música, retira essas opções ou escolhe Replicate/fal.ai.");
    const created=[];
    for(const scene of scenes.results){
      const [cast,places]=await Promise.all([
        env.DB.prepare("SELECT c.name,c.appearance,c.personality,c.voice_profile FROM scene_characters sc JOIN characters c ON c.id=sc.character_id WHERE sc.scene_id=? AND c.deleted_at IS NULL").bind(scene.id).all(),
        env.DB.prepare("SELECT l.name,l.description,l.visual_style FROM scene_locations sl JOIN locations l ON l.id=sl.location_id WHERE sl.scene_id=? AND l.deleted_at IS NULL").bind(scene.id).all()
      ]);
      const characterText=(cast.results||[]).map(c=>c.name+": "+(c.appearance||"")+". Personalidade: "+(c.personality||"")).join("\\n");
      const locationText=(places.results||[]).map(l=>l.name+": "+(l.description||"")+". Estilo: "+(l.visual_style||"")).join("\\n");
      const dialogue=parse(scene.dialogue,[]);
      const dialogueText=Array.isArray(dialogue)?dialogue.map(x=>typeof x==="string"?x:(x.character||"")+": "+(x.text||"")).join("\\n"):String(dialogue||"");
      for(const type of types){
        const prompt=type==="image"?"Imagem cinematográfica para a cena "+scene.scene_number+" de "+episode.title+". "+(scene.visual_prompt||scene.description||"")+". Personagens: "+characterText+". Cenário: "+locationText+". Estilo da série: "+(episode.style||"")+". Manter rigorosamente a continuidade visual.":
          type==="voice"?"Narração e interpretação de diálogos da cena "+scene.scene_number+". Personagens e perfis: "+characterText+". Diálogo: "+dialogueText+". Português natural, vozes consistentes, sem inventar falas.":
          type==="music"?"Música e ambiente sonoro para a cena "+scene.scene_number+". "+(scene.audio_config||"")+". Ambiente: "+locationText+". Sem sobrepor os diálogos.":
          "Vídeo da cena "+scene.scene_number+" de "+episode.title+". "+(scene.visual_prompt||scene.description||"")+". Personagens: "+characterText+". Cenário: "+locationText+". Diálogo: "+dialogueText+". Continuidade rigorosa com a série.";
        const jobId=id(),input={prompt,scene_number:scene.scene_number,episode_title:episode.title,series_title:episode.series_title,genre:episode.genre,style:episode.style,characters:cast.results||[],locations:places.results||[],dialogue:dialogueText,mode:project.mode};
        let status="waiting_provider",info={};
        if(provider==="cloudflare"||provider==="replicate"||provider==="fal"){
          try{info=await startProvider(env,provider,input,type);status=info.provider_status==="succeeded"?"completed":info.provider_status==="failed"?"failed":"processing";}
          catch(error){if(error.status!==409)throw error;}
        }
        await env.DB.prepare(`INSERT INTO production_jobs (id,project_id,series_id,episode_id,scene_id,mode,job_type,provider,model,status,prompt,input_json,output_json,provider_job_id,status_url,result_url,error_message,progress,created_at,updated_at,completed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(jobId,project.id,episode.series_id,episode.id,scene.id,project.mode,type,provider||null,info.model||null,status,prompt,JSON.stringify(input),JSON.stringify(info.raw||{}),info.provider_job_id||null,info.status_url||null,info.result_url||null,null,status==="completed"?100:0,stamp(),stamp(),status==="completed"?stamp():null).run();
        let savedJob=await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(jobId).first();
        if(savedJob.status==="completed"&&savedJob.result_url&&env.MEDIA_BUCKET){try{await saveGeneratedAsset(env,savedJob,savedJob.result_url);savedJob=await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(jobId).first();}catch(error){await env.DB.prepare("UPDATE production_jobs SET error_message=? WHERE id=?").bind("Geração concluída; cópia automática pendente: "+error.message,jobId).run();}}
        created.push({id:jobId,scene_number:scene.scene_number,job_type:type,status:savedJob.status,asset_id:savedJob.asset_id||null});
      }
    }
    return json({created,count:created.length,scenes:scenes.results.length,message:"Pipeline do episódio criado. Os pedidos sem fornecedor configurado ficaram guardados e podem ser retomados."},201);
  }
  if(path==="/api/production/render"&&request.method==="POST"){
    const body=await request.json().catch(()=>({}));
    if(!body.project_id||!body.timeline_id)throw fail("Indica o projeto e a montagem.");
    const project=await env.DB.prepare("SELECT id,mode FROM projects WHERE id=?").bind(body.project_id).first();
    const timeline=await env.DB.prepare("SELECT * FROM hybrid_timelines WHERE id=? AND project_id=?").bind(body.timeline_id,body.project_id).first();
    if(!project||!timeline)throw fail("Projeto ou montagem não encontrados.",404);
    const clips=parse(timeline.clips_json,[]);
    if(!clips.length)throw fail("A linha temporal está vazia.");
    const tracks=new Map();
    for(const clip of clips){
      const media=await env.DB.prepare("SELECT id,asset_type,content_type FROM media_files WHERE id=? AND project_id=? AND deleted_at IS NULL").bind(clip.asset_id,body.project_id).first();
      if(!media)throw fail("Um ficheiro da montagem já não está disponível.",404);
      const url=await signedMediaUrl(request,env,media.id);
      const track=String(clip.track||"video");
      if(!tracks.has(track))tracks.set(track,[]);
      const assetType=media.asset_type==="image"?"image":media.asset_type==="video"?"video":"audio";
      const asset={type:assetType,src:url};
      if(assetType==="video")asset.volume=track==="video"?1:0;
      tracks.get(track).push({asset,start:Math.max(0,Number(clip.start)||0),length:Math.max(.1,Number(clip.duration)||5),fit:"contain"});
    }
    const ordered=[...tracks.entries()].sort((a,b)=>({video:0,image:1,overlay:2,voice:3,audio:4,music:5}[a[0]]??6)-({video:0,image:1,overlay:2,voice:3,audio:4,music:5}[b[0]]??6));
    const edit={timeline:{background:"#000000",tracks:ordered.map(([name,items])=>({clips:items.map(x=>({...x, ...(name==="voice"||name==="audio"||name==="music"?{asset:{...x.asset,volume:1}}:{})}))}))},output:{format:"mp4",resolution:body.resolution==="720p"?"720":"1080",aspectRatio:body.aspect_ratio==="9:16"?"9:16":"16:9",fps:body.fps===24?24:30}};
    const submitted=await submitShotstack(env,edit),jobId=id();
    await env.DB.prepare("INSERT INTO production_jobs (id,project_id,series_id,episode_id,mode,job_type,provider,model,status,prompt,input_json,output_json,provider_job_id,result_url,progress,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(jobId,project.id,timeline.series_id||null,timeline.episode_id||null,project.mode,"assembly","shotstack",(env.SHOTSTACK_ENV==="stage"?"Shotstack Stage":"Shotstack"),submitted.status==="done"?"completed":"processing","Exportação MP4: "+timeline.title,JSON.stringify(edit),JSON.stringify(submitted.raw),submitted.id,null,0,stamp(),stamp()).run();
    return json({job:await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(jobId).first(),message:"Montagem enviada para renderização MP4."},201);
  }

  if(path==="/api/production/jobs"&&request.method==="GET"){
    const project=url.searchParams.get("project_id");if(!project)throw fail("Indica project_id para consultar a fila.");
    const rows=await env.DB.prepare("SELECT * FROM production_jobs WHERE project_id=? ORDER BY created_at DESC").bind(project).all();
    return json({jobs:rows.results||[]});
  }
  if(path==="/api/production/jobs"&&request.method==="POST"){
    const body=await request.json().catch(()=>({}));
    if(!body.project_id)throw fail("Indica o projeto.");
    const project=await env.DB.prepare("SELECT id,mode FROM projects WHERE id=?").bind(body.project_id).first();
    if(!project)throw fail("Projeto não encontrado.",404);
    const mode=body.mode||project.mode;
    if(mode!==project.mode)throw fail("A modalidade do trabalho não corresponde ao projeto.");
    const type=String(body.job_type||"video");
    if(!["video","image","voice","music","storyboard","assembly"].includes(type))throw fail("Tipo de produção inválido.");
    const jobId=id(),provider=body.provider||"replicate";
    const input=body.input&&typeof body.input==="object"?body.input:{prompt:String(body.prompt||"")};
    if(!input.prompt&&!["assembly"].includes(type))throw fail("É necessário indicar uma descrição/prompt para a produção.");
    let status="draft",providerInfo={};
    if(["video","image","voice","music"].includes(type)&&(provider==="cloudflare"||provider==="replicate"||provider==="fal")){
      try{providerInfo=await startProvider(env,provider,input,type);status=providerInfo.provider_status==="succeeded"?"completed":providerInfo.provider_status==="failed"?"failed":"processing";}
      catch(error){if(error.status===409)status="waiting_provider";else throw error;}
    }else if(type!=="assembly"){status="waiting_provider";}
    await env.DB.prepare(`INSERT INTO production_jobs (id,project_id,series_id,episode_id,scene_id,mode,job_type,provider,model,status,prompt,input_json,output_json,provider_job_id,status_url,result_url,error_message,progress,created_at,updated_at,completed_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(jobId,body.project_id,body.series_id||null,body.episode_id||null,body.scene_id||null,mode,type,provider||null,providerInfo.model||null,status,String(input.prompt||""),JSON.stringify(input),JSON.stringify(providerInfo.raw||{}),providerInfo.provider_job_id||null,providerInfo.status_url||null,providerInfo.result_url||null,null,status==="completed"?100:0,stamp(),stamp(),status==="completed"?stamp():null).run();
    const steps=["Preparar entrada","Gerar conteúdo","Rever resultado","Guardar ficheiro","Concluir produção"];
    for(let i=0;i<steps.length;i++)await env.DB.prepare("INSERT INTO production_job_steps (id,job_id,step_key,title,status) VALUES (?,?,?,?,?)").bind(id(),jobId,"step_"+(i+1),steps[i],i===0?"ready":"pending").run();
    let job=await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(jobId).first();
    if(job.status==="completed"&&job.result_url&&env.MEDIA_BUCKET){try{await saveGeneratedAsset(env,job,job.result_url);job=await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(jobId).first();}catch(error){await env.DB.prepare("UPDATE production_jobs SET error_message=? WHERE id=?").bind("Geração concluída; cópia automática pendente: "+error.message,jobId).run();}}
    return json({job,provider_started:!!providerInfo.provider_job_id,message:status==="waiting_provider"?"Trabalho guardado. Configura um fornecedor compatível para iniciar a geração.":"Pedido enviado ao fornecedor; consulta o estado na fila de produção."},201);
  }
  const jobMatch=path.match(/^\/api\/production\/jobs\/([^/]+)(?:\/(refresh|resume|cancel))?$/);
  if(jobMatch){
    const job=await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(jobMatch[1]).first();
    if(!job)throw fail("Trabalho de produção não encontrado.",404);
    const action=jobMatch[2];
    if(request.method==="GET"&&!action){const steps=await env.DB.prepare("SELECT * FROM production_job_steps WHERE job_id=? ORDER BY rowid").bind(job.id).all();return json({job,steps:steps.results||[]});}
    if(request.method==="POST"&&action==="refresh"){const updated=job.provider==="shotstack"?await refreshShotstack(env,job):await refreshProvider(env,job);return json({job:updated});}
    if(request.method==="POST"&&action==="resume"){
      if(job.provider==="shotstack"){const updated=await refreshShotstack(env,job);return json({job:updated,message:"Estado da exportação verificado."});}
      if(job.status==="completed")throw fail("Este trabalho já foi concluído.");
      if(job.status==="cancelled")throw fail("Este trabalho foi cancelado. Cria um novo pedido se quiseres voltar a produzir.");
      if(job.status==="processing"||job.status==="queued"||job.status==="starting")return json({job,message:"O trabalho já está em execução."});
      if(job.status==="waiting_provider"&&["video","image","voice","music"].includes(job.job_type)&&job.provider){
        const input=parse(job.input_json,{prompt:job.prompt});
        const started=await startProvider(env,job.provider,input,job.job_type);
        const nextStatus=started.provider_status==="succeeded"?"completed":started.provider_status==="failed"?"failed":"processing";
        await env.DB.prepare("UPDATE production_jobs SET model=?,status=?,provider_job_id=?,status_url=?,result_url=?,output_json=?,progress=?,updated_at=?,completed_at=? WHERE id=?")
          .bind(started.model||null,nextStatus,started.provider_job_id||null,started.status_url||null,started.result_url||null,JSON.stringify(started.raw||{}),nextStatus==="completed"?100:0,stamp(),nextStatus==="completed"?stamp():null,job.id).run();
        let resumed=await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(job.id).first();
        if(resumed.status==="completed"&&resumed.result_url&&env.MEDIA_BUCKET){try{await saveGeneratedAsset(env,resumed,resumed.result_url);resumed=await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(job.id).first();}catch(error){await env.DB.prepare("UPDATE production_jobs SET error_message=? WHERE id=?").bind("Geração concluída; cópia automática pendente: "+error.message,job.id).run();}}
        return json({job:resumed,message:"Pedido enviado ao fornecedor."});
      }
      if(job.provider_job_id){const updated=await refreshProvider(env,job);return json({job:updated,message:"Estado do trabalho recuperado."});}
      throw fail("Este trabalho ainda não tem um pedido externo para retomar. Configura um fornecedor compatível ou cria um novo pedido.",409);
    }
    if(request.method==="POST"&&action==="cancel"){
      await env.DB.prepare("UPDATE production_jobs SET status='cancelled',updated_at=? WHERE id=? AND status NOT IN ('completed','failed')").bind(stamp(),job.id).run();
      return json({job:await env.DB.prepare("SELECT * FROM production_jobs WHERE id=?").bind(job.id).first()});
    }
  }
  if(path==="/api/production/imports"&&request.method==="GET"){
    const project=url.searchParams.get("project_id");if(!project)throw fail("Indica project_id.");
    const rows=await env.DB.prepare("SELECT id,project_id,series_id,file_name,file_type,metadata_json,created_at,length(content_text) AS characters FROM project_imports WHERE project_id=? ORDER BY created_at DESC").bind(project).all();
    return json({imports:rows.results||[]});
  }
  if(path==="/api/production/imports"&&request.method==="POST"){
    const body=await request.json().catch(()=>({}));
    if(!body.project_id||!body.file_name||!body.content_text)throw fail("Indica o projeto, nome do documento e conteúdo extraído.");
    if(String(body.content_text).length>500000)throw fail("O documento excede o limite de 500 mil caracteres.",413);
    const project=await env.DB.prepare("SELECT id FROM projects WHERE id=?").bind(body.project_id).first();if(!project)throw fail("Projeto não encontrado.",404);
    const importId=id();
    await env.DB.prepare("INSERT INTO project_imports (id,project_id,series_id,file_name,file_type,content_text,metadata_json) VALUES (?,?,?,?,?,?,?)").bind(importId,body.project_id,body.series_id||null,String(body.file_name).slice(0,240),String(body.file_type||"text/plain"),String(body.content_text),JSON.stringify(body.metadata||{})).run();
    return json({import:{id:importId,project_id:body.project_id,file_name:body.file_name,file_type:body.file_type||"text/plain",characters:String(body.content_text).length}},201);
  }
  const importMatch=path.match(/^\/api\/production\/imports\/([^/]+)$/);
  if(importMatch&&request.method==="GET"){
    const item=await env.DB.prepare("SELECT * FROM project_imports WHERE id=?").bind(importMatch[1]).first();if(!item)throw fail("Documento não encontrado.",404);
    return json({import:item});
  }
  if(importMatch&&request.method==="DELETE"){await env.DB.prepare("DELETE FROM project_imports WHERE id=?").bind(importMatch[1]).run();return json({deleted:true});}
  if(path==="/api/production/timelines"&&request.method==="GET"){
    const project=url.searchParams.get("project_id");if(!project)throw fail("Indica project_id.");
    const rows=await env.DB.prepare("SELECT * FROM hybrid_timelines WHERE project_id=? ORDER BY updated_at DESC").bind(project).all();
    return json({timelines:(rows.results||[]).map(x=>({...x,clips:parse(x.clips_json,[]),settings:parse(x.settings_json)}))});
  }
  if(path==="/api/production/timelines"&&request.method==="POST"){
    const body=await request.json().catch(()=>({}));
    if(!body.project_id||!body.title)throw fail("Indica o projeto e o nome da montagem.");
    if(!Array.isArray(body.clips)||body.clips.length>300)throw fail("A montagem deve conter uma lista válida de até 300 elementos.");
    const project=await env.DB.prepare("SELECT id,mode FROM projects WHERE id=?").bind(body.project_id).first();
    if(!project||project.mode!=="hybrid")throw fail("A linha temporal só está disponível em projetos híbridos.",409);
    const mediaTable=await env.DB.prepare('SELECT name FROM sqlite_master WHERE type="table" AND name="media_files"').first();
    if(body.clips.length&&!mediaTable)throw fail("A Biblioteca de Mídia ainda não está inicializada. Abre primeiro a biblioteca e carrega ficheiros.");
    for(const clip of body.clips){
      if(!clip.asset_id)throw fail("Cada elemento da linha temporal deve estar associado a um ficheiro da Biblioteca de Mídia.");
      const asset=await env.DB.prepare("SELECT id FROM media_files WHERE id=? AND project_id=? AND deleted_at IS NULL").bind(clip.asset_id,body.project_id).first();
      if(!asset)throw fail("Um dos ficheiros selecionados não pertence a este projeto ou está na Lixeira.",404);
    }
    const timelineId=body.id||id();
    const existing=await env.DB.prepare("SELECT id FROM hybrid_timelines WHERE id=? AND project_id=?").bind(timelineId,body.project_id).first();
    if(existing){
      await env.DB.prepare("UPDATE hybrid_timelines SET title=?,series_id=?,episode_id=?,clips_json=?,settings_json=?,updated_at=? WHERE id=?").bind(String(body.title).slice(0,160),body.series_id||null,body.episode_id||null,JSON.stringify(body.clips),JSON.stringify(body.settings||{}),stamp(),timelineId).run();
    }else{
      await env.DB.prepare("INSERT INTO hybrid_timelines (id,project_id,series_id,episode_id,title,clips_json,settings_json) VALUES (?,?,?,?,?,?,?)").bind(timelineId,body.project_id,body.series_id||null,body.episode_id||null,String(body.title).slice(0,160),JSON.stringify(body.clips),JSON.stringify(body.settings||{})).run();
    }
    return json({timeline:{id:timelineId,title:body.title,clips:body.clips,settings:body.settings||{}}},existing?200:201);
  }
  const timelineMatch=path.match(/^\/api\/production\/timelines\/([^/]+)$/);
  if(timelineMatch&&request.method==="DELETE"){await env.DB.prepare("DELETE FROM hybrid_timelines WHERE id=?").bind(timelineMatch[1]).run();return json({deleted:true});}
  if(path==="/api/production/checkpoints"&&request.method==="GET"){
    const project=url.searchParams.get("project_id");if(!project)throw fail("Indica project_id.");
    const rows=await env.DB.prepare("SELECT * FROM production_checkpoints_v2 WHERE project_id=? ORDER BY created_at DESC").bind(project).all();return json({checkpoints:(rows.results||[]).map(x=>({...x,state_json:parse(x.state_json)}))});
  }
  if(path==="/api/production/checkpoints"&&request.method==="POST"){
    const body=await request.json().catch(()=>({}));if(!body.project_id||!body.checkpoint_name)throw fail("Indica o projeto e o nome do checkpoint.");
    const checkpointId=id();await env.DB.prepare("INSERT INTO production_checkpoints_v2 (id,project_id,series_id,episode_id,scene_id,job_id,checkpoint_name,state_json) VALUES (?,?,?,?,?,?,?,?)").bind(checkpointId,body.project_id,body.series_id||null,body.episode_id||null,body.scene_id||null,body.job_id||null,String(body.checkpoint_name).slice(0,160),JSON.stringify(body.state||{})).run();
    return json({checkpoint:{id:checkpointId,checkpoint_name:body.checkpoint_name,state:body.state||{}}},201);
  }
  return json({error:"not_found",message:"Endpoint de produção não encontrado."},404);
}
