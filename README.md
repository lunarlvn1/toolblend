<p align="center">
  <img src="assets/social-preview.png" alt="toolblend — Parallel Tool-Fusion & Context-Denoising MCP Engine" width="100%" />
</p>

# ⚡ toolblend

[![CI](https://github.com/lunarlvn1/toolblend/actions/workflows/ci.yml/badge.svg)](https://github.com/lunarlvn1/toolblend/actions/workflows/ci.yml)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-30D158?style=flat-square)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-64D2FF?style=flat-square)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-white?style=flat-square)](LICENSE)

**Universal Parallel Tool-Fusion & Context-Denoising MCP Engine for AI Coding Agents**

Works with **Claude Code · Cursor · Antigravity · Codex · Windsurf · Gemini CLI · VS Code Copilot · Cline** (Windows, macOS & Linux) — supports both **local stdio** and **remote HTTP/SSE** MCP servers with **zero runtime dependencies**.

---

## Why `toolblend`?

Standard AI coding agents burn your token quota and degrade in reasoning quality ("context rot") because they investigate code **sequentially**:

```
Classic Agent Loop (5–6 LLM turns, ~12k–80k tokens):
  Turn 1: search("verifySession")          -> 240 noisy lines
  Turn 2: find_references("verifySession") -> duplicate hits of Turn 1
  Turn 3: read_file("src/auth.ts")         -> 600 full lines
  Turn 4: git status && git diff           -> verbose diff
  Turn 5: npm test                         -> 180 passing lines + 18 node_modules stack frames

With toolblend (1 LLM turn, denoised & deduplicated):
  Turn 1: blend([search, references, outline, git, exec])
          -> ALL ops run concurrently in parallel
          -> Duplicate file:line hits collapsed across ops
          -> Test/build logs stripped of ANSI, passing spam, and internal stack frames
          -> Single crisp, high-signal context packet returned to the model
```

### Real Benchmark (`node bin/toolblend.mjs bench`)

| Scenario | Classic Agent Loop | With `toolblend` | Savings |
| :--- | :---: | :---: | :---: |
| **Noisy Test Output** (180 passing + 18 `node_modules` frames) | `2,604 tokens` | `61 tokens` | **-98% noise** |
| **4-Op Investigation** (search + refs + outline + git, 18 dupes collapsed) | `5 turns` · `12,336 tokens` | `1 turn` (`47ms`) · `1,866 tokens` | **-85% tokens · 4 turns saved** |
| **Live Multi-MCP Fusion** (local outline + `agy-fast` + `playwright-mcp`) | `3 turns` · `3,388 tokens` | `1 turn` (`232ms`) · `326 tokens` | **-90% tokens · 2 turns saved** |

### Key Features

| Feature | What it solves |
| :--- | :--- |
| **Zero-Tax MCP Wrapper (`toolblend wrap` + `find_tool`)** | Moves all 10–15 of your existing MCP servers behind a single `toolblend` gateway — cuts upfront MCP schema token tax by **-98%** (~45,000 → ~900 tokens) and discovers exact tool schemas on demand via `find_tool`. Reversible with `toolblend unwrap`. |
| **Exact Symbol Body Extractor (`type: "symbol"`) + 0ms Cache** | Slices only the requested function/class `{ ... }` body instead of reading whole 2,000-line files (**-90% read tokens**), with `mtime`-aware 0ms caching. |
| **Git-Free Instant Undo (`toolblend undo` / `undo_last_edit`)** | Every `blend_edit` saves a local checkpoint snapshot — revert broken AI edits in 1 command even without git commits. |
| **Universal 3rd-Party MCP Bridge (`stdio` + Streamable HTTP)** | Automatically discovers configured local `stdio` and remote Streamable HTTP MCP servers that return JSON or SSE, performs MCP initialization/session negotiation, and blends tool calls **in parallel** with local code searches — with automatic log denoising. |
| **MCP Prompt-Injection Screening (best effort)** | Flags common instruction-override and secret-exfiltration patterns in tool names, descriptions, and results, including common Unicode and encoded forms. This heuristic is not a security boundary and cannot guarantee detection of malicious content. |
| **Parallel & DAG Tool Fusion (`blend`)** | Run `search`, `references`, `outline`, `read`, `git`, `exec`, and external `mcp` tools **simultaneously** in 1 tool call — plus optional `dependsOn` waves for chained pipelines without extra LLM turns. |
| **Cross-Op Deduplication** | When a bug search and a reference scan hit the same `file:line`, `toolblend` merges them automatically instead of paying for duplicate context twice. |
| **Context Window Denoiser (`denoise`)** | Strips ANSI codes, collapses hundreds of passing test lines, drops `node_modules` / `node:internal` stack frames, and keeps **real errors + 6 lines of context**. |
| **Atomic Multi-File Edit + Auto-Rollback (`blend_edit`)** | Stages multi-file edits in memory, writes atomically, runs your `verify` command (`npm test` / `tsc`), and **automatically rolls back every file** if verification fails. |
| **Zero Dependencies & Offline** | Pure Node.js built-ins. No cloud, no telemetry, no external API keys, sub-50ms local execution. |

---

## Live Token & Fusion Dashboard (`toolblend ui`)

Launch the zero-dependency local Apple-glass dashboard (`http://127.0.0.1:4317`) to watch live parallel blends, cumulative tokens & estimated `<p align="center">
  <img src="assets/social-preview.png" alt="toolblend — Parallel Tool-Fusion & Context-Denoising MCP Engine" width="100%" />
</p>

# ⚡ toolblend

[![CI](https://github.com/lunarlvn1/toolblend/actions/workflows/ci.yml/badge.svg)](https://github.com/lunarlvn1/toolblend/actions/workflows/ci.yml)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-30D158?style=flat-square)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-64D2FF?style=flat-square)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-white?style=flat-square)](LICENSE)

**Universal Parallel Tool-Fusion & Context-Denoising MCP Engine for AI Coding Agents**

Works with **Claude Code · Cursor · Antigravity · Codex · Windsurf · Gemini CLI · VS Code Copilot · Cline** (Windows, macOS & Linux) — supports both **local stdio** and **remote HTTP/SSE** MCP servers with **zero runtime dependencies**.

---

## Why `toolblend`?

Standard AI coding agents burn your token quota and degrade in reasoning quality ("context rot") because they investigate code **sequentially**:

```
Classic Agent Loop (5–6 LLM turns, ~12k–80k tokens):
  Turn 1: search("verifySession")          -> 240 noisy lines
  Turn 2: find_references("verifySession") -> duplicate hits of Turn 1
  Turn 3: read_file("src/auth.ts")         -> 600 full lines
  Turn 4: git status && git diff           -> verbose diff
  Turn 5: npm test                         -> 180 passing lines + 18 node_modules stack frames

With toolblend (1 LLM turn, denoised & deduplicated):
  Turn 1: blend([search, references, outline, git, exec])
          -> ALL ops run concurrently in parallel
          -> Duplicate file:line hits collapsed across ops
          -> Test/build logs stripped of ANSI, passing spam, and internal stack frames
          -> Single crisp, high-signal context packet returned to the model
```

### Real Benchmark (`node bin/toolblend.mjs bench`)

| Scenario | Classic Agent Loop | With `toolblend` | Savings |
| :--- | :---: | :---: | :---: |
| **Noisy Test Output** (180 passing + 18 `node_modules` frames) | `2,604 tokens` | `61 tokens` | **-98% noise** |
| **4-Op Investigation** (search + refs + outline + git, 18 dupes collapsed) | `5 turns` · `12,336 tokens` | `1 turn` (`47ms`) · `1,866 tokens` | **-85% tokens · 4 turns saved** |
| **Live Multi-MCP Fusion** (local outline + `agy-fast` + `playwright-mcp`) | `3 turns` · `3,388 tokens` | `1 turn` (`232ms`) · `326 tokens` | **-90% tokens · 2 turns saved** |

### Key Features

| Feature | What it solves |
| :--- | :--- |
| **Universal 3rd-Party MCP Bridge (`stdio` + Streamable HTTP)** | Automatically discovers configured local `stdio` and remote Streamable HTTP MCP servers that return JSON or SSE, performs MCP initialization/session negotiation, and blends tool calls **in parallel** with local code searches — with automatic log denoising. |
| **MCP Prompt-Injection Screening (best effort)** | Flags common instruction-override and secret-exfiltration patterns in tool names, descriptions, and results, including common Unicode and encoded forms. This heuristic is not a security boundary and cannot guarantee detection of malicious content. |
| **Parallel & DAG Tool Fusion (`blend`)** | Run `search`, `references`, `outline`, `read`, `git`, `exec`, and external `mcp` tools **simultaneously** in 1 tool call — plus optional `dependsOn` waves for chained pipelines without extra LLM turns. |
| **Cross-Op Deduplication** | When a bug search and a reference scan hit the same `file:line`, `toolblend` merges them automatically instead of paying for duplicate context twice. |
| **Context Window Denoiser (`denoise`)** | Strips ANSI codes, collapses hundreds of passing test lines, drops `node_modules` / `node:internal` stack frames, and keeps **real errors + 6 lines of context**. |
| **Atomic Multi-File Edit + Auto-Rollback (`blend_edit`)** | Stages multi-file edits in memory, writes atomically, runs your `verify` command (`npm test` / `tsc`), and **automatically rolls back every file** if verification fails. |
| **Zero Dependencies & Offline** | Pure Node.js built-ins. No cloud, no telemetry, no external API keys, sub-50ms local execution. |

---

 saved, and all auto-bridged MCP servers in real time:

```bash
node bin/toolblend.mjs ui
```

<p align="center">
  <img src="assets/dashboard-preview.png" alt="toolblend Live Web Dashboard" width="100%" />
</p>

---

## Quick Start

```bash
# 1. Auto-install into Claude Code, Cursor, Windsurf, Antigravity, Gemini CLI, Codex, VS Code, or Cline
node bin/toolblend.mjs install

# 2. Launch the live web telemetry dashboard
node bin/toolblend.mjs ui

# 3. Run the local benchmark on your repo
node bin/toolblend.mjs bench

# 4. Check lifetime token, turn & estimated $ savings
node bin/toolblend.mjs stats
```

Or add manually to any MCP client config (`mcp_config.json` / `.claude.json` / `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "toolblend": {
      "command": "node",
      "args": ["/path/to/toolblend/src/mcp-server.mjs"]
    }
  }
}
```

## Example `blend` Call (Local + External MCP Fused in Parallel)

```json
{
  "ops": [
    { "id": "bug", "type": "search", "pattern": "verifySession" },
    { "id": "callers", "type": "references", "symbol": "verifySession" },
    { "id": "sig", "type": "outline", "file": "src/auth.ts" },
    { "id": "issue", "type": "mcp", "server": "github", "tool": "get_issue", "args": { "number": 42 } },
    { "id": "check", "type": "exec", "command": "npm test" }
  ]
}
```

## License

MIT
