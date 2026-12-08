// FlashZip Player - vỏ Electron: chạy server cục bộ trong tiến trình và mở cửa sổ ứng dụng (không cần cài Node).
const { app, BrowserWindow, Menu, shell, dialog } = require("electron");
const path = require("path");
const fs = require("fs");

process.env.FLASHZIP_NO_OPEN = "1";
let server, win;

function buildMenu() {
  const mac = process.platform === "darwin";
  const template = [
    ...(mac ? [{ role: "appMenu" }] : []),
    { role: "editMenu" },   // cần để Cmd+V (dán link) hoạt động
    { label: "Thư viện", submenu: [
      { label: "Mở thư mục thư viện game", click: () => shell.openPath(server.LIB) },
      { label: "Mở thư mục nhật ký lỗi", click: () => shell.openPath(server.LOGDIR) } ] },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(port) {
  const origin = `http://127.0.0.1:${port}`;
  win = new BrowserWindow({ width: 1280, height: 820, minWidth: 900, minHeight: 600, backgroundColor: "#14161a", title: "FlashZip Player",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  // Link ra ngoài (flashmuseum.net, trình duyệt...) mở bằng trình duyệt mặc định, không mở trong cửa sổ app.
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(origin)) { e.preventDefault(); shell.openExternal(url); } });
  win.loadURL(origin + "/");
}

app.whenReady().then(() => {
  // Thư viện game ở Documents/FlashZip Library (dễ thấy, dễ sao lưu); nhật ký ở thư mục dữ liệu của app.
  process.env.FLASHZIP_LIBRARY = path.join(app.getPath("documents"), "FlashZip Library");
  process.env.FLASHZIP_LOGS = path.join(app.getPath("userData"), "logs");
  try { server = require("./server.js"); }
  catch (e) { dialog.showErrorBox("FlashZip Player", "Không khởi động được: " + (e && e.stack || e)); app.quit(); return; }
  buildMenu();
  server.start(port => createWindow(port));
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length && server) server.start(createWindow); });
});
app.on("window-all-closed", () => app.quit());
