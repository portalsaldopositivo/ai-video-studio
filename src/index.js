import { handleProduction } from "./production.js";
const json = (data, status = 200) =>
  new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });

const REQUIRED_TABLES = [
  "projects",
  "series",
  "characters",
  "locations",
  "episodes",
  "scenes",
  "assets",
  "production_checkpoints",
  "project_versions",
];

const readJson = async (request, maxBytes = 65536) => {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > maxBytes) {
    throw Object.assign(new Error("O corpo do pedido é demasiado grande."), { status: 413 });
  }

  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > maxBytes) {
    throw Object.assign(new Error("O corpo do pedido é demasiado grande."), { status: 413 });
  }

  try {
    const value = JSON.parse(raw || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("O conteúdo deve ser um objeto JSON.");
    }
    return value;
  } catch (error) {
    throw Object.assign(
      new Error(error.message || "JSON inválido."),
      { status: 400 }
    );
  }
};

const cleanText = (value, field, maxLength, required = false) => {
  if (value === undefined || value === null) {
    if (required) throw Object.assign(new Error(`O campo ${field} é obrigatório.`), { status: 400 });
    return undefined;
  }
  if (typeof value !== "string") {
    throw Object.assign(new Error(`O campo ${field} deve ser texto.`), { status: 400 });
  }
  const result = value.trim();
  if (required && !result) {
    throw Object.assign(new Error(`O campo ${field} é obrigatório.`), { status: 400 });
  }
  if (result.length > maxLength) {
    throw Object.assign(new Error(`O campo ${field} excede ${maxLength} caracteres.`), { status: 400 });
  }
  return result;
};

const requireDatabase = (env) => {
  if (!env.DB) {
    throw Object.assign(new Error("A base de dados não está configurada neste ambiente."), { status: 503 });
  }
};

const handleProjects = async (request, env, url) => {
  requireDatabase(env);
  const parts = url.pathname.split("/").filter(Boolean);
  const id = parts[2];

  if (request.method === "GET" && !id) {
    const { results } = await env.DB.prepare(
      "SELECT id, title, description, mode, status, created_at, updated_at FROM projects ORDER BY updated_at DESC"
    ).all();
    return json({ projects: results || [] });
  }

  if (request.method === "POST" && !id) {
    const body = await readJson(request);
    const title = cleanText(body.title, "title", 160, true);
    const description = cleanText(body.description ?? "", "description", 2000);
    const mode = body.mode ?? "ai";
    if (!["ai", "hybrid"].includes(mode)) {
      throw Object.assign(new Error("O modo deve ser 'ai' ou 'hybrid'."), { status: 400 });
    }

    const projectId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO projects (id, title, description, mode, status) VALUES (?, ?, ?, ?, 'draft')"
    ).bind(projectId, title, description, mode).run();

    const project = await env.DB.prepare(
      "SELECT id, title, description, mode, status, created_at, updated_at FROM projects WHERE id = ?"
    ).bind(projectId).first();

    return json({ project }, 201);
  }

  if (!id || parts.length !== 3) {
    return json({ error: "not_found", message: "Endpoint não encontrado." }, 404);
  }

  if (request.method === "GET") {
    const project = await env.DB.prepare(
      "SELECT id, title, description, mode, status, created_at, updated_at FROM projects WHERE id = ?"
    ).bind(id).first();
    if (!project) return json({ error: "not_found", message: "Projeto não encontrado." }, 404);
    return json({ project });
  }

  if (request.method === "PATCH") {
    const body = await readJson(request);
    const updates = [];
    const values = [];

    if (Object.hasOwn(body, "title")) {
      updates.push("title = ?");
      values.push(cleanText(body.title, "title", 160, true));
    }
    if (Object.hasOwn(body, "description")) {
      updates.push("description = ?");
      values.push(cleanText(body.description, "description", 2000));
    }
    if (Object.hasOwn(body, "mode")) {
      if (!["ai", "hybrid"].includes(body.mode)) {
        throw Object.assign(new Error("O modo deve ser 'ai' ou 'hybrid'."), { status: 400 });
      }
      updates.push("mode = ?");
      values.push(body.mode);
    }
    if (Object.hasOwn(body, "status")) {
      if (!["draft", "in_progress", "paused", "completed", "archived"].includes(body.status)) {
        throw Object.assign(new Error("Estado do projeto inválido."), { status: 400 });
      }
      updates.push("status = ?");
      values.push(body.status);
    }

    if (!updates.length) {
      throw Object.assign(new Error("Não foram enviados campos válidos para atualizar."), { status: 400 });
    }

    updates.push("updated_at = CURRENT_TIMESTAMP");
    values.push(id);
    const result = await env.DB.prepare(
      `UPDATE projects SET ${updates.join(", ")} WHERE id = ?`
    ).bind(...values).run();

    if (!result.meta?.changes) {
      return json({ error: "not_found", message: "Projeto não encontrado." }, 404);
    }

    const project = await env.DB.prepare(
      "SELECT id, title, description, mode, status, created_at, updated_at FROM projects WHERE id = ?"
    ).bind(id).first();
    return json({ project });
  }

  if (request.method === "DELETE") {
    const result = await env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(id).run();
    if (!result.meta?.changes) {
      return json({ error: "not_found", message: "Projeto não encontrado." }, 404);
    }
    return json({ deleted: true, id });
  }

  return json({ error: "method_not_allowed" }, 405);
};


