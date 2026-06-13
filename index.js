/**
 * hugo-llms-mcp — Generic MCP Server for Hugo blogs
 *
 * Exposes the content of any Hugo blog (via llms.txt / llms-full.txt)
 * as an MCP (Model Context Protocol) server hosted on Cloudflare Workers.
 *
 * Protocol: streamable-http  (JSON-RPC 2.0 on POST /mcp)
 * Legacy:   SSE transport    (GET /sse + POST /sse)
 *
 * Configuration (wrangler.toml [vars]):
 *   SITE_URL        — canonical URL of the Hugo site (e.g. https://example.com)
 *   SITE_NAME       — human-readable name used in tool descriptions
 *   CACHE_TTL_SEC   — how long to cache fetched content in memory (default: 3600)
 */

// ─── In-memory cache ──────────────────────────────────────────────────────────

const _cache = {
  summary:   { content: null, fetchedAt: 0 },
  full:      { content: null, fetchedAt: 0 },
};

async function getCachedContent(key, url, ttlSec) {
  const now = Date.now();
  const entry = _cache[key];

  if (entry.content && now - entry.fetchedAt < ttlSec * 1000) {
    return entry.content;
  }

  const res = await fetch(url, {
    headers: { "User-Agent": "hugo-llms-mcp/1.0" },
    cf: { cacheTtl: ttlSec, cacheEverything: true },
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  }

  const text = await res.text();
  entry.content = text;
  entry.fetchedAt = now;
  return text;
}

// ─── Tool definitions (injected at runtime with site-specific labels) ─────────

function buildTools(siteName) {
  return [
    {
      name: "get_blog_summary",
      description:
        `Returns a concise overview of ${siteName}: ` +
        "site description, published content list, and instructions for language models. " +
        "Source: /llms.txt",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
      },
    },
    {
      name: "get_blog_full_index",
      description:
        `Returns the full content index of ${siteName} with detailed descriptions ` +
        "of every post, section, or journey stage (author profile, narrative content, " +
        "locations, cross-links). Source: /llms-full.txt",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
      },
    },
    {
      name: "search_content",
      description:
        `Searches for a keyword or phrase inside the full content index of ${siteName} ` +
        "and returns matching paragraphs with surrounding context. " +
        "Useful for finding specific posts, places, events, or themes.",
      inputSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              "The keyword or phrase to search for (case-insensitive). " +
              'Examples: "Tuscany", "gravel bike", "stage 3".',
          },
          max_results: {
            type: "number",
            description: "Maximum number of matching blocks to return (default: 5, max: 20).",
          },
        },
        required: ["query"],
      },
    },
  ];
}

// ─── Search logic ─────────────────────────────────────────────────────────────

function searchContent(text, query, maxResults = 5) {
  maxResults = Math.min(Math.max(1, maxResults), 20);
  const needle = query.toLowerCase().trim();
  if (!needle) return { results: [], total: 0 };

  const blocks = text.split(/\n{2,}/);
  const hits = [];

  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].toLowerCase().includes(needle)) {
      const context = [
        i > 0              ? blocks[i - 1] : null,
        blocks[i],
        i < blocks.length - 1 ? blocks[i + 1] : null,
      ]
        .filter(Boolean)
        .join("\n\n");

      hits.push({ excerpt: context.trim() });
    }
  }

  return { results: hits.slice(0, maxResults), total: hits.length, query };
}

// ─── Tool execution ───────────────────────────────────────────────────────────

