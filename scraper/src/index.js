const NEWS_SOURCES = [
  { name: "CafeF", url: "https://cafef.vn/thi-truong-chung-khoan.rss" },
  { name: "VnExpress", url: "https://vnexpress.net/rss/kinh-doanh.rss" },
  { name: "Vietstock", url: "https://vietstock.vn/144/chung-khoan.rss" },
];

const MACRO_KW = [
  "fed", "fomc", "lai suat", "ty gia", "lam phat", "cpi", "ppi", "gdp", "pmi",
  "ngan hang nha nuoc", "nhnn", "chinh sach tien te", "dau tu cong", "thue",
  "ngan sach", "trai phieu chinh phu", "gia vang", "dau tho", "gia dau",
  "xuat khau", "nhap khau", "kinh te", "vi mo", "fdi", "giai ngan", "tin dung",
  "no xau", "quoc hoi", "chinh phu", "kinh te my", "trung quoc", "chau au",
];

const MARKET_KW = [
  "chung khoan", "vn-index", "vnindex", "vn30", "hose", "hnx", "upcom",
  "co phieu", "thi truong", "khoi ngoai", "tu doanh", "margin", "thanh khoan",
  "dong tien", "nha dau tu", "bat day", "mua rong", "ban rong", "phien",
  "etf", "niem yet", "tang diem", "giam diem", "dieu chinh", "hoi phuc",
];

const SECTOR_KW = [
  "nganh", "bat dong san", "ngan hang", "thep", "ban le", "dau khi", "xay dung",
  "cang bien", "van tai", "cong nghe", "hoa chat", "phan bon", "cao su",
  "det may", "thuy san", "thuc pham", "dien", "logistics", "hang khong", "bao hiem",
];

function normalizeText(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

function classifyNews(title) {
  const norm = normalizeText(title);
  if (MACRO_KW.some((k) => norm.includes(k))) return "Vĩ mô";
  if (SECTOR_KW.some((k) => norm.includes(k))) return "Ngành";
  if (MARKET_KW.some((k) => norm.includes(k))) return "Thị trường";
  return "Khác";
}

function decodeXml(str) {
  return String(str || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function parseRssItems(xml, sourceName) {
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);
    const dateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    const title = decodeXml(titleMatch?.[1] || "");
    const link = decodeXml(linkMatch?.[1] || "");
    const pubDate = decodeXml(dateMatch?.[1] || "");
    if (title && link) {
      items.push({
        source: sourceName,
        title,
        link,
        pub_date: pubDate,
        category: classifyNews(title),
      });
    }
  }
  return items;
}

function base64UrlEncode(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getGoogleAccessToken(saJsonStr) {
  const sa = JSON.parse(saJsonStr);
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: "https://oauth2.googleapis.com/token",
      exp: now + 3600,
      iat: now,
    })
  );
  const unsigned = `${header}.${claim}`;

  const pem = sa.private_key
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  const keyBuf = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    keyBuf.buffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cryptoKey, new TextEncoder().encode(unsigned));
  const jwt = `${unsigned}.${base64UrlEncode(sig)}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
  });
  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) throw new Error("Google OAuth failed: " + JSON.stringify(tokenData));
  return tokenData.access_token;
}

async function ensureMonthlySheet(accessToken, sheetId, tabName) {
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const meta = await metaRes.json();
  const exists = (meta.sheets || []).some((s) => s.properties?.title === tabName);
  if (exists) return;

  await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      requests: [{ addSheet: { properties: { title: tabName } } }],
    }),
  });

  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(tabName)}!A1:append?valueInputOption=USER_ENTERED`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        values: [["STT", "Tiêu đề", "Phân loại", "Nguồn", "Link", "Thời gian đăng"]],
      }),
    }
  );
}

