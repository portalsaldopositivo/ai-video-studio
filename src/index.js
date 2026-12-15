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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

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
        if (url.pathname === "/api/projects" || url.pathname.startsWith("/api/projects/")) {
          return await handleProjects(request, env, url);
        }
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
