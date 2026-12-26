const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      const sheetId = await env.ENV_KV.get("GOOGLE_SHEET_ID");
      return json({
        status: "ok",
        service: "vm-stock-api",
        kv_configured: Boolean(sheetId),
        timestamp: new Date().toISOString(),
      });
    }

    if (url.pathname === "/api/stocks") {
      const { results } = await env.DB.prepare(
        "SELECT * FROM stocks ORDER BY volume DESC LIMIT 50"
      ).all();
      return json({ data: results });
    }

    if (url.pathname === "/api/logs") {
      const { results } = await env.DB.prepare(
        "SELECT * FROM scrape_logs ORDER BY id DESC LIMIT 10"
      ).all();
      return json({ data: results });
    }

    return json({
      name: "VM-Stock Backend API",
      endpoints: ["/api/health", "/api/stocks", "/api/logs"],
    });
  },
};
