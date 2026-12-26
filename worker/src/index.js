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

async function scrapeStocks(env) {
  const now = new Date().toISOString();
  try {
    const url = "https://api-finfo.vndirect.com.vn/v4/stock_prices?sort=date&size=30&q=floor:HOSE";
    const res = await fetch(url, {
      headers: { "User-Agent": "VM-Stock-Worker/1.0" },
    });
    if (!res.ok) throw new Error(`VNDirect HTTP ${res.status}`);
    const payload = await res.json();
    const rows = payload?.data || [];

    const stmt = env.DB.prepare(
      `INSERT INTO stocks (symbol, floor, price, change_val, change_pct, volume, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(symbol) DO UPDATE SET
         floor=excluded.floor,
         price=excluded.price,
         change_val=excluded.change_val,
         change_pct=excluded.change_pct,
         volume=excluded.volume,
         updated_at=excluded.updated_at`
    );

    const batch = rows.map((r) =>
      stmt.bind(
        r.code || "",
        r.floor || "HOSE",
        Number(r.close || 0),
        Number(r.change || 0),
        Number(r.pctChange || 0),
        Number(r.nmVolume || 0),
        now
      )
    );

    if (batch.length > 0) {
      await env.DB.batch(batch);
    }

    await env.DB.prepare(
      "INSERT INTO scrape_logs (source, status, rows_count, message, created_at) VALUES (?, ?, ?, ?, ?)"
    )
      .bind("vndirect", "OK", batch.length, "Scraped HOSE top 30", now)
      .run();

    return { ok: true, count: batch.length, updated_at: now };
  } catch (err) {
    await env.DB.prepare(
      "INSERT INTO scrape_logs (source, status, rows_count, message, created_at) VALUES (?, ?, ?, ?, ?)"
    )
      .bind("vndirect", "ERROR", 0, String(err.message || err), now)
      .run();
    return { ok: false, error: String(err.message || err) };
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      const sheetId = await env.ENV_KV.get("GOOGLE_SHEET_ID");
      return json({
        status: "ok",
        worker: "vm-stock-worker",
        kv_configured: Boolean(sheetId),
        timestamp: new Date().toISOString(),
      });
    }

    if (url.pathname === "/api/scrape") {
      const result = await scrapeStocks(env);
      return json(result, result.ok ? 200 : 500);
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
      name: "VM-Stock Worker API",
      endpoints: ["/api/health", "/api/scrape", "/api/stocks", "/api/logs"],
    });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(scrapeStocks(env));
  },
};
