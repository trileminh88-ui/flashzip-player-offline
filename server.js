#!/usr/bin/env node
// FlashZip Player - server cục bộ (không cần thư viện ngoài, cần Node.js 18+).
//   node server.js            -> mở http://127.0.0.1:8787
// Thư viện game lưu ở thư mục "library" cạnh file này (đổi bằng biến môi trường FLASHZIP_LIBRARY).
"use strict";
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { pipeline } = require("stream/promises");
const { Transform } = require("stream");
// Giới hạn dung lượng bằng Transform (không gắn thêm listener "data" vào stream đang pipe).
const limiter = max => { let n = 0; return new Transform({ transform(c, _e, cb) { n += c.length; n > max ? cb(new Error("File quá lớn (giới hạn 2 GB).")) : cb(null, c); } }); };
const { spawn } = require("child_process");

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");
const LIB = path.resolve(process.env.FLASHZIP_LIBRARY || path.join(ROOT, "library"));
const DB = path.join(LIB, "library.json");
const PORT0 = parseInt(process.env.FLASHZIP_PORT || "8787", 10);
const MAX_ZIP = 2 * 1024 * 1024 * 1024; // 2 GB
const TEST = process.env.FLASHZIP_TEST === "1"; // chỉ dùng khi chạy test tự động
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const LOGDIR = path.resolve(process.env.FLASHZIP_LOGS || path.join(ROOT, "logs"));
const LOGFILE = path.join(LOGDIR, "flashzip.log");
const VERSION = "1.1.1";
fs.mkdirSync(LIB, { recursive: true });
fs.mkdirSync(LOGDIR, { recursive: true });

/* ---------- Nhật ký (log) ---------- */
// Ghi vào logs/flashzip.log (cả lỗi của server lẫn lỗi trình duyệt gửi lên). Tự xoay file khi > 1 MB.
function log(level, msg, src = "server") {
  const text = String(msg).slice(0, 4000).replace(/\r?\n/g, "\n    ");
  const line = `${new Date().toISOString()} [${level}] [${src}] ${text}\n`;
  try {
    try { if (fs.statSync(LOGFILE).size > 1024 * 1024) fs.renameSync(LOGFILE, LOGFILE + ".1"); } catch {}
    fs.appendFileSync(LOGFILE, line);
  } catch {}
  if (src === "server" && (level === "ERROR" || level === "WARN")) console.error(line.trim());
}
function tailLog(maxLines = 400) {
  try { return fs.readFileSync(LOGFILE, "utf8").split("\n").filter(Boolean).slice(-maxLines).join("\n"); } catch { return ""; }
}

