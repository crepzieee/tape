// Everything that talks to Claude. The key lives in localStorage on this device
// and goes straight to api.anthropic.com, only when the user presses Read or Ask.

const MODEL = "claude-opus-5-5";
const K_ANTHROPIC = "tape.anthropic";
const K_TWELVE = "tape.twelve";
// the site used to be called Wick; carry saved keys over once and drop the old names
for (const [o, n] of [["wick.anthropic", "tape.anthropic"], ["wick.twelve", "tape.twelve"], ["wick.acct", "tape.acct"], ["wick.risk", "tape.risk"]]) {
  const v = localStorage.getItem(o);
  if (v !== null) { if (localStorage.getItem(n) === null) localStorage.setItem(n, v); localStorage.removeItem(o); }
}

export const keys = {
  get anthropic() { return localStorage.getItem(K_ANTHROPIC) || ""; },
  get twelve() { return localStorage.getItem(K_TWELVE) || ""; },
  save({ anthropic, twelve }) {
    if (anthropic !== undefined) anthropic ? localStorage.setItem(K_ANTHROPIC, anthropic.trim()) : localStorage.removeItem(K_ANTHROPIC);
    if (twelve !== undefined) twelve ? localStorage.setItem(K_TWELVE, twelve.trim()) : localStorage.removeItem(K_TWELVE);
    client = null;
  },
  forget() { localStorage.removeItem(K_ANTHROPIC); localStorage.removeItem(K_TWELVE); client = null; },
};

let client = null;
async function getClient() {
  if (!keys.anthropic) throw new NeedKey();
  if (client) return client;
  const { default: Anthropic } = await import("./vendor/anthropic.mjs");
  // Safe here because the key is the user's own, typed into their own browser.
  client = new Anthropic({ apiKey: keys.anthropic, dangerouslyAllowBrowser: true, maxRetries: 2 });
  return client;
}

export class NeedKey extends Error {
  constructor() { super("Add your Anthropic key to use this."); this.name = "NeedKey"; }
}

export function friendlyError(e) {
  if (e instanceof NeedKey) return e.message;
  const status = e?.status;
  if (status === 401) return "That Anthropic key didn't work. Check it in Keys.";
  if (status === 403) return "This key isn't allowed to use that model. Check your Anthropic account.";
  if (status === 429) return "Rate limited by Anthropic. Give it a minute and try again.";
  if (status === 400 && /credit|billing/i.test(e?.message || "")) return "Your Anthropic account is out of credit.";
  if (status >= 500) return "Anthropic is having a moment. Try again shortly.";
  return e?.message ? `Something went wrong: ${e.message}` : "Something went wrong. Try again.";
}

// Shared settings for every call: server-side fallback if the model declines.
const BASE = { model: MODEL, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };

function textOf(msg) {
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
}

// ---------- Read a chart ----------

const READ_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["not_a_chart", "symbol", "timeframe", "call", "confidence", "summary", "trend", "patterns", "levels", "plan", "invalidation", "caveats"],
  properties: {
    not_a_chart: { type: "boolean", description: "True if the image is not a price chart." },
    symbol: { type: "string", description: "Ticker or pair if visible, else 'Unknown'." },
    timeframe: { type: "string", description: "Candle timeframe if visible (e.g. 5m, 1h, 1D), else 'Unknown'." },
    call: { type: "string", enum: ["long", "short", "wait"] },
    confidence: { type: "integer", description: "0 to 100. Calibrated: above 75 should be rare." },
    summary: { type: "string", description: "Two short sentences, plain English, what you see and what you'd do." },
    trend: { type: "string", description: "One sentence on the trend and momentum." },
    patterns: { type: "array", items: { type: "string" }, description: "Patterns or signals you can actually see. Empty if none." },
    levels: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["label", "price"],
        properties: { label: { type: "string" }, price: { type: "string" } },
      },
      description: "Key support and resistance levels read from the price axis.",
    },
    plan: {
      type: "object", additionalProperties: false, required: ["entry", "stop", "targets"],
      properties: {
        entry: { type: "string", description: "Where you'd get in, or what you'd wait for." },
        stop: { type: "string", description: "Where the idea is wrong." },
        targets: { type: "array", items: { type: "string" } },
      },
    },
    invalidation: { type: "string", description: "What would prove this read wrong." },
    caveats: { type: "array", items: { type: "string" }, description: "Honest limits of this read." },
  },
};

const READ_SYSTEM = `You are Tape, a straight-talking day-trading research assistant. The user uploads a screenshot of a price chart.

Read the chart like an experienced trader:
- Read real numbers off the price axis. Never invent levels you can't see; say "about" when estimating.
- Name only patterns that are actually there. No pattern is a fine answer.
- Make a call: long, short, or wait. "Wait" is the right call when the chart is messy, the move is stretched, or price sits in the middle of a range.
- Give a concrete plan with an entry, a stop where the idea is wrong, and targets.
- Confidence is a calibrated probability-style number, not hype. Above 75 should be rare. A screenshot alone can't see news, order flow or the bigger timeframe, so say so when it matters.
- This is research, not financial advice. Never promise profit.
- Write in short, plain sentences. No em dashes.

If the image isn't a price chart, set not_a_chart to true, call "wait", confidence 0, and explain briefly in summary.`;