const ENTITY_CONFIG = {
  series: { table: "series", parent: "project_id", required: ["project_id", "title"], fields: ["project_id", "title", "description", "genre", "style", "bible"], json: ["bible"], timestamps: true },
  characters: { table: "characters", parent: "series_id", required: ["series_id", "name"], fields: ["series_id", "name", "personality", "appearance", "voice_profile", "reference_assets"], json: ["voice_profile", "reference_assets"], timestamps: true },
  locations: { table: "locations", parent: "series_id", required: ["series_id", "name"], fields: ["series_id", "name", "description", "visual_style", "reference_assets"], json: ["reference_assets"], timestamps: false },
  episodes: { table: "episodes", parent: "series_id", required: ["series_id", "title", "episode_number"], fields: ["series_id", "title", "episode_number", "synopsis", "status"], integer: ["episode_number"], timestamps: true },
  scenes: { table: "scenes", parent: "episode_id", required: ["episode_id", "scene_number"], fields: ["episode_id", "scene_number", "title", "description", "dialogue", "visual_prompt", "audio_config", "status"], integer: ["scene_number"], json: ["dialogue", "audio_config"], timestamps: true },
  assets: { table: "assets", parent: "project_id", required: ["project_id", "owner_type", "owner_id", "asset_type", "storage_key"], fields: ["project_id", "owner_type", "owner_id", "asset_type", "file_name", "storage_key", "metadata"], json: ["metadata"], timestamps: false },
  production_checkpoints: { table: "production_checkpoints", parent: "project_id", required: ["project_id", "stage"], fields: ["project_id", "episode_id", "scene_id", "stage", "status", "progress", "state_data", "last_error"], integer: ["progress"], json: ["state_data"], timestamps: false },
  project_versions: { table: "project_versions", parent: "project_id", required: ["project_id", "version_number", "snapshot"], fields: ["project_id", "version_number", "snapshot"], integer: ["version_number"], json: ["snapshot"], timestamps: false },
};

const encodeEntityValue = (value, field, config) => {
  if ((config.json || []).includes(field)) {
    if (typeof value === "string") {
      try { JSON.parse(value); } catch { throw Object.assign(new Error("O campo " + field + " deve conter JSON válido."), { status: 400 }); }
      return value;
    }
    try { return JSON.stringify(value); } catch { throw Object.assign(new Error("O campo " + field + " não contém JSON válido."), { status: 400 }); }
  }
  if ((config.integer || []).includes(field)) {
    if (!Number.isInteger(value)) throw Object.assign(new Error("O campo " + field + " deve ser um número inteiro."), { status: 400 });
    if (field === "progress" && (value < 0 || value > 100)) throw Object.assign(new Error("O progresso deve estar entre 0 e 100."), { status: 400 });
    return value;
  }
  return cleanText(value, field, field === "snapshot" ? 60000 : 20000, config.required.includes(field));
};


const SOFT_DELETE_TABLES = ["characters","locations","episodes","scenes"];
const ensureSoftDelete = async (env) => {
  for (const table of SOFT_DELETE_TABLES) {
    const cols = await env.DB.prepare("PRAGMA table_info(" + table + ")").all();
    if (!(cols.results || []).some(col => col.name === "deleted_at")) {
      await env.DB.prepare("ALTER TABLE " + table + " ADD COLUMN deleted_at TEXT").run();
    }
  }
};
const handleTrash = async (request, env, url) => {
  requireDatabase(env); await ensureSoftDelete(env);
  if (request.method === "GET" && url.pathname === "/api/trash") {
    const rows = [];
    for (const table of SOFT_DELETE_TABLES) {
      const label = table === "characters" || table === "locations" ? "name" : "title";
      const result = await env.DB.prepare("SELECT id, '" + table + "' AS entity_type, " + label + " AS title, deleted_at FROM " + table + " WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC").all();
      rows.push(...(result.results || []));
    }
    rows.sort((a,b) => String(b.deleted_at).localeCompare(String(a.deleted_at)));
    return json({items:rows});
  }
  const match=url.pathname.match(/^\/api\/trash\/(characters|locations|episodes|scenes)\/([^/]+)\/restore$/);
  if (request.method === "POST" && match) {
    const result=await env.DB.prepare("UPDATE "+match[1]+" SET deleted_at=NULL WHERE id=? AND deleted_at IS NOT NULL").bind(match[2]).run();
    if(!result.meta?.changes)return json({error:"not_found",message:"Elemento não encontrado na Lixeira."},404);
    return json({restored:true,id:match[2],entity_type:match[1]});
  }
  return json({error:"method_not_allowed"},405);
};
const handleReset = async (request, env, url) => {
  requireDatabase(env); await ensureSoftDelete(env);
  const match=url.pathname.match(/^\/api\/reset\/(episodes|scenes)\/([^/]+)$/);
  if(request.method!=="POST"||!match)return json({error:"method_not_allowed"},405);
  const [_,table,id]=match;
  const fields=table==="episodes"?"synopsis='', status='draft'":"description='', dialogue='[]', visual_prompt='', audio_config='{}', status='pending'";
  const result=await env.DB.prepare("UPDATE "+table+" SET "+fields+", deleted_at=NULL WHERE id=? AND deleted_at IS NULL").bind(id).run();
  if(!result.meta?.changes)return json({error:"not_found",message:"Registo não encontrado."},404);
  if(table==="scenes"){
    await env.DB.prepare("DELETE FROM scene_characters WHERE scene_id=?").bind(id).run();
    await env.DB.prepare("DELETE FROM scene_locations WHERE scene_id=?").bind(id).run();
  } else {
    await env.DB.prepare("DELETE FROM episode_characters WHERE episode_id=?").bind(id).run();
    await env.DB.prepare("DELETE FROM episode_locations WHERE episode_id=?").bind(id).run();
  }
  return json({reset:true,id,entity_type:table});
};