/* ---------- Thư viện ---------- */
let db = [];
function loadDb() {
  try { db = JSON.parse(fs.readFileSync(DB, "utf8")); if (!Array.isArray(db)) db = []; } catch { db = []; }
  // đồng bộ với thư mục: bỏ mục mất file, thêm file zip người dùng tự bỏ vào
  db = db.filter(g => fs.existsSync(path.join(LIB, g.file)));
  const known = new Set(db.map(g => g.file));
  for (const f of fs.readdirSync(LIB)) {
    if (/\.zip$/i.test(f) && !known.has(f)) {
      db.push({ id: newId(), title: f.replace(/\.zip$/i, ""), file: f, source: "", added: Date.now() });
    }
  }
  saveDb();
}
function saveDb() {
  const tmp = DB + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB);
}
const newId = () => crypto.randomBytes(5).toString("hex");
function safeName(title) {
  let s = String(title || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
  s = s.replace(/^\.+/, "").slice(0, 100).trim();
  return s || "game";
}
function uniqueFile(base, exceptFile) {
  let name = base + ".zip", n = 2;
  while (fs.existsSync(path.join(LIB, name)) && name !== exceptFile) name = `${base} (${n++}).zip`;
  return name;
}
function describe(g) {
  let size = 0; try { size = fs.statSync(path.join(LIB, g.file)).size; } catch {}
  return { id: g.id, title: g.title, file: g.file, size, added: g.added, source: g.source || "" };
}
const findGame = id => db.find(g => g.id === id);

/* ---------- Tải game từ FlashMuseum ---------- */
function hostOk(u) {
  let x; try { x = new URL(u); } catch { return false; }
  if (TEST && x.hostname === "127.0.0.1") return true;
  return x.protocol === "https:" && (x.hostname === "flashmuseum.net" || x.hostname.endsWith(".flashmuseum.net"));
}
function httpGet(url, referer, depth = 0) {
  return new Promise((resolve, reject) => {
    const u = new URL(url), lib = u.protocol === "https:" ? https : http;
    const req = lib.get(u, { headers: { "User-Agent": UA, "Accept": "*/*", "Accept-Encoding": "identity", "Referer": referer || "https://flashmuseum.net/" } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (depth >= 5) return reject(new Error("Quá nhiều lần chuyển hướng."));
        const next = new URL(res.headers.location, u).href;
        if (!hostOk(next)) { log("ERROR", `redirect ra ngoài: ${next}`); return reject(new Error("Bị chuyển hướng ra ngoài FlashMuseum, đã dừng.")); }
        return resolve(httpGet(next, referer, depth + 1));
      }
      res.finalUrl = u.href; resolve(res);
    });
    req.setTimeout(30000, () => req.destroy(Object.assign(new Error("Hết thời gian chờ phản hồi"), { code: "ETIMEDOUT" })));
    req.on("error", reject);
  });
}
async function fetchOk(url, referer) {
  let res;
  try { res = await httpGet(url, referer); }
  catch (e) {
    const code = e.code || e.name || "lỗi mạng";
    log("ERROR", `tải thất bại: ${url} -> ${code}: ${e.message}`);
    if (/chuyển hướng/.test(e.message)) throw e;
    throw new Error(`Không kết nối được tới ${new URL(url).hostname} (${code}). Hãy kiểm tra Internet / VPN / tường lửa rồi thử lại.`);
  }
  log("INFO", `GET ${url} -> ${res.statusCode} (${res.headers["content-type"] || "?"}, ${res.headers["content-length"] || "?"} bytes)`);
  if (res.statusCode < 200 || res.statusCode >= 300) {
    res.resume();
    const hint = res.statusCode === 403 ? " (FlashMuseum từ chối truy cập tự động — hãy dùng cách tải thủ công trong Hướng dẫn)" : "";
    throw new Error(`Máy chủ trả về lỗi ${res.statusCode} cho ${new URL(url).hostname}${hint}`);
  }
  return res;
}
async function readText(res) { let s = ""; res.setEncoding("utf8"); for await (const c of res) { s += c; if (s.length > 8e6) break; } return s; }
function parseFM(html) {
  const m = /var\s+FM\s*=\s*(\{[\s\S]*?\});\s*\n/.exec(html);
  if (!m) log("ERROR", `Không thấy "var FM" trong trang (dài ${html.length} ký tự). Đầu trang: ${html.slice(0, 200).replace(/\s+/g, " ")}`);
  if (!m) throw new Error("Không tìm thấy thông tin game trong trang này. Hãy dán link dạng https://flashmuseum.net/game/ten-game-xxx/");
  let fm; try { fm = JSON.parse(m[1]); } catch { throw new Error("Không đọc được thông tin game từ trang."); }
  return fm;
}
async function importFromUrl(pageUrl) {
  pageUrl = String(pageUrl || "").trim();
  loadDb(); // đồng bộ với thư mục (người dùng có thể đã xóa file bằng tay)
  log("INFO", `Bắt đầu nhập game từ ${pageUrl}`);
  if (!hostOk(pageUrl)) throw new Error("Link phải là trang game trên flashmuseum.net (https).");
  const page = await readText(await fetchOk(pageUrl));
  const fm = parseFM(page);
  log("INFO", `Thông tin game: title="${fm.title}" gameType=${fm.gameType} rootURL=${fm.rootURL} fileName=${fm.fileName}`);
  if (fm.gameType && fm.gameType !== "GameZip") throw new Error(`Loại game "${fm.gameType}" chưa được hỗ trợ (chỉ hỗ trợ game Flash dạng zip).`);
  if (!fm.rootURL || !fm.fileName) throw new Error("Trang không có đường dẫn file game.");
  const zipUrl = fm.rootURL.replace(/\/+$/, "") + "/" + encodeURIComponent(fm.fileName);
  if (!hostOk(zipUrl)) throw new Error("Địa chỉ file game không thuộc FlashMuseum, đã dừng.");
  const title = safeName(fm.title);
  const exist = db.find(g => g.source === pageUrl || (g.uuid && g.uuid === fm.gameUUID));
  if (exist) return { game: describe(exist), already: true };
  const res = await fetchOk(zipUrl, pageUrl);
  const len = parseInt(res.headers["content-length"] || "0", 10);
  if (len > MAX_ZIP) throw new Error("File game quá lớn.");
  const file = uniqueFile(title);
  const tmp = path.join(LIB, `.tmp-${newId()}`);
  try {
    await pipeline(res, limiter(MAX_ZIP), fs.createWriteStream(tmp));
    const fd = fs.openSync(tmp, "r"); const b = Buffer.alloc(2); fs.readSync(fd, b, 0, 2, 0); fs.closeSync(fd);
    if (b.toString() !== "PK") throw new Error("File tải về không phải file zip.");
    fs.renameSync(tmp, path.join(LIB, file));
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
  const g = { id: newId(), title, file, source: pageUrl, uuid: fm.gameUUID, added: Date.now() };
  db.push(g); saveDb();
  log("INFO", `Đã lưu "${file}" (${fs.statSync(path.join(LIB, file)).size} bytes)`);
  return { game: describe(g), already: false };
}
async function importUpload(req, name) {
  const title = safeName(String(name || "game").replace(/\.(zip|swf)$/i, ""));
  const file = uniqueFile(title);
  const tmp = path.join(LIB, `.tmp-${newId()}`);
  log("INFO", `Thêm file zip từ máy: ${name}`);
  try {
    await pipeline(req, limiter(MAX_ZIP), fs.createWriteStream(tmp));
    const fd = fs.openSync(tmp, "r"); const b = Buffer.alloc(2); fs.readSync(fd, b, 0, 2, 0); fs.closeSync(fd);
    if (b.toString() !== "PK") throw new Error("Đây không phải file zip.");
    fs.renameSync(tmp, path.join(LIB, file));
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
  const g = { id: newId(), title, file, source: "", added: Date.now() };
  db.push(g); saveDb();
  return describe(g);
}

/* ---------- HTTP ---------- */
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".wasm": "application/wasm", ".css": "text/css",
  ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8" };
let PORT = PORT0;
function send(res, code, obj) {
  const body = typeof obj === "string" ? obj : JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": typeof obj === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let s = ""; req.on("data", c => { s += c; if (s.length > 1e5) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(s || "{}")); } catch { reject(new Error("Dữ liệu gửi lên không hợp lệ.")); } });
    req.on("error", reject);
  });
}
async function handle(req, res) {
  // Chặn truy cập từ trang web khác / DNS rebinding: chỉ nhận Host là localhost.
  const host = (req.headers.host || "").toLowerCase();
  if (!(host === `127.0.0.1:${PORT}` || host === `localhost:${PORT}`)) return send(res, 403, "Forbidden");
  const url = new URL(req.url, "http://127.0.0.1");
  const p = decodeURIComponent(url.pathname);
  const mutating = req.method !== "GET" && req.method !== "HEAD";
  if (mutating && req.headers["x-flashzip"] !== "1") return send(res, 403, { error: "Thiếu header bảo vệ." });

  try {
    if (p === "/api/log" && req.method === "GET") return send(res, 200, { path: LOGFILE, version: VERSION, text: tailLog(parseInt(url.searchParams.get("tail") || "400", 10)) });
    if (p === "/api/log" && req.method === "POST") {
      const { entries } = await readJson(req);
      for (const e of (Array.isArray(entries) ? entries : []).slice(0, 100)) log(String(e.level || "INFO").toUpperCase().slice(0, 5), e.msg, "browser");
      return send(res, 200, { ok: true });
    }
    if (p === "/api/log" && req.method === "DELETE") { try { fs.writeFileSync(LOGFILE, ""); } catch {} return send(res, 200, { ok: true }); }
    if (p === "/api/games" && req.method === "GET") { loadDb(); return send(res, 200, db.map(describe).sort((a, b) => b.added - a.added)); }
    if (p === "/api/import" && req.method === "POST") {
      const { url: u } = await readJson(req);
      return send(res, 200, await importFromUrl(u));
    }
    if (p === "/api/upload" && req.method === "POST") return send(res, 200, await importUpload(req, url.searchParams.get("name")));
    let m = /^\/api\/games\/([0-9a-f]+)(\/zip)?$/.exec(p);
    if (m) {
      const g = findGame(m[1]); if (!g) return send(res, 404, { error: "Không tìm thấy game." });
      const full = path.join(LIB, g.file);
      if (m[2] && req.method === "GET") {
        const st = fs.statSync(full);
        res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": st.size, "Cache-Control": "no-store" });
        return fs.createReadStream(full).pipe(res);
      }
      if (!m[2] && req.method === "PATCH") {
        const { title } = await readJson(req);
        const t = safeName(title);
        const base = safeName(t);
        const newFile = base + ".zip" === g.file ? g.file : uniqueFile(base, g.file);
        if (newFile !== g.file) fs.renameSync(full, path.join(LIB, newFile));
        g.title = t; g.file = newFile; saveDb();
        return send(res, 200, describe(g));
      }
      if (!m[2] && req.method === "DELETE") {
        try { fs.unlinkSync(full); } catch {}
        db = db.filter(x => x.id !== g.id); saveDb();
        return send(res, 200, { ok: true });
      }
    }
    if (req.method === "GET" || req.method === "HEAD") {
      const rel = p === "/" ? "/index.html" : p;
      const f = path.normalize(path.join(PUBLIC, rel));
      if (!f.startsWith(PUBLIC + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return send(res, 404, "Not found");
      res.writeHead(200, { "Content-Type": TYPES[path.extname(f).toLowerCase()] || "application/octet-stream", "Content-Length": fs.statSync(f).size });
      return req.method === "HEAD" ? res.end() : fs.createReadStream(f).pipe(res);
    }
    send(res, 404, { error: "Không hỗ trợ." });
  } catch (e) {
    log("ERROR", `${req.method} ${p} -> ${e && e.stack || e}`);
    if (!res.headersSent) send(res, 400, { error: String(e && e.message || e) }); else res.destroy();
  }
}

function openBrowser(u) {
  if (process.env.FLASHZIP_NO_OPEN === "1") return;
  const cmd = process.platform === "darwin" ? ["open", [u]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", u]] : ["xdg-open", [u]];
  try { spawn(cmd[0], cmd[1], { stdio: "ignore", detached: true }).unref(); } catch {}
}
function listen(port, onReady) {
  const srv = http.createServer(handle);
  srv.on("error", e => { if (e.code === "EADDRINUSE" && port < PORT0 + 20) listen(port + 1, onReady); else { console.error(e.message); process.exit(1); } });
  srv.listen(port, "127.0.0.1", () => {
    PORT = port;
    const u = `http://127.0.0.1:${port}/`;
    log("INFO", `Khởi động v${VERSION} tại ${u}; node ${process.version}; ${process.platform}/${process.arch}; thư viện=${LIB}`);
    console.log(`FlashZip Player đang chạy: ${u}\nThư viện game: ${LIB}\nFile nhật ký lỗi: ${LOGFILE}\nĐóng cửa sổ này để tắt.`);
    if (onReady) onReady(port, u); else openBrowser(u);
  });
}
process.on("uncaughtException", e => { log("ERROR", "uncaughtException: " + (e && e.stack || e)); });
process.on("unhandledRejection", e => { log("ERROR", "unhandledRejection: " + (e && e.stack || e)); });
// Dùng như module (Electron): require("./server.js").start(cb). Chạy trực tiếp: node server.js
function start(onReady) { loadDb(); listen(PORT0, onReady); }
module.exports = { start, LIB, LOGDIR, LOGFILE };
if (require.main === module) start();
