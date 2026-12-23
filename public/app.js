const form = document.querySelector("#composer");
const input = document.querySelector("#message-input");
const sendButton = document.querySelector("#send-button");
const messagesEl = document.querySelector("#messages");
const welcome = document.querySelector("#welcome");
const conversation = document.querySelector("#conversation");
const title = document.querySelector("#conversation-title");
const connection = document.querySelector("#connection-state");
const toast = document.querySelector("#toast");
const history = [];
let isSending = false;
let activeController;
let toastTimer;

function setConnection(state, label) {
  connection.className = `connection-state${state === "ready" ? "" : ` ${state}`}`;
  connection.lastElementChild.textContent = label;
}

function updateSendButton() {
  sendButton.disabled = isSending || !input.value.trim();
}

function scrollToLatest() {
  conversation.scrollTo({ top: conversation.scrollHeight, behavior: "smooth" });
}

function addMessage(role, content = "", options = {}) {
  const row = document.createElement("article");
  row.className = `message ${role}${options.error ? " error" : ""}`;
  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = role === "assistant" ? "✳" : "Y";
  avatar.setAttribute("aria-hidden", "true");
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = content;
  row.append(avatar, bubble);
  messagesEl.append(row);
  scrollToLatest();
  return { row, bubble };
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 4200);
}

function setBusy(busy) {
  isSending = busy;
  input.disabled = busy;
  sendButton.setAttribute("aria-label", busy ? "Wait for the response" : "Send message");
  if (busy) setConnection("busy", "Thinking");
  else if (connection.classList.contains("busy")) setConnection("ready", "Ready");
  updateSendButton();
}

async function sendMessage(text) {
  const message = text.trim();
  if (!message || isSending) return;

  welcome.hidden = true;
  if (history.length === 0) title.textContent = message.length > 27 ? `${message.slice(0, 27)}…` : message;
  addMessage("user", message);
  const priorMessages = history.slice(-20);
  history.push({ role: "user", content: message });
  const reply = addMessage("assistant");
  reply.bubble.innerHTML = '<span class="typing-dots" aria-label="Assistant is thinking"><span></span><span></span><span></span></span>';
  setBusy(true);
  activeController = new AbortController();

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, messages: priorMessages }),
      signal: activeController.signal,
    });

    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || `The assistant returned an error (${response.status}).`);
    }
    if (!response.body) throw new Error("Your browser could not open the response stream.");

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let answer = "";
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || "";
      for (const event of events) {
        const result = readEvent(event);
        if (result.error) throw new Error(result.error);
        if (result.text) {
          answer += result.text;
          reply.bubble.textContent = answer;
          scrollToLatest();
        }
      }
      if (done) break;
    }
    if (!answer.trim()) throw new Error("The assistant returned an empty reply. Please try again.");
    history.push({ role: "assistant", content: answer });
  } catch (error) {
    if (error.name === "AbortError") return;
    reply.row.remove();
    history.pop();
    addMessage("assistant", error.message, { error: true });
    setConnection("error", "Connection issue");
    showToast(error.message);
    return;
  } finally {
    activeController = undefined;
    setBusy(false);
    input.focus();
  }
}

function readEvent(event) {
  const data = event
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");
  if (!data) return {};
  try {
    return JSON.parse(data);
  } catch {
    return { error: "The assistant sent an unreadable response. Please try again." };
  }
}

function startNewChat() {
  activeController?.abort();
  history.length = 0;
  messagesEl.replaceChildren();
  welcome.hidden = false;
  title.textContent = "New conversation";
  input.value = "";
  input.disabled = false;
  setBusy(false);
  input.focus();
}

input.addEventListener("input", () => {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 150)}px`;
  updateSendButton();
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!sendButton.disabled) form.requestSubmit();
  }
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const message = input.value;
  if (!message.trim() || isSending) return;
  input.value = "";
  input.style.height = "auto";
  updateSendButton();
  void sendMessage(message);
});

document.querySelector("#new-chat").addEventListener("click", startNewChat);
document.querySelector("#mobile-new-chat").addEventListener("click", startNewChat);
document.querySelectorAll(".suggestion").forEach((button) => {
  button.addEventListener("click", () => {
    input.value = button.dataset.prompt;
    updateSendButton();
    void sendMessage(input.value);
    input.value = "";
    updateSendButton();
  });
});
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    startNewChat();
  }
});

fetch("/api/health")
  .then((response) => response.json())
  .then((status) => {
    if (!status.configured) {
      setConnection("error", "Setup needed");
      showToast("Add your Gemini API key to .env to start chatting.");
    }
  })
  .catch(() => setConnection("error", "Offline"));

input.focus({ preventScroll: true });
