const MAX_BODY_BYTES = 64 * 1024;
const MAX_HISTORY_MESSAGES = 20;
const MAX_MESSAGE_LENGTH = 8_000;
const MODEL = "gemini-2.5-flash";

function jsonResponse(status, payload) {
  return Response.json(payload, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function event(controller, payload) {
  controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`));
}

function forwardGeminiEvent(raw, controller) {
  const data = raw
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
    if (text) event(controller, { text });
    if (chunk.promptFeedback?.blockReason) {
      event(controller, { error: "That message was blocked by the model's safety filters." });
    }
  } catch {
    event(controller, { error: "Received an invalid response from Gemini." });
  }
}

function normalizeHistory(messages) {
  if (!Array.isArray(messages)) throw new Error("Messages must be an array.");
  return messages.slice(-MAX_HISTORY_MESSAGES).map((item) => {
    if (!item || !["user", "assistant"].includes(item.role) || typeof item.content !== "string") {
      throw new Error("Each message must have a valid role and text content.");
    }
    const text = item.content.trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!text) throw new Error("Messages cannot be empty.");
    return {
      role: item.role === "assistant" ? "model" : "user",
      parts: [{ text }],
    };
  });
}

export default async function handler(request) {
  if (request.method !== "POST") {
    return jsonResponse(405, { error: "Method not allowed." });
  }

  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    return jsonResponse(503, {
      error: "The assistant is not configured yet. Add GEMINI_API_KEY to your Netlify environment variables.",
    });
  }

  let contents;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
      return jsonResponse(413, { error: "Request is too large." });
    }
    const input = JSON.parse(raw);
    if (!input || typeof input.message !== "string" || !input.message.trim()) {
      return jsonResponse(400, { error: "Write a message before sending." });
    }
    contents = normalizeHistory(input.messages || []);
    contents.push({
      role: "user",
      parts: [{ text: input.message.trim().slice(0, MAX_MESSAGE_LENGTH) }],
    });
  } catch (error) {
    return jsonResponse(400, { error: error.message || "Request body must be valid JSON." });
  }

  const url = new URL(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent`,
  );
  url.searchParams.set("alt", "sse");
  url.searchParams.set("key", apiKey);

  let upstream;
  try {
    upstream = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents }),
      signal: request.signal,
    });
  } catch {
    return jsonResponse(502, { error: "Could not reach Gemini. Check your connection and try again." });
  }

  if (!upstream.ok) {
    const details = await upstream.json().catch(() => ({}));
    return jsonResponse(502, {
      error: details.error?.message || `Gemini returned HTTP ${upstream.status}.`,
    });
  }
  if (!upstream.body) {
    return jsonResponse(502, { error: "Gemini did not return a response stream." });
  }

  const stream = new ReadableStream({
    async start(controller) {
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      try {
        while (true) {
          const { done, value } = await reader.read();
          buffer += decoder.decode(value, { stream: !done });
          const events = buffer.split(/\r?\n\r?\n/);
          buffer = events.pop() || "";
          for (const raw of events) forwardGeminiEvent(raw, controller);
          if (done) break;
        }
        if (buffer.trim()) forwardGeminiEvent(buffer, controller);
        controller.close();
      } catch {
        event(controller, { error: "The assistant ran into a connection problem. Please try again." });
        controller.close();
      }
    },
    cancel() {
      request.signal.throwIfAborted?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
