const { createReadStream, existsSync, readFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { extname, join, normalize } = require("node:path");

const ROOT = __dirname;
const PUBLIC_DIR = join(ROOT, "public");
const MAX_BODY_BYTES = 64 * 1024;
const MAX_HISTORY_MESSAGES = 20;
const MAX_MESSAGE_LENGTH = 8_000;
const MODEL = "gemini-2.5-flash";
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

loadEnvFile();

function loadEnvFile() {
  const envPath = join(ROOT, ".env");
  if (!existsSync(envPath)) return;

  const contents = readFileSync(envPath, "utf8");
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || match[1] in process.env) continue;
    process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(payload));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Request is too large.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.status = 400;
    throw error;
  }
}

function normalizeHistory(messages) {
  if (!Array.isArray(messages)) {
    const error = new Error("Messages must be an array.");
    error.status = 400;
    throw error;
  }
  return messages
    .slice(-MAX_HISTORY_MESSAGES)
    .map((item) => {
      if (!item || !["user", "assistant"].includes(item.role) || typeof item.content !== "string") {
        const error = new Error("Each message must have a valid role and text content.");
        error.status = 400;
        throw error;
      }
      const content = item.content.trim().slice(0, MAX_MESSAGE_LENGTH);
      if (!content) {
        const error = new Error("Messages cannot be empty.");
        error.status = 400;
        throw error;
      }
      return {
        role: item.role === "assistant" ? "model" : "user",
        parts: [{ text: content }],
      };
    });
}

function writeEvent(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

async function streamGemini(req, res) {
  if (!process.env.GEMINI_API_KEY) {
    sendJson(res, 503, {
      error: "The assistant is not configured yet. Add GEMINI_API_KEY to your .env file and restart the server.",
    });
    return;
  }

  let input;
  let contents;
  try {
    input = await readJson(req);
    if (!input || typeof input.message !== "string" || !input.message.trim()) {
      sendJson(res, 400, { error: "Write a message before sending." });
      return;
    }
    contents = normalizeHistory(input.messages || []);
    contents.push({ role: "user", parts: [{ text: input.message.trim().slice(0, MAX_MESSAGE_LENGTH) }] });
  } catch (error) {
    sendJson(res, error.status || 400, { error: error.message });
    return;
  }

  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });

  let upstream;
  try {
    const url = new URL(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent`,
    );
    url.searchParams.set("alt", "sse");
    url.searchParams.set("key", process.env.GEMINI_API_KEY);
    upstream = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents }),
      signal: controller.signal,
    });
    if (!upstream.ok) {
      const details = await upstream.json().catch(() => ({}));
      const message = details.error?.message || `Gemini returned HTTP ${upstream.status}.`;
      sendJson(res, 502, { error: message });
      return;
    }
    if (!upstream.body) throw new Error("Gemini did not return a response stream.");

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Content-Type-Options": "nosniff",
    });
    res.flushHeaders();

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || "";
      for (const event of events) forwardGeminiEvent(event, res);
      if (done) break;
    }
    if (buffer.trim()) forwardGeminiEvent(buffer, res);
    res.end();
  } catch (error) {
    if (error.name === "AbortError") return;
    console.error("Gemini request failed:", error.message);
    if (res.headersSent) {
      writeEvent(res, { error: "The assistant ran into a connection problem. Please try again." });
      res.end();
    } else {
      sendJson(res, 502, { error: "Could not reach Gemini. Check your connection and try again." });
    }
  }
}

function forwardGeminiEvent(event, res) {
  const data = event
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");
  if (!data || data === "[DONE]") return;

  try {
    const chunk = JSON.parse(data);
    const text = chunk.candidates?.[0]?.content?.parts
      ?.map((part) => part.text || "")
      .join("");
    if (text) writeEvent(res, { text });
    if (chunk.promptFeedback?.blockReason) {
      writeEvent(res, { error: "That message was blocked by the model's safety filters." });
    }
  } catch {
    writeEvent(res, { error: "Received an invalid response from Gemini." });
  }
}

function serveStatic(req, res) {
  const pathname = new URL(req.url, "http://localhost").pathname;
  const requested = pathname === "/" ? "index.html" : decodeURIComponent(pathname).slice(1);
  const filePath = normalize(join(PUBLIC_DIR, requested));
  if (!filePath.startsWith(`${PUBLIC_DIR}/`) || !existsSync(filePath)) {
    sendJson(res, 404, { error: "Not found." });
    return;
  }

  res.writeHead(200, {
    "Content-Type": MIME_TYPES[extname(filePath)] || "application/octet-stream",
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  createReadStream(filePath).pipe(res);
}

const server = createServer((req, res) => {
  if (req.method === "GET" && req.url === "/api/health") {
    sendJson(res, 200, { status: "ok", configured: Boolean(process.env.GEMINI_API_KEY) });
  } else if (req.method === "POST" && req.url === "/api/chat") {
    void streamGemini(req, res);
  } else if (req.method === "GET" && !req.url.startsWith("/api/")) {
    serveStatic(req, res);
  } else {
    sendJson(res, 404, { error: "Not found." });
  }
});

const port = Number(process.env.PORT) || 3000;
server.listen(port, "0.0.0.0", () => {
  console.log(`X Assistant is ready at http://localhost:${port}`);
});