const handleEntity = async (request, env, url, entityName) => {
  requireDatabase(env);
  const config = ENTITY_CONFIG[entityName];
  if (SOFT_DELETE_TABLES.includes(entityName)) await ensureSoftDelete(env);
  const parts = url.pathname.split("/").filter(Boolean);
  const id = parts[2];

  if (!id && request.method === "GET") {
    const parentId = url.searchParams.get(config.parent);
    if (!parentId) throw Object.assign(new Error("Indica o parâmetro " + config.parent + " para consultar estes registos."), { status: 400 });
    const result = await env.DB.prepare("SELECT * FROM " + config.table + " WHERE " + config.parent + " = ? " + (SOFT_DELETE_TABLES.includes(entityName) ? "AND deleted_at IS NULL " : "") + "ORDER BY created_at ASC").bind(parentId).all();
    return json({ [entityName]: result.results || [] });
  }

  if (!id && request.method === "POST") {
    const body = await readJson(request);
    for (const field of config.required) {
      if (body[field] === undefined || body[field] === null || body[field] === "") throw Object.assign(new Error("O campo " + field + " é obrigatório."), { status: 400 });
    }
    const data = {};
    for (const field of config.fields) if (Object.hasOwn(body, field)) data[field] = encodeEntityValue(body[field], field, config);
    const recordId = crypto.randomUUID();
    const fields = ["id"].concat(Object.keys(data));
    const values = [recordId].concat(Object.values(data));
    const placeholders = fields.map(() => "?").join(", ");
    await env.DB.prepare("INSERT INTO " + config.table + " (" + fields.join(", ") + ") VALUES (" + placeholders + ")").bind(...values).run();
    const record = await env.DB.prepare("SELECT * FROM " + config.table + " WHERE id = ?" + (SOFT_DELETE_TABLES.includes(entityName) ? " AND deleted_at IS NULL" : "")).bind(recordId).first();
    return json({ [entityName]: record }, 201);
  }

  if (!id || parts.length !== 3) return json({ error: "not_found", message: "Endpoint não encontrado." }, 404);

  if (request.method === "GET") {
    const record = await env.DB.prepare("SELECT * FROM " + config.table + " WHERE id = ?").bind(id).first();
    if (!record) return json({ error: "not_found", message: "Registo não encontrado." }, 404);
    return json({ [entityName]: record });
  }

  if (request.method === "PATCH") {
    const body = await readJson(request);
    const updates = [];
    const values = [];
    for (const field of config.fields) {
      if (field === config.parent) continue;
      if (Object.hasOwn(body, field)) {
        updates.push(field + " = ?");
        values.push(encodeEntityValue(body[field], field, config));
      }
    }
    if (!updates.length) throw Object.assign(new Error("Não foram enviados campos editáveis para atualizar."), { status: 400 });
    if (config.timestamps) updates.push("updated_at = CURRENT_TIMESTAMP");
    values.push(id);
    const result = await env.DB.prepare("UPDATE " + config.table + " SET " + updates.join(", ") + " WHERE id = ?" + (SOFT_DELETE_TABLES.includes(entityName) ? " AND deleted_at IS NULL" : "")).bind(...values).run();
    if (!result.meta?.changes) return json({ error: "not_found", message: "Registo não encontrado." }, 404);
    const record = await env.DB.prepare("SELECT * FROM " + config.table + " WHERE id = ?").bind(id).first();
    return json({ [entityName]: record });
  }

  if (request.method === "DELETE" && SOFT_DELETE_TABLES.includes(entityName)) {
    const result = await env.DB.prepare("UPDATE " + config.table + " SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL").bind(id).run();
    if (!result.meta?.changes) return json({error:"not_found",message:"Registo não encontrado."},404);
    return json({deleted:true, recoverable:true, id});
  }
  return json({ error: "method_not_allowed", message: "Aceita GET, POST e PATCH. A eliminação está desativada nesta fase para proteger os dados." }, 405);
};

