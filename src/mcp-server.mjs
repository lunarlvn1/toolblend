#!/usr/bin/env node
// Zero-dependency MCP (Model Context Protocol) JSON-RPC 2.0 stdio server for toolblend
import readline from 'node:readline';
import { runBlend, atomicEditAndVerify, undoLastEdit, loadStats, listExternalMcpTools, findExternalTool, closeAllMcpClients } from './blend-engine.mjs';
import { denoiseOutput } from './denoiser.mjs';

const SERVER_INFO = { name: 'toolblend', version: '1.0.0' };
const PROTOCOL_VERSION = '2024-11-05';

const TOOLS = [
  {
    name: 'blend',
    description: 'Run multiple code investigation & check operations IN PARALLEL (search, references, outline, read, git, exec), deduplicate overlapping file/line hits, denoise verbose test/build logs, and return a single compact fused context block. Replaces 3-8 sequential LLM tool calls with 1 turn.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Workspace directory path (defaults to current directory).' },
        maxChars: { type: 'integer', description: 'Max response characters (default 7500).' },
        ops: {
          type: 'array',
          description: 'Parallel operations to execute and fuse together.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              dependsOn: { type: 'array', items: { type: 'string' }, description: 'Optional op IDs that must complete before this op runs (DAG wave execution).' },
              type: { type: 'string', enum: ['search', 'references', 'outline', 'read', 'symbol', 'git', 'exec', 'mcp'] },
              pattern: { type: 'string', description: 'For search: text or regex pattern.' },
              regex: { type: 'boolean' },
              symbol: { type: 'string', description: 'For references/symbol: symbol name to locate or extract.' },
              name: { type: 'string', description: 'For symbol: exact function/class name to extract body.' },
              file: { type: 'string', description: 'For outline/read: relative file path.' },
              pathFilter: { type: 'string', description: 'Optional subdirectory/file filter for search/references.' },
              startLine: { type: 'integer' },
              endLine: { type: 'integer' },
              args: { description: 'For git: read-only args string. For mcp: arguments object for the external MCP tool.' },
              command: { type: 'string', description: 'For exec: shell command whose output is auto-denoised.' },
              server: { type: 'string', description: 'For mcp: external MCP server name (e.g. "github", "postgres", "playwright").' },
              tool: { type: 'string', description: 'For mcp: tool name on that external MCP server.' }
            },
            required: ['type']
          }
        }
      },
      required: ['ops']
    }
  },
  {
    name: 'blend_edit',
    description: 'Atomically apply multi-file edits, optionally run a verify command (test/build/typecheck) with denoised output, and automatically roll back all files if verification fails.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string' },
        verify: { type: 'string', description: 'Optional shell command to verify edits (e.g. "npm test").' },
        rollbackOnFail: { type: 'boolean', description: 'Automatically revert all modified files if verify fails (default true).' },
        edits: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              create: { type: 'string' },
              hunks: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    target: { type: 'string' },
                    replacement: { type: 'string' },
                    replaceAll: { type: 'boolean' }
                  },
                  required: ['target', 'replacement']
                }
              }
            },
            required: ['path']
          }
        }
      },
      required: ['edits']
    }
  },
  {
    name: 'denoise',
    description: 'Strip ANSI codes, passing test spam, node_modules stack frames, and duplicates from any raw log or command output to minimize context window noise.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        maxChars: { type: 'integer' }
      },
      required: ['text']
    }
  },
  {
    name: 'list_mcp_servers',
    description: 'Discover all external 3rd-party MCP servers configured on this machine (Claude Code, Cursor, Windsurf, Antigravity, .mcp.json), or list tools exposed by a specific server.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string' },
        server: { type: 'string', description: 'Optional server name to inspect its available tools.' }
      }
    }
  },
  {
    name: 'find_tool',
    description: 'Search across all wrapped/configured external MCP servers (stdio + HTTP/SSE) by natural language query and return only the matching tool schemas on demand (eliminates upfront 45k-token MCP schema tax).',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string' },
        query: { type: 'string', description: 'What capability you need (e.g. "screenshot", "create github issue", "sql query").' },
        maxResults: { type: 'integer' }
      },
      required: ['query']
    }
  },
  {
    name: 'undo_last_edit',
    description: 'Instantly revert all files modified by the last blend_edit call using its local checkpoint snapshot (works even without git commits).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'blend_stats',
    description: 'Show cumulative token savings, turns saved, and blended operations statistics.',
    inputSchema: { type: 'object', properties: {} }
  }
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleRequest(req) {
  const { id, method, params = {} } = req;
  if (method === 'initialize') {
    return send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO
      }
    });
  }
  if (method === 'notifications/initialized') return;
  if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });

  if (method === 'tools/list') {
    return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  }

  if (method === 'tools/call') {
    const { name, arguments: args = {} } = params;
    try {
      let text = '';
      if (name === 'blend') {
        const res = await runBlend(args);
        text = res.ok ? res.text : `Error: ${res.error}`;
      } else if (name === 'blend_edit') {
        const res = await atomicEditAndVerify(args.cwd || process.cwd(), args);
        text = JSON.stringify(res, null, 2);
      } else if (name === 'denoise') {
        const res = denoiseOutput(args.text || '', { maxChars: args.maxChars || 4000 });
        text = `[denoised: ${res.rawTokens} -> ${res.finalTokens} tokens (-${res.savedPct}%)]\n${res.text}`;
      } else if (name === 'list_mcp_servers') {
        const list = await listExternalMcpTools({ cwd: args.cwd || process.cwd(), server: args.server });
        text = JSON.stringify(list, null, 2);
      } else if (name === 'find_tool') {
        const found = await findExternalTool({ cwd: args.cwd || process.cwd(), query: args.query, maxResults: args.maxResults || 5 });
        text = JSON.stringify(found, null, 2);
      } else if (name === 'undo_last_edit') {
        text = JSON.stringify(undoLastEdit(), null, 2);
      } else if (name === 'blend_stats') {
        text = JSON.stringify(loadStats(), null, 2);
      } else {
        return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${name}` } });
      }
      return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });
    } catch (e) {
      return send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: e.message || String(e) }] } });
    }
  }

  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const req = JSON.parse(trimmed);
    handleRequest(req).catch(err => {
      if (req.id !== undefined) {
        send({ jsonrpc: '2.0', id: req.id, error: { code: -32000, message: err.message } });
      }
    });
  } catch {}
});
rl.on('close', () => closeAllMcpClients());
process.on('SIGINT', () => { closeAllMcpClients(); process.exit(0); });
process.on('SIGTERM', () => { closeAllMcpClients(); process.exit(0); });
