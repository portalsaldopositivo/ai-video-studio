const json = (data, status = 200) =>
  new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return json({
        name: "AI Video Studio",
        status: "online",
        stage: "foundation",
        storage: env.DB ? "configured" : "not_configured",
        timestamp: new Date().toISOString(),
      });
    }

    if (url.pathname.startsWith("/api/")) {
      if (url.pathname === "/api/projects" && request.method === "GET") {
        if (!env.DB) {
          return json({
            error: "storage_not_configured",
            message: "A base de dados ainda não foi ligada. Os projetos ainda não podem ser guardados no servidor.",
          }, 503);
        }

        const { results } = await env.DB.prepare(
          "SELECT id, title, mode, status, updated_at FROM projects ORDER BY updated_at DESC"
        ).all();

        return json({ projects: results || [] });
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