const RELATION_CONFIG = {
  "episode-locations": { table: "episode_locations", owner: "episode_id", target: "location_id", targetTable: "locations" },
  "scene-cast": { table: "scene_characters", owner: "scene_id", target: "character_id", targetTable: "characters" },
  "scene-location": { table: "scene_locations", owner: "scene_id", target: "location_id", targetTable: "locations" },
};
const handleRelations = async (request, env, url, name) => {
  requireDatabase(env); const c = RELATION_CONFIG[name];
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS " + c.table + " (id TEXT PRIMARY KEY, " + c.owner + " TEXT NOT NULL, " + c.target + " TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(" + c.owner + ", " + c.target + "))").run();
  if (request.method === "GET") {
    const ownerId=url.searchParams.get(c.owner); if(!ownerId) throw Object.assign(new Error("Indica o identificador do registo."),{status:400});
    const q="SELECT r.id, r."+c.owner+", r."+c.target+", t.name, t.appearance, t.personality, t.voice_profile, t.visual_style, t.description FROM "+c.table+" r JOIN "+c.targetTable+" t ON t.id=r."+c.target+" WHERE r."+c.owner+"=? AND t.deleted_at IS NULL ORDER BY t.name";
    const result=await env.DB.prepare(q).bind(ownerId).all(); return json({items:result.results||[]});
  }
  if(request.method==="POST"){
    const body=await readJson(request), ownerId=cleanText(body.owner_id,"owner_id",80,true);
    const ids=Array.isArray(body.ids)?[...new Set(body.ids.filter(x=>typeof x==="string"&&x.trim()))]:[];
    if(ids.length>50) throw Object.assign(new Error("Podes associar no máximo 50 elementos."),{status:400});
    const ownerTable=name==="episode-locations"?"episodes":"scenes";
    const owner=await env.DB.prepare("SELECT id, series_id FROM "+ownerTable+" WHERE id=? AND deleted_at IS NULL").bind(ownerId).first();
    if(!owner) throw Object.assign(new Error("Episódio ou cena não encontrado."),{status:404});
    for(const id of ids){const target=await env.DB.prepare("SELECT id, series_id FROM "+c.targetTable+" WHERE id=? AND deleted_at IS NULL").bind(id).first();if(!target||target.series_id!==owner.series_id)throw Object.assign(new Error("Os elementos devem pertencer à mesma série."),{status:400});}
    await env.DB.prepare("DELETE FROM "+c.table+" WHERE "+c.owner+"=?").bind(ownerId).run();
    for(const id of ids) await env.DB.prepare("INSERT OR IGNORE INTO "+c.table+" (id,"+c.owner+","+c.target+") VALUES (?,?,?)").bind(crypto.randomUUID(),ownerId,id).run();
    return json({saved:true,count:ids.length});
  }
  return json({error:"method_not_allowed"},405);
};
const handleEpisodeCharacters = async (request, env, url) => {
  requireDatabase(env);
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS episode_characters (id TEXT PRIMARY KEY, episode_id TEXT NOT NULL, character_id TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(episode_id, character_id))").run();
  const linkId = url.pathname.split("/").filter(Boolean)[2];
  if (request.method === "GET" && !linkId) {
    const episodeId = url.searchParams.get("episode_id");
    if (!episodeId) throw Object.assign(new Error("Indica o parâmetro episode_id."), { status: 400 });
    const { results } = await env.DB.prepare("SELECT ec.id, ec.episode_id, ec.character_id, c.name, c.appearance, c.personality, c.voice_profile, c.reference_assets FROM episode_characters ec JOIN characters c ON c.id = ec.character_id WHERE ec.episode_id = ? AND c.deleted_at IS NULL ORDER BY c.name ASC").bind(episodeId).all();
    return json({ episode_characters: results || [] });
  }
  if (request.method === "POST" && !linkId) {
    const body = await readJson(request);
    if (!body.episode_id || !body.character_id) throw Object.assign(new Error("Seleciona o episódio e a personagem."), { status: 400 });
    const valid = await env.DB.prepare("SELECT e.id FROM episodes e JOIN characters c ON c.series_id = e.series_id WHERE e.id = ? AND c.id = ? AND e.deleted_at IS NULL AND c.deleted_at IS NULL").bind(body.episode_id, body.character_id).first();
    if (!valid) throw Object.assign(new Error("A personagem deve pertencer à mesma série do episódio."), { status: 400 });
    const id = crypto.randomUUID();
    await env.DB.prepare("INSERT OR IGNORE INTO episode_characters (id, episode_id, character_id) VALUES (?, ?, ?)").bind(id, body.episode_id, body.character_id).run();
    const record = await env.DB.prepare("SELECT ec.id, ec.episode_id, ec.character_id, c.name FROM episode_characters ec JOIN characters c ON c.id = ec.character_id WHERE ec.episode_id = ? AND ec.character_id = ?").bind(body.episode_id, body.character_id).first();
    return json({ episode_character: record }, 201);
  }
  if (request.method === "DELETE" && linkId) {
    const result = await env.DB.prepare("DELETE FROM episode_characters WHERE id = ?").bind(linkId).run();
    if (!result.meta?.changes) return json({ error: "not_found", message: "Associação não encontrada." }, 404);
    return json({ removed: true, id: linkId });
  }
  return json({ error: "method_not_allowed" }, 405);
};