async function appendRowsToSheet(accessToken, sheetId, tabName, rows) {
  if (!rows.length) return;
  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(tabName)}!A1:append?valueInputOption=USER_ENTERED`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values: rows }),
    }
  );
}

function formatVnDate(dateStr) {
  const d = new Date(dateStr || Date.now());
  if (isNaN(d.getTime())) return String(dateStr || "");
  const vn = new Date(d.getTime() + 7 * 3600 * 1000);
  const dd = String(vn.getUTCDate()).padStart(2, "0");
  const mm = String(vn.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = vn.getUTCFullYear();
  const hh = String(vn.getUTCHours()).padStart(2, "0");
  const min = String(vn.getUTCMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function getVnTimeParts() {
  const vnDate = new Date(Date.now() + 7 * 3600 * 1000);
  const yyyy = vnDate.getUTCFullYear();
  const mm = String(vnDate.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(vnDate.getUTCDate()).padStart(2, "0");
  const hh = String(vnDate.getUTCHours()).padStart(2, "0");
  const min = String(vnDate.getUTCMinutes()).padStart(2, "0");
  return {
    tabName: `Thang_${mm}_${yyyy}`,
    vnTimestamp: `${yyyy}-${mm}-${dd} ${hh}:${min}`,
  };
}

async function scrapeNewsAndSyncSheet(env) {
  const { tabName, vnTimestamp } = getVnTimeParts();
  const allItems = [];

  for (const src of NEWS_SOURCES) {
    try {
      const res = await fetch(src.url, { headers: { "User-Agent": "VM-Stock-Scraper/1.0" } });
      if (res.ok) {
        const xml = await res.text();
        allItems.push(...parseRssItems(xml, src.name).slice(0, 15));
      }
    } catch (_) {}
  }

  const newRowsForSheet = [];
  for (const item of allItems) {
    const info = await env.DB.prepare(
      "INSERT OR IGNORE INTO news (link, title, source, category, pub_date, scraped_at) VALUES (?, ?, ?, ?, ?, ?)"
    )
      .bind(item.link, item.title, item.source, item.category, item.pub_date, vnTimestamp)
      .run();

    if (info.meta?.changes > 0) {
      newRowsForSheet.push([
        "=ROW()-1",
        item.title,
        item.category,
        item.source,
        item.link,
        formatVnDate(item.pub_date),
      ]);
    }
  }

  let sheetSynced = 0;
  const sheetId = await env.ENV_KV.get("NEWS_SHEET_ID");
  if (sheetId && env.GOOGLE_SERVICE_ACCOUNT_JSON && newRowsForSheet.length > 0) {
    const token = await getGoogleAccessToken(env.GOOGLE_SERVICE_ACCOUNT_JSON);
    await ensureMonthlySheet(token, sheetId, tabName);
    await appendRowsToSheet(token, sheetId, tabName, newRowsForSheet);
    sheetSynced = newRowsForSheet.length;
  }

  await env.DB.prepare(
    "INSERT INTO scrape_logs (source, status, rows_count, message, created_at) VALUES (?, ?, ?, ?, ?)"
  )
    .bind("rss_news", "OK", sheetSynced, `Tab ${tabName}: +${sheetSynced} tin mới`, vnTimestamp)
    .run();

  return { ok: true, fetched: allItems.length, new_added: sheetSynced, tab: tabName };
}

async function scrapeStocks(env) {
  const now = new Date().toISOString();
  try {
    const url = "https://api-finfo.vndirect.com.vn/v4/stock_prices?sort=date&size=30&q=floor:HOSE";
    const res = await fetch(url, { headers: { "User-Agent": "VM-Stock-Scraper/1.0" } });
    if (!res.ok) throw new Error(`VNDirect HTTP ${res.status}`);
    const payload = await res.json();
    const rows = payload?.data || [];

    const stmt = env.DB.prepare(
      `INSERT INTO stocks (symbol, floor, price, change_val, change_pct, volume, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(symbol) DO UPDATE SET
         floor=excluded.floor, price=excluded.price, change_val=excluded.change_val,
         change_pct=excluded.change_pct, volume=excluded.volume, updated_at=excluded.updated_at`
    );

    const batch = rows.map((r) =>
      stmt.bind(r.code || "", r.floor || "HOSE", Number(r.close || 0), Number(r.change || 0), Number(r.pctChange || 0), Number(r.nmVolume || 0), now)
    );
    if (batch.length > 0) await env.DB.batch(batch);
    return { ok: true, count: batch.length };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/run") {
      const [stocks, news] = await Promise.all([scrapeStocks(env), scrapeNewsAndSyncSheet(env)]);
      return new Response(JSON.stringify({ stocks, news }), {
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.pathname === "/run-news") {
      const news = await scrapeNewsAndSyncSheet(env);
      return new Response(JSON.stringify(news), {
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ service: "vm-stock-scraper", cron: "*/30 * * * *" }), {
      headers: { "Content-Type": "application/json" },
    });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(Promise.all([scrapeStocks(env), scrapeNewsAndSyncSheet(env)]));
  },
};
