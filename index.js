const http = require("http");
const https = require("https");
const mineflayer = require("mineflayer");

const MC_HOST = process.env.MC_HOST || "redex1smp.play.hosting";
const MC_PORT = parseInt(process.env.MC_PORT || "25565", 10);
const MC_USERNAME = process.env.MC_USERNAME || "Slobot00";
const MC_VERSION = process.env.MC_VERSION || "1.20.4";
const MC_PASSWORD = process.env.MC_PASSWORD || "RedexBot2026!";
const PORT = parseInt(process.env.PORT || "10000", 10);

let bot = null;
let connected = false;
let connectedSince = null;
let lastError = null;
let reconnectTimer = null;
let afkTimer = null;

// --- HTTP Health Server (required for Render Web Service) ---
const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      service: "REDEX_SMP Keep-Alive Bot",
      bot: MC_USERNAME,
      target: `${MC_HOST}:${MC_PORT}`,
      version: MC_VERSION,
      connected,
      connectedSince,
      uptimeSec: Math.floor(process.uptime()),
      lastError,
    })
  );
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[HTTP] Health server listening on port ${PORT}`);
});

// Optional self-ping to keep Render awake
const externalUrl = process.env.RENDER_EXTERNAL_URL;
if (externalUrl) {
  setInterval(() => {
    const client = externalUrl.startsWith("https") ? https : http;
    client
      .get(externalUrl, (res) => {
        res.resume();
      })
      .on("error", () => {});
  }, 10 * 60 * 1000);
}

function scheduleReconnect(delayMs = 15000) {
  if (reconnectTimer) return;
  connected = false;
  connectedSince = null;
  if (afkTimer) {
    clearInterval(afkTimer);
    afkTimer = null;
  }
  console.log(`[BOT] Reconnecting in ${delayMs / 1000}s...`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startBot();
  }, delayMs);
}

function startBot() {
  console.log(`[BOT] Connecting ${MC_USERNAME} to ${MC_HOST}:${MC_PORT} (v${MC_VERSION})...`);
  try {
    bot = mineflayer.createBot({
      host: MC_HOST,
      port: MC_PORT,
      username: MC_USERNAME,
      version: MC_VERSION,
      auth: "offline",
      hideErrors: false,
      checkTimeoutInterval: 60000,
    });
  } catch (err) {
    lastError = String(err.message || err);
    console.error("[BOT] Create error:", lastError);
    scheduleReconnect(20000);
    return;
  }

  bot.once("spawn", () => {
    connected = true;
    connectedSince = new Date().toISOString();
    lastError = null;
    console.log(`[BOT] ${MC_USERNAME} spawned on ${MC_HOST}!`);

    // AuthMe backup login/register after 2s
    setTimeout(() => {
      if (!bot || !connected) return;
      try {
        bot.chat(`/register ${MC_PASSWORD} ${MC_PASSWORD}`);
      } catch (_) {}
      setTimeout(() => {
        if (!bot || !connected) return;
        try {
          bot.chat(`/login ${MC_PASSWORD}`);
        } catch (_) {}
      }, 2000);
    }, 2000);

    // Subtle anti-AFK head rotation every 40s
    if (afkTimer) clearInterval(afkTimer);
    afkTimer = setInterval(() => {
      if (!bot || !connected || !bot.entity) return;
      try {
        const yaw = (bot.entity.yaw + 0.4) % (Math.PI * 2);
        bot.look(yaw, 0, true).catch(() => {});
      } catch (_) {}
    }, 40000);
  });

  bot.on("kicked", (reason) => {
    lastError = `Kicked: ${typeof reason === "string" ? reason : JSON.stringify(reason)}`;
    console.warn("[BOT]", lastError);
    scheduleReconnect(15000);
  });

  bot.on("error", (err) => {
    lastError = `Error: ${err.message || err}`;
    console.error("[BOT]", lastError);
  });

  bot.on("end", (reason) => {
    console.warn("[BOT] Disconnected:", reason || "unknown");
    scheduleReconnect(15000);
  });
}

process.on("uncaughtException", (err) => {
  lastError = `Uncaught: ${err.message || err}`;
  console.error("[PROC]", lastError);
});

process.on("unhandledRejection", (err) => {
  lastError = `Rejection: ${err && err.message ? err.message : err}`;
  console.error("[PROC]", lastError);
});

startBot();