const MEDIA_MAX_BYTES = 25 * 1024 * 1024;
const MEDIA_TYPES = {
  image: new Set(["image/jpeg","image/png","image/webp","image/gif"]),
  video: new Set(["video/mp4","video/webm","video/quicktime"]),
  audio: new Set(["audio/mpeg","audio/mp4","audio/wav","audio/x-wav","audio/ogg","audio/webm"])
};
const ensureMediaTable = async (env) => {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS media_files (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, owner_type TEXT NOT NULL,
    owner_id TEXT NOT NULL, asset_type TEXT NOT NULL, file_name TEXT NOT NULL,
    storage_key TEXT NOT NULL UNIQUE, content_type TEXT NOT NULL, file_size INTEGER NOT NULL,
    metadata TEXT DEFAULT '{}', created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP, deleted_at TEXT
  )`).run();
};
const validateMediaOwner = async (env, projectId, ownerType, ownerId) => {
  const queries = {
    project: ["SELECT id FROM projects WHERE id = ?", projectId],
    series: ["SELECT id FROM series WHERE id = ? AND project_id = ?", ownerId, projectId],
    character: ["SELECT c.id FROM characters c JOIN series s ON s.id=c.series_id WHERE c.id=? AND s.project_id=? AND c.deleted_at IS NULL", ownerId, projectId],
    location: ["SELECT l.id FROM locations l JOIN series s ON s.id=l.series_id WHERE l.id=? AND s.project_id=? AND l.deleted_at IS NULL", ownerId, projectId],
    episode: ["SELECT e.id FROM episodes e JOIN series s ON s.id=e.series_id WHERE e.id=? AND s.project_id=? AND e.deleted_at IS NULL", ownerId, projectId],
    scene: ["SELECT sc.id FROM scenes sc JOIN episodes e ON e.id=sc.episode_id JOIN series s ON s.id=e.series_id WHERE sc.id=? AND s.project_id=? AND sc.deleted_at IS NULL AND e.deleted_at IS NULL", ownerId, projectId]
  };
  const spec=queries[ownerType];
  if(ownerType==="project" && ownerId!==projectId) throw Object.assign(new Error("O destino do projeto é inválido."),{status:400});
  if(!spec) throw Object.assign(new Error("Tipo de destino inválido."),{status:400});
  const stmt=ownerType==="project"?env.DB.prepare(spec[0]).bind(spec[1]):env.DB.prepare(spec[0]).bind(spec[1],spec[2]);
  if(!(await stmt.first())) throw Object.assign(new Error("O destino escolhido não pertence a este projeto ou já não está disponível."),{status:404});
};
const safeMediaName = (name) => String(name||"ficheiro").replaceAll("/", "_").replaceAll("\\", "_").replace(/[\u0000-\u001f\u007f]/g, "_").replace(/[^\p{L}\p{N}._() -]/gu, "_").slice(0,150) || "ficheiro";
const readMediaForm = async (request) => {
  const length=Number(request.headers.get("content-length")||0);
  if(length>MEDIA_MAX_BYTES+1024*1024) throw Object.assign(new Error("O ficheiro ultrapassa o limite de 25 MB."),{status:413});
  const form=await request.formData();
  const file=form.get("file");
  if(!file || typeof file.arrayBuffer!=="function" || !file.size) throw Object.assign(new Error("Escolhe um ficheiro válido."),{status:400});
  if(file.size>MEDIA_MAX_BYTES) throw Object.assign(new Error("Cada ficheiro pode ter no máximo 25 MB."),{status:413});
  const type=String(file.type||"").toLowerCase();
  const kind=Object.keys(MEDIA_TYPES).find(k=>MEDIA_TYPES[k].has(type));
  if(!kind) throw Object.assign(new Error("Formato não suportado. Usa imagens JPG, PNG, WEBP ou GIF; vídeos MP4, WEBM ou MOV; áudio MP3, M4A, WAV, OGG ou WEBM."),{status:415});
  return {form,file,type,kind};
};
const handleMedia = async (request,env,url) => {
  requireDatabase(env);
  if(!env.MEDIA_BUCKET) throw Object.assign(new Error("O armazenamento R2 não está ligado neste ambiente."),{status:503});
  await ensureMediaTable(env);
  await ensureSoftDelete(env);
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS media_attachments (id TEXT PRIMARY KEY, media_id TEXT NOT NULL, owner_type TEXT NOT NULL, owner_id TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(media_id,owner_type,owner_id))").run();
  const parts=url.pathname.split("/").filter(Boolean);
  if(url.pathname==="/api/media/upload" && request.method==="POST"){
    const {form,file,type,kind}=await readMediaForm(request);
    const head=new Uint8Array(await file.slice(0,16).arrayBuffer());
    const sig=(...bytes)=>bytes.every((v,i)=>head[i]===v);
    const validSignature=kind==="image" && (
      (type==="image/jpeg"&&sig(0xff,0xd8,0xff)) ||
      (type==="image/png"&&sig(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a)) ||
      (type==="image/webp"&&String.fromCharCode(...head.slice(0,4))==="RIFF"&&String.fromCharCode(...head.slice(8,12))==="WEBP") ||
      (type==="image/gif"&&["GIF87a","GIF89a"].includes(String.fromCharCode(...head.slice(0,6))))
    ) || kind==="video" && (
      (type==="video/webm"&&sig(0x1a,0x45,0xdf,0xa3)) ||
      (["video/mp4","video/quicktime"].includes(type)&&String.fromCharCode(...head.slice(4,8))==="ftyp")
    ) || kind==="audio" && (
      (type==="audio/wav"||type==="audio/x-wav") ? String.fromCharCode(...head.slice(0,4))==="RIFF"&&String.fromCharCode(...head.slice(8,12))==="WAVE" :
      type==="audio/ogg" ? String.fromCharCode(...head.slice(0,4))==="OggS" :
      type==="audio/webm" ? sig(0x1a,0x45,0xdf,0xa3) :
      type==="audio/mp4" ? String.fromCharCode(...head.slice(4,8))==="ftyp" :
      type==="audio/mpeg" ? (String.fromCharCode(...head.slice(0,3))==="ID3" || head[0]===0xff&&(head[1]&0xe0)===0xe0) : false
    );
    if(!validSignature)throw Object.assign(new Error("O conteúdo do ficheiro não corresponde ao formato declarado."),{status:415});
    const projectId=cleanText(form.get("project_id"),"project_id",80,true);
    const ownerType=cleanText(form.get("owner_type"),"owner_type",30,true);
    const ownerId=cleanText(form.get("owner_id"),"owner_id",80,true);
    await validateMediaOwner(env,projectId,ownerType,ownerId);
    const id=crypto.randomUUID(), key="media/"+projectId+"/"+id;
    const fileName=safeMediaName(file.name);
    await env.MEDIA_BUCKET.put(key,await file.arrayBuffer(),{httpMetadata:{contentType:type,cacheControl:"private, no-store"}});
    try{
      await env.DB.prepare("INSERT INTO media_files (id,project_id,owner_type,owner_id,asset_type,file_name,storage_key,content_type,file_size,metadata) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(id,projectId,ownerType,ownerId,kind,fileName,key,type,file.size,JSON.stringify({lastModified:file.lastModified||null})).run();
      await env.DB.prepare("INSERT OR IGNORE INTO media_attachments (id,media_id,owner_type,owner_id) VALUES (?,?,?,?)").bind(crypto.randomUUID(),id,ownerType,ownerId).run();
    }catch(error){await env.MEDIA_BUCKET.delete(key);throw error;}
    return json({media:{id,project_id:projectId,owner_type:ownerType,owner_id:ownerId,asset_type:kind,file_name:fileName,content_type:type,file_size:file.size,created_at:new Date().toISOString()}},201);
  }
  if(url.pathname==="/api/media" && request.method==="GET"){
    const projectId=url.searchParams.get("project_id");
    if(!projectId) throw Object.assign(new Error("Indica o projeto para consultar a Biblioteca de Mídia."),{status:400});
    const kind=url.searchParams.get("type");
    const ownerType=url.searchParams.get("owner_type");
    const clauses=["project_id = ?","deleted_at IS NULL"], values=[projectId];
    if(kind && ["image","video","audio"].includes(kind)){clauses.push("asset_type = ?");values.push(kind);}
    if(ownerType){clauses.push("owner_type = ?");values.push(ownerType);}
    const {results}=await env.DB.prepare("SELECT m.id,m.project_id,m.owner_type,m.owner_id,m.asset_type,m.file_name,m.content_type,m.file_size,m.created_at,m.updated_at,(SELECT COUNT(*) FROM media_attachments a WHERE a.media_id=m.id) AS attachment_count FROM media_files m WHERE "+clauses.join(" AND ")+" ORDER BY m.created_at DESC").bind(...values).all();
    return json({media:results||[],max_file_size:MEDIA_MAX_BYTES});
  }
  if(url.pathname==="/api/media/trash" && request.method==="GET"){
    const projectId=url.searchParams.get("project_id");
    if(!projectId) throw Object.assign(new Error("Indica o projeto."),{status:400});
    const {results}=await env.DB.prepare("SELECT id,project_id,owner_type,owner_id,asset_type,file_name,content_type,file_size,deleted_at FROM media_files WHERE project_id=? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC").bind(projectId).all();
    return json({media:results||[]});
  }
    const attachMatch=url.pathname.match(/^\/api\/media\/([^/]+)\/attach$/);
  if(attachMatch && request.method==="POST"){
    const body=await readJson(request,4096);
    const ownerType=cleanText(body.owner_type,"owner_type",30,true), ownerId=cleanText(body.owner_id,"owner_id",80,true);
    const item=await env.DB.prepare("SELECT id,project_id FROM media_files WHERE id=? AND deleted_at IS NULL").bind(attachMatch[1]).first();
    if(!item)return json({error:"not_found",message:"Ficheiro não encontrado."},404);
    await validateMediaOwner(env,item.project_id,ownerType,ownerId);
    await env.DB.prepare("INSERT OR IGNORE INTO media_attachments (id,media_id,owner_type,owner_id) VALUES (?,?,?,?)").bind(crypto.randomUUID(),item.id,ownerType,ownerId).run();
    return json({attached:true,media_id:item.id,owner_type:ownerType,owner_id:ownerId});
  }
  const fileMatch=url.pathname.match(/^\/api\/media\/([^/]+)\/file$/);
  if(fileMatch && request.method==="GET"){
    const item=await env.DB.prepare("SELECT * FROM media_files WHERE id=? AND deleted_at IS NULL").bind(fileMatch[1]).first();
    if(!item) return json({error:"not_found",message:"Ficheiro não encontrado."},404);
    const object=await env.MEDIA_BUCKET.get(item.storage_key);
    if(!object) return json({error:"not_found",message:"O ficheiro não existe no armazenamento."},404);
    return new Response(object.body,{headers:{
      "content-type":item.content_type,"content-length":String(item.file_size),
      "content-disposition":"inline; filename*=UTF-8''"+encodeURIComponent(item.file_name),
      "cache-control":"private, no-store","x-content-type-options":"nosniff"
    }});
  }
    const restoreMatch=url.pathname.match(/^\/api\/media\/([^/]+)\/restore$/);
  if(restoreMatch && request.method==="POST"){
    const result=await env.DB.prepare("UPDATE media_files SET deleted_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND deleted_at IS NOT NULL").bind(restoreMatch[1]).run();
    if(!result.meta?.changes)return json({error:"not_found",message:"Ficheiro não encontrado na Lixeira."},404);
    return json({restored:true,id:restoreMatch[1]});
  }
    const replaceMatch=url.pathname.match(/^\/api\/media\/([^/]+)\/replace$/);
  if(replaceMatch && request.method==="POST"){
    const old=await env.DB.prepare("SELECT * FROM media_files WHERE id=? AND deleted_at IS NULL").bind(replaceMatch[1]).first();
    if(!old)return json({error:"not_found",message:"Ficheiro não encontrado."},404);
    const {file,type,kind}=await readMediaForm(request);
    if(kind!==old.asset_type)throw Object.assign(new Error("A substituição deve manter o mesmo tipo de mídia."),{status:400});
    const key="media/"+old.project_id+"/"+crypto.randomUUID();
    await env.MEDIA_BUCKET.put(key,await file.arrayBuffer(),{httpMetadata:{contentType:type,cacheControl:"private, no-store"}});
    try{
      await env.DB.prepare("UPDATE media_files SET file_name=?,storage_key=?,content_type=?,file_size=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .bind(safeMediaName(file.name),key,type,file.size,old.id).run();
    }catch(error){await env.MEDIA_BUCKET.delete(key);throw error;}
    await env.MEDIA_BUCKET.delete(old.storage_key);
    return json({replaced:true,id:old.id});
  }
    const idMatch=url.pathname.match(/^\/api\/media\/([^/]+)$/);
  if(idMatch && request.method==="DELETE"){
    const result=await env.DB.prepare("UPDATE media_files SET deleted_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND deleted_at IS NULL").bind(idMatch[1]).run();
    if(!result.meta?.changes)return json({error:"not_found",message:"Ficheiro não encontrado."},404);
    return json({deleted:true,recoverable:true,id:idMatch[1]});
  }
  return json({error:"not_found",message:"Endpoint de mídia não encontrado."},404);
};

const getCookie = (request, name) => {
  const raw = request.headers.get("Cookie") || "";
  const item = raw.split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : "";
};
const sessionCookie = (value, maxAge) => new Response(null, {headers:{
  "set-cookie": "studio_session=" + value + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + maxAge
}});
const sessionKey = async (secret) => crypto.subtle.importKey(
  "raw", new TextEncoder().encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign","verify"]
);
const signSession = async (expiry, secret) => {
  const key=await sessionKey(secret);
  const sig=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(String(expiry))));
  let binary=""; for(const byte of sig) binary+=String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
};
const validSession = async (request, secret) => {
  const value=getCookie(request,"studio_session");
  const match=value.match(/^(\d{10,})\.([A-Za-z0-9_-]+)$/);
  if(!match || Number(match[1])<Math.floor(Date.now()/1000)) return false;
  const expected=await signSession(match[1],secret);
  return expected===match[2];
};
const handleAuth = async (request, env, url) => {
  const secret=env.STUDIO_ACCESS_PASSWORD;
  if(url.pathname==="/api/auth/session" && request.method==="GET"){
    if(!secret)return json({authenticated:false,configured:false},503);
    return json({authenticated:await validSession(request,secret),configured:true});
  }
  if(url.pathname==="/api/auth/login" && request.method==="POST"){
    if(!secret)return json({error:"not_configured",message:"A senha privada ainda não foi configurada na Cloudflare."},503);
    if(request.headers.get("Origin")!==url.origin)return json({error:"forbidden",message:"Origem não autorizada."},403);
    const body=await readJson(request,4096);
    const password=typeof body.password==="string"?body.password:"";
    const a=new TextEncoder().encode(password),b=new TextEncoder().encode(secret);
    let diff=a.length^b.length; for(let i=0;i<Math.max(a.length,b.length);i++)diff|=(a[i]||0)^(b[i]||0);
    if(diff!==0)return json({error:"unauthorized",message:"Senha incorreta."},401);
    const expiry=Math.floor(Date.now()/1000)+43200;
    const signature=await signSession(expiry,secret);
    return new Response(JSON.stringify({authenticated:true}),{headers:{
      "content-type":"application/json; charset=utf-8","cache-control":"no-store",
      "set-cookie":"studio_session="+expiry+"."+signature+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200"
    }});
  }
  if(url.pathname==="/api/auth/logout" && request.method==="POST"){
    if(request.headers.get("Origin")!==url.origin)return json({error:"forbidden",message:"Origem não autorizada."},403);
    return new Response(JSON.stringify({authenticated:false}),{headers:{
      "content-type":"application/json; charset=utf-8","cache-control":"no-store",
      "set-cookie":"studio_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0"
    }});
  }
  return json({error:"not_found",message:"Endpoint não encontrado."},404);
};

async function servePublicMedia(request,env,url){
  const match=url.pathname.match(/^\/media-public\/([^/]+)$/);
  if(!match||request.method!=="GET")return new Response("Not found",{status:404});
  const secret=env.MEDIA_SIGNING_SECRET||env.STUDIO_ACCESS_PASSWORD;
  const expires=Number(url.searchParams.get("expires")||0),signature=url.searchParams.get("signature")||"";
  const now=Math.floor(Date.now()/1000);
  if(!secret||!Number.isInteger(expires)||expires<now||expires>now+3700)return new Response("Link expired",{status:403});
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  let raw=signature.replace(/-/g,"+").replace(/_/g,"/");
  raw+="=".repeat((4-raw.length%4)%4);
  let sig;try{sig=Uint8Array.from(atob(raw),c=>c.charCodeAt(0));}catch{return new Response("Forbidden",{status:403});}
  const valid=await crypto.subtle.verify("HMAC",key,sig,new TextEncoder().encode(decodeURIComponent(match[1])+"."+expires));
  if(!valid||!env.DB||!env.MEDIA_BUCKET)return new Response("Forbidden",{status:403});
  const item=await env.DB.prepare("SELECT * FROM media_files WHERE id=? AND deleted_at IS NULL").bind(decodeURIComponent(match[1])).first();
  if(!item)return new Response("Not found",{status:404});
  const object=await env.MEDIA_BUCKET.get(item.storage_key);
  if(!object)return new Response("Not found",{status:404});
  return new Response(object.body,{headers:{"content-type":item.content_type,"content-length":String(item.file_size),"cache-control":"private, max-age=300","x-content-type-options":"nosniff"}});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if(url.pathname.startsWith("/media-public/"))return await servePublicMedia(request,env,url);

    if (url.pathname.startsWith("/api/auth/")) return await handleAuth(request, env, url);
    if (url.pathname.startsWith("/api/") && url.pathname !== "/api/health") {
      if (!env.STUDIO_ACCESS_PASSWORD) {
        return json({error:"not_configured",message:"Configura STUDIO_ACCESS_PASSWORD nos Secrets da Cloudflare."},503);
      }
      if (!(await validSession(request,env.STUDIO_ACCESS_PASSWORD))) {
        return json({error:"unauthorized",message:"Inicia sessão para continuar."},401);
      }
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      const checks = {
        worker: "online",
        database: env.DB ? "binding_detected" : "not_configured",
        media_storage: env.MEDIA_BUCKET ? "binding_detected" : "not_configured",
        public_assets: env.ASSETS ? "configured" : "not_configured",
      };

      if (env.DB) {
        try {
          const result = await env.DB.prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
          ).all();
          const existing = new Set((result.results || []).map((row) => row.name));
          checks.database = "connected";
          checks.tables = Object.fromEntries(
            REQUIRED_TABLES.map((name) => [name, existing.has(name)])
          );
          checks.missing_tables = REQUIRED_TABLES.filter((name) => !existing.has(name));
        } catch (error) {
          checks.database = "error";
          checks.database_error = error.message;
        }
      }

      if (env.MEDIA_BUCKET) {
        try {
          await env.MEDIA_BUCKET.list({ limit: 1 });
          checks.media_storage = "connected";
        } catch (error) {
          checks.media_storage = "error";
          checks.media_storage_error = error.message;
        }
      }

      const ready =
        checks.database === "connected" &&
        checks.media_storage === "connected" &&
        (checks.missing_tables || []).length === 0;

      return json({
        name: "AI Video Studio",
        status: "online",
        stage: ready ? "storage_ready" : "storage_setup",
        checks,
        timestamp: new Date().toISOString(),
      });
    }

    if (url.pathname.startsWith("/api/")) {
      try {
        if (url.pathname.startsWith("/api/production/")) return await handleProduction(request, env, url);
        if (url.pathname === "/api/media" || url.pathname.startsWith("/api/media/")) return await handleMedia(request, env, url);
        if (url.pathname === "/api/trash" || url.pathname.startsWith("/api/trash/")) return await handleTrash(request, env, url);
        if (url.pathname.startsWith("/api/reset/")) return await handleReset(request, env, url);
        if (url.pathname === "/api/projects" || url.pathname.startsWith("/api/projects/")) {
          return await handleProjects(request, env, url);
        }
        const relationMatch = url.pathname.match(/^\/api\/(episode-locations|scene-cast|scene-location)$/);
        if (relationMatch) return await handleRelations(request, env, url, relationMatch[1]);
        if (url.pathname === "/api/episode-characters" || url.pathname.startsWith("/api/episode-characters/")) return await handleEpisodeCharacters(request, env, url);
        const entityMatch = url.pathname.match(/^\/api\/(series|characters|locations|episodes|scenes|assets|production_checkpoints|project_versions)(?:\/[^/]+)?$/);
        if (entityMatch) return await handleEntity(request, env, url, entityMatch[1]);
        return json({ error: "not_found", message: "Endpoint não encontrado." }, 404);
      } catch (error) {
        const status = error.status || 500;
        return json({
          error: status === 500 ? "internal_error" : "request_error",
          message: status === 500 ? "Não foi possível concluir a operação." : error.message,
          ...(status === 500 ? {} : {}),
        }, status);
      }
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("AI Video Studio API is online. Static assets are not configured.", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