async function executeTool(name, args, env) {
  const siteUrl  = (env.SITE_URL  || "").replace(/\/$/, "");
  const ttl      = parseInt(env.CACHE_TTL_SEC || "3600", 10);

  switch (name) {
    case "get_blog_summary": {
      const text = await getCachedContent(
        "summary",
        `${siteUrl}/llms.txt`,
        ttl
      );
      return { content: [{ type: "text", text }] };
    }

    case "get_blog_full_index": {
      const text = await getCachedContent(
        "full",
        `${siteUrl}/llms-full.txt`,
        ttl
      );
      return { content: [{ type: "text", text }] };
    }

    case "search_content": {
      const { query, max_results } = args || {};
      if (!query || typeof query !== "string") {
        return {
          isError: true,
          content: [{ type: "text", text: "Missing or invalid 'query' parameter." }],
        };
      }
      let fullText;
      try {
        fullText = await getCachedContent(
          "full",
          `${siteUrl}/llms-full.txt`,
          ttl
        );
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `Could not fetch content: ${err.message}` }],
        };
      }

      const result = searchContent(fullText, query, max_results);

      if (result.results.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No results found for "${query}".`,
            },
          ],
        };
      }

      const text = [
        `Found ${result.total} block(s) containing "${query}" — showing ${result.results.length}:`,
        "",
        ...result.results.map((r, i) => `--- Result ${i + 1} ---\n${r.excerpt}`),
      ].join("\n");

      return { content: [{ type: "text", text }] };
    }

    default:
      return {
        isError: true,
        content: [{ type: "text", text: `Unknown tool: ${name}` }],
      };
  }
}

// ─── JSON-RPC 2.0 handler ─────────────────────────────────────────────────────

async function handleJsonRpc(body, env) {
  const { jsonrpc, id, method, params } = body;

  if (jsonrpc !== "2.0") {
    return jsonRpcError(id, -32600, "Invalid Request: jsonrpc must be '2.0'");
  }

  const siteName = env.SITE_NAME || env.SITE_URL || "the blog";

  switch (method) {
    case "initialize":
      return jsonRpcResult(id, {
        protocolVersion: "2024-11-05",
        serverInfo: { name: "hugo-llms-mcp", version: "1.0.0" },
        capabilities: { tools: {} },
      });

    case "notifications/initialized":
      return null;

    case "tools/list":
      return jsonRpcResult(id, { tools: buildTools(siteName) });

    case "tools/call": {
      const { name, arguments: args } = params || {};
      if (!name) {
        return jsonRpcError(id, -32602, "Invalid params: missing tool name");
      }
      try {
        const result = await executeTool(name, args, env);
        return jsonRpcResult(id, result);
      } catch (err) {
        return jsonRpcResult(id, {
          isError: true,
          content: [{ type: "text", text: `Tool error: ${err.message}` }],
        });
      }
    }

    case "ping":
      return jsonRpcResult(id, {});

    default:
      return jsonRpcError(id, -32601, `Method not found: ${method}`);
  }
}

function jsonRpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

// ─── CORS ─────────────────────────────────────────────────────────────────────

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin":  origin || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept",
    "Access-Control-Max-Age":       "86400",
  };
}

// ─── Worker entry point ───────────────────────────────────────────────────────

export default {
  async fetch(request, env) {
    const url     = new URL(request.url);
    const origin  = request.headers.get("Origin") || "*";
    const headers = corsHeaders(origin);

    // Preflight
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    // Health / root
    if (url.pathname === "/" || url.pathname === "/health") {
      return new Response(
        JSON.stringify({
          status:   "ok",
          server:   "hugo-llms-mcp",
          version:  "1.0.0",
          site:     env.SITE_URL  || "(not configured)",
          name:     env.SITE_NAME || "(not configured)",
          endpoints: {
            mcp:        "POST /mcp  — JSON-RPC 2.0",
            sse:        "GET  /sse  — SSE legacy transport",
            llms:       "GET  /llms.txt",
            llms_full:  "GET  /llms-full.txt",
          },
        }),
        { headers: { ...headers, "Content-Type": "application/json" } }
      );
    }

    // Proxy /llms.txt and /llms-full.txt from the origin site
    if (url.pathname === "/llms.txt" || url.pathname === "/llms-full.txt") {
      const siteUrl = (env.SITE_URL || "").replace(/\/$/, "");
      const key     = url.pathname === "/llms.txt" ? "summary" : "full";
      const ttl     = parseInt(env.CACHE_TTL_SEC || "3600", 10);
      try {
        const text = await getCachedContent(key, `${siteUrl}${url.pathname}`, ttl);
        return new Response(text, {
          headers: {
            ...headers,
            "Content-Type":  "text/plain; charset=utf-8",
            "Cache-Control": `public, max-age=${ttl}`,
          },
        });
      } catch (err) {
        return new Response(`Error fetching content: ${err.message}`, {
          status:  502,
          headers: { ...headers, "Content-Type": "text/plain" },
        });
      }
    }

    // ── MCP endpoint (streamable-http) ────────────────────────────────────────
    if (url.pathname === "/mcp") {
      if (request.method !== "POST") {
        return new Response("Method Not Allowed — use POST", { status: 405, headers });
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return new Response(
          JSON.stringify(jsonRpcError(null, -32700, "Parse error")),
          { status: 400, headers: { ...headers, "Content-Type": "application/json" } }
        );
      }

      const isBatch  = Array.isArray(body);
      const requests = isBatch ? body : [body];
      const responses = (
        await Promise.all(requests.map((r) => handleJsonRpc(r, env)))
      ).filter((r) => r !== null);

      const responseBody = isBatch ? responses : (responses[0] ?? {});
      const acceptHeader = request.headers.get("Accept") || "";

      if (acceptHeader.includes("text/event-stream")) {
        const sseBody = `data: ${JSON.stringify(responseBody)}\n\nevent: done\ndata: {}\n\n`;
        return new Response(sseBody, {
          headers: {
            ...headers,
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
          },
        });
      }

      return new Response(JSON.stringify(responseBody), {
        headers: { ...headers, "Content-Type": "application/json" },
      });
    }

    // ── SSE legacy endpoint ───────────────────────────────────────────────────
    if (url.pathname === "/sse") {
      if (request.method === "GET") {
        const welcome = `event: endpoint\ndata: ${JSON.stringify({ uri: "/mcp" })}\n\n`;
        return new Response(welcome, {
          headers: {
            ...headers,
            "Content-Type":  "text/event-stream",
            "Cache-Control": "no-cache",
          },
        });
      }

      if (request.method === "POST") {
        let body;
        try {
          body = await request.json();
        } catch {
          return new Response(
            JSON.stringify(jsonRpcError(null, -32700, "Parse error")),
            { status: 400, headers: { ...headers, "Content-Type": "application/json" } }
          );
        }
        const response = await handleJsonRpc(body, env);
        return new Response(JSON.stringify(response), {
          headers: { ...headers, "Content-Type": "application/json" },
        });
      }
    }

    return new Response("Not Found", { status: 404, headers });
  },
};
