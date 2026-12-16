// Universal External MCP Bridge — connects lazily to any stdio MCP server configured on the machine
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const pool = new Map(); // serverName -> { proc, pending, nextId, ready, timer }

function getConfigPaths(cwd) {
  const home = os.homedir();
  return [
    path.join(cwd || process.cwd(), '.mcp.json'),
    path.join(home, '.claude.json'),
    path.join(home, '.cursor', 'mcp.json'),
    path.join(home, '.codeium', 'windsurf', 'mcp_config.json'),
    path.join(home, '.gemini', 'antigravity-cli', 'mcp_config.json')
  ];
}

export function discoverMcpServers(cwd, extraServers = {}) {
  const servers = {};
  for (const cfgPath of getConfigPaths(cwd)) {
    if (!fs.existsSync(cfgPath)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      const map = raw.mcpServers || raw.servers || {};
      for (const [name, def] of Object.entries(map)) {
        if (name === 'toolblend') continue; // prevent recursion
        if (def && typeof def.command === 'string') {
          servers[name] = {
            command: def.command,
            args: Array.isArray(def.args) ? def.args : [],
            env: def.env || {},
            source: cfgPath
          };
        }
      }
    } catch {}
  }
  for (const [name, def] of Object.entries(extraServers || {})) {
    if (name !== 'toolblend' && def && typeof def.command === 'string') {
      servers[name] = { command: def.command, args: def.args || [], env: def.env || {}, source: 'inline' };
    }
  }
  return servers;
}

function getOrStartClient(name, def) {
  if (pool.has(name)) {
    const existing = pool.get(name);
    if (existing.proc && !existing.proc.killed && existing.proc.exitCode === null) {
      return existing;
    }
    pool.delete(name);
  }

  const proc = spawn(def.command, def.args || [], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...(def.env || {}) }
  });

  const client = { proc, pending: new Map(), nextId: 1, buf: '', ready: null };

  proc.stdout.on('data', chunk => {
    client.buf += chunk.toString();
    let idx;
    while ((idx = client.buf.indexOf('\n')) !== -1) {
      const line = client.buf.slice(0, idx).trim();
      client.buf = client.buf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && client.pending.has(msg.id)) {
          const { resolve, reject, timer } = client.pending.get(msg.id);
          client.pending.delete(msg.id);
          clearTimeout(timer);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      } catch {}
    }
  });

  const cleanup = () => {
    for (const { reject, timer } of client.pending.values()) {
      clearTimeout(timer);
      reject(new Error(`MCP server "${name}" closed unexpectedly`));
    }
    client.pending.clear();
    pool.delete(name);
  };
  proc.on('exit', cleanup);
  proc.on('error', cleanup);

  const rpc = (method, params = {}, timeoutMs = 20000) => new Promise((resolve, reject) => {
    const id = client.nextId++;
    const timer = setTimeout(() => {
      client.pending.delete(id);
      reject(new Error(`MCP timeout (${timeoutMs}ms) on ${name}.${method}`));
    }, timeoutMs);
    client.pending.set(id, { resolve, reject, timer });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });

  client.rpc = rpc;
  client.ready = (async () => {
    await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'toolblend-bridge', version: '1.0.0' }
    }, 15000);
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
  })();

  pool.set(name, client);
  return client;
}

export async function callExternalMcp({ cwd, server, tool, args = {}, extraServers = {}, timeoutMs = 25000 }) {
  const servers = discoverMcpServers(cwd, extraServers);
  const def = servers[server];
  if (!def) {
    const avail = Object.keys(servers);
    throw new Error(`MCP server "${server}" not found. Available: ${avail.length ? avail.join(', ') : '(none)'}`);
  }
  const client = getOrStartClient(server, def);
  await client.ready;
  const result = await client.rpc('tools/call', { name: tool, arguments: args }, timeoutMs);
  const blocks = (result && Array.isArray(result.content)) ? result.content : [];
  const text = blocks.map(b => b.text || JSON.stringify(b)).join('\n');
  return { server, tool, isError: !!(result && result.isError), text };
}

export async function listExternalMcpTools({ cwd, server, extraServers = {} }) {
  const servers = discoverMcpServers(cwd, extraServers);
  if (!server) {
    return Object.entries(servers).map(([name, d]) => ({ name, command: d.command, source: d.source }));
  }
  const def = servers[server];
  if (!def) throw new Error(`MCP server "${server}" not found`);
  const client = getOrStartClient(server, def);
  await client.ready;
  const res = await client.rpc('tools/list', {}, 15000);
  return (res && res.tools ? res.tools : []).map(t => ({ name: t.name, description: (t.description || '').slice(0, 120) }));
}

export function closeAllMcpClients() {
  for (const client of pool.values()) {
    try { client.proc.kill(); } catch {}
  }
  pool.clear();
}