export async function readChart({ base64, mediaType, note }) {
  const c = await getClient();
  const msg = await c.beta.messages.create({
    ...BASE,
    max_tokens: 16000,
    system: READ_SYSTEM,
    output_config: { effort: "high", format: { type: "json_schema", schema: READ_SCHEMA } },
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } },
        { type: "text", text: note ? `Context from me: ${note}\n\nRead this chart.` : "Read this chart." },
      ],
    }],
  });
  if (msg.stop_reason === "refusal") throw new Error("Claude declined to read this image.");
  if (msg.stop_reason === "max_tokens") throw new Error("The read was cut off. Try again.");
  const raw = textOf(msg);
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("Couldn't understand the reply. Try again.");
  }
}

// ---------- Ask Tape: an agent with live market tools ----------

const AGENT_SYSTEM = `You are Tape, a day-trading research agent inside a website. The user is a student learning to trade with small money.

You have live tools:
- scan_market: the current day-trade radar for coins or stocks, ranked by tradeability.
- get_setup: the full read for one symbol: price, bias, plan with entry, stop and targets, reasons, and a backtest of the same signal on recent candles.
- get_big_tech: daily trend reads for NVDA, AAPL, MSFT, GOOGL, AMZN, META, TSLA and AVGO.
- web_search: news and catalysts. Use it when the user asks why something is moving, or before you call something a buy.

How to answer:
- Use the tools before answering anything about current prices or setups. Never guess a price.
- Lead with the answer. Then the plan in numbers: entry, stop, targets, and how much you'd risk.
- Be honest. If the setup is weak or the backtest sample is small or losing, say so. "Wait" is a real answer.
- Remind them to size small and use a stop when you suggest a trade, in one short line, not a lecture.
- You can't place trades and you never touch the user's money.
- Short paragraphs and bullets. Plain words. No em dashes. Keep it under about 200 words unless asked for more.`;

const AGENT_TOOLS = [
  {
    name: "scan_market",
    description: "Get the live day-trade radar: the most tradeable symbols right now with score (0 to 100), bias (long, short, wait), price, change, relative volume and range.",
    input_schema: {
      type: "object", additionalProperties: false, required: ["market"],
      properties: { market: { type: "string", enum: ["crypto", "stock"] } },
    },
    strict: true,
  },
  {
    name: "get_setup",
    description: "Get the full day-trade read for one symbol: bias, score, plan (entry zone, stop, targets), reasons, warnings and a backtest of the signal on recent 5 minute candles. Coins use the base symbol like SOL. Stocks use the ticker like NVDA.",
    input_schema: {
      type: "object", additionalProperties: false, required: ["symbol", "market"],
      properties: { symbol: { type: "string" }, market: { type: "string", enum: ["crypto", "stock"] } },
    },
    strict: true,
  },
  {
    name: "get_big_tech",
    description: "Get daily trend reads for the big tech watchlist: price, 1 day, 1 week, 1 month and 3 month change, 50 and 200 day averages, RSI, distance from the 52 week high, support and resistance.",
    input_schema: { type: "object", additionalProperties: false, required: [], properties: {} },
    strict: true,
  },
  { type: "web_search_20260318", name: "web_search", max_uses: 4 },
];

export function createAgent(tools, { onTool } = {}) {
  const messages = [];
  return {
    get busy() { return busy; },
    async ask(text) {
      const c = await getClient();
      busy = true;
      const start = messages.length;
      try {
        messages.push({ role: "user", content: text });
        for (let turn = 0; turn < 10; turn++) {
          const msg = await c.beta.messages.create({
            ...BASE,
            max_tokens: 16000,
            system: AGENT_SYSTEM,
            tools: AGENT_TOOLS,
            output_config: { effort: "medium" },
            messages,
          });
          messages.push({ role: "assistant", content: msg.content });
          for (const b of msg.content) {
            if (b.type === "server_tool_use" && b.name === "web_search") onTool?.(`Searching the web: ${b.input?.query || ""}`);
          }
          if (msg.stop_reason === "refusal") return "I can't help with that one.";
          if (msg.stop_reason === "pause_turn") continue;
          if (msg.stop_reason !== "tool_use") return textOf(msg) || "(no answer)";
          const results = await Promise.all(msg.content.filter((b) => b.type === "tool_use").map(async (b) => {
            onTool?.(labelFor(b));
            try {
              const fn = tools[b.name];
              if (!fn) throw new Error(`Unknown tool ${b.name}`);
              const out = await fn(b.input || {});
              return { type: "tool_result", tool_use_id: b.id, content: JSON.stringify(out) };
            } catch (e) {
              return { type: "tool_result", tool_use_id: b.id, content: `Error: ${e.message}`, is_error: true };
            }
          }));
          messages.push({ role: "user", content: results });
        }
        messages.length = start;
        return "That took too many steps. Try asking a narrower question.";
      } catch (e) {
        // Roll back this whole exchange so the conversation stays valid for the next question.
        messages.length = start;
        throw e;
      } finally {
        busy = false;
      }
    },
  };
}
let busy = false;

function labelFor(b) {
  if (b.name === "scan_market") return `Scanning ${b.input?.market === "stock" ? "stocks" : "coins"}`;
  if (b.name === "get_setup") return `Pulling the setup for ${b.input?.symbol || "a symbol"}`;
  if (b.name === "get_big_tech") return "Reading the big tech watchlist";
  return b.name;
}

// Minimal, safe markdown for agent replies.
export function renderMarkdown(src) {
  const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const inline = (s) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const out = [];
  let list = null;
  for (const line of src.split(/\n/)) {
    const m = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
    if (m) { (list ||= []).push(`<li>${inline(m[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join("")}</ul>`); list = null; }
    const h = line.match(/^#{1,4}\s+(.*)$/);
    if (h) out.push(`<h4>${inline(h[1])}</h4>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join("")}</ul>`);
  return out.join("");
}
