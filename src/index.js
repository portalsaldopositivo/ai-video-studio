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
      if (url.pathname === "/api/projects" && request.method === "GET") {
        if (!env.DB) {
          return json({
            error: "storage_not_configured",
            message: "A base de dados ainda não está ligada ao Worker.",
          }, 503);
        }

        try {
          const { results } = await env.DB.prepare(
            "SELECT id, title, description, mode, status, created_at, updated_at FROM projects ORDER BY updated_at DESC"
          ).all();

          return json({ projects: results || [] });
        } catch (error) {
          return json({
            error: "database_query_failed",
            message: "Não foi possível consultar os projetos.",
            detail: error.message,
          }, 500);
        }
      }

      return json({ error: "not_found" }, 404);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("AI Video Studio API is online. Static assets are not configured.", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
