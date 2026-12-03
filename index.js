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
let connectWatchdog = null;
let afkTimer = null;

// --- HTTP Health Server (required for Render Web Service) ---
const server = http.createServer((req, res) => {
  if (req.url === "/reconnect") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ action: "reconnecting", bot: MC_USERNAME }));
    try {
      if (bot) bot.end("Manual reconnect");
    } catch (_) {}
    scheduleReconnect(2000);
    return;
  }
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

function clearTimers() {
  if (afkTimer) {
    clearInterval(afkTimer);
    afkTimer = null;
  }
  if (connectWatchdog) {
    clearTimeout(connectWatchdog);
    connectWatchdog = null;
  }
}

function scheduleReconnect(delayMs = 15000) {
  if (reconnectTimer) return;
  connected = false;
  connectedSince = null;
  clearTimers();
  console.log(`[BOT] Reconnecting in ${delayMs / 1000}s...`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startBot();
  }, delayMs);
}

function startBot() {
  clearTimers();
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

  // Watchdog: if configuration/login hangs >45s without spawning, force clean reconnect
  connectWatchdog = setTimeout(() => {
    if (!connected) {
      lastError = "Connect watchdog timeout (45s without spawn)";
      console.warn("[BOT]", lastError);
      try {
        if (bot) bot.end("Watchdog reset");
      } catch (_) {}
      scheduleReconnect(10000);
    }
  }, 45000);

  // CRITICAL 1.20.4+ FIX: Respond to Configuration/Play Resource Pack requests immediately!
  if (bot._client) {
    bot._client.on("add_resource_pack", (data) => {
      const uuid = typeof data.uuid === "string" ? data.uuid : (data.uuid && data.uuid.toString ? data.uuid.toString() : "");
      console.log(`[RP] Accepting server resource pack (UUID: ${uuid})...`);
      try {
        bot._client.write("resource_pack_receive", { uuid, result: 3 }); // ACCEPTED
        setTimeout(() => {
          try {
            if (bot && bot._client) {
              bot._client.write("resource_pack_receive", { uuid, result: 0 }); // SUCCESSFULLY_LOADED
              console.log(`[RP] Reported resource pack loaded (UUID: ${uuid})`);
            }
          } catch (e) {
            console.error("[RP] Load ack error:", e.message);
          }
        }, 300);
      } catch (e) {
        console.error("[RP] Accept ack error:", e.message);
      }
    });

    // Legacy fallback if ViaBackwards sends older resource_pack_send
    bot._client.on("resource_pack_send", () => {
      try {
        bot._client.write("resource_pack_receive", { result: 3 });
        setTimeout(() => {
          try {
            if (bot && bot._client) bot._client.write("resource_pack_receive", { result: 0 });
          } catch (_) {}
        }, 300);
      } catch (_) {}
    });
  }

  bot.once("spawn", () => {
    connected = true;
    connectedSince = new Date().toISOString();
    lastError = null;
    if (connectWatchdog) {
      clearTimeout(connectWatchdog);
      connectWatchdog = null;
    }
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
