import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { denoiseOutput } from '../src/denoiser.mjs';
import { runBlend, atomicEditAndVerify, closeAllMcpClients } from '../src/blend-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('denoiser strips ANSI, passing spam, node_modules frames & preserves real error', () => {
  const raw = [
    ...Array.from({ length: 60 }, (_, i) => `\x1B[32m✓\x1B[0m test #${i} ok`),
    '\x1B[31mAssertionError: expected 200 to equal 403\x1B[0m',
    '    at checkAuth (src/auth.ts:19:5)',
    '    at run (node_modules/vitest/index.js:99:1)',
    '    at processTicks (node:internal/process/task_queues:95:5)'
  ].join('\n');

  const out = denoiseOutput(raw);
  assert.ok(out.savedPct >= 60, `Expected >=60% noise reduction, got ${out.savedPct}%`);
  assert.ok(out.text.includes('AssertionError: expected 200 to equal 403'));
  assert.ok(out.text.includes('src/auth.ts:19:5'));
  assert.ok(!out.text.includes('node_modules/vitest'));
  assert.ok(!out.text.includes('\x1B['));
});

test('blend executes search + references + outline in parallel and deduplicates hits', async () => {
  const res = await runBlend({
    cwd: ROOT,
    ops: [
      { id: 's1', type: 'search', pattern: 'denoiseOutput' },
      { id: 'r1', type: 'references', symbol: 'denoiseOutput' },
      { id: 'o1', type: 'outline', file: 'src/denoiser.mjs' },
      { id: 'rd1', type: 'read', file: 'src/denoiser.mjs', startLine: 1, endLine: 15 }
    ]
  });

  assert.equal(res.ok, true);
  assert.equal(res.opsCount, 4);
  assert.equal(res.turnsSaved, 3);
  assert.ok(res.dedupedHits > 0, 'Expected overlapping search/reference hits to be deduplicated');
  assert.ok(res.text.includes('[toolblend] 4 ops fused'));
  assert.ok(res.text.includes('outline src/denoiser.mjs'));
});

test('atomicEditAndVerify applies multi-file edits and rolls back cleanly on failed verify', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolblend-test-'));
  const f1 = path.join(tmp, 'a.js');
  const f2 = path.join(tmp, 'b.js');
  fs.writeFileSync(f1, 'export const val = 1;\n');
  fs.writeFileSync(f2, 'export const name = "ok";\n');

  // 1. Failing verify triggers automatic rollback of BOTH files
  const bad = await atomicEditAndVerify(tmp, {
    edits: [
      { path: 'a.js', hunks: [{ target: 'val = 1', replacement: 'val = 999' }] },
      { path: 'b.js', hunks: [{ target: '"ok"', replacement: '"broken"' }] }
    ],
    verify: 'node -e "console.error(\'FAIL: val mismatch\'); process.exit(1)"',
    rollbackOnFail: true
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.rolledBack, true);
  assert.equal(fs.readFileSync(f1, 'utf8'), 'export const val = 1;\n');
  assert.equal(fs.readFileSync(f2, 'utf8'), 'export const name = "ok";\n');

  // 2. Passing verify commits cleanly
  const good = await atomicEditAndVerify(tmp, {
    edits: [
      { path: 'a.js', hunks: [{ target: 'val = 1', replacement: 'val = 2' }] },
      { path: 'b.js', hunks: [{ target: '"ok"', replacement: '"great"' }] }
    ],
    verify: 'node -e "console.log(\'PASS all checks\')"'
  });
  assert.equal(good.ok, true);
  assert.equal(good.rolledBack, false);
  assert.equal(fs.readFileSync(f1, 'utf8'), 'export const val = 2;\n');
  assert.equal(fs.readFileSync(f2, 'utf8'), 'export const name = "great";\n');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('MCP stdio server responds to initialize, tools/list, and tools/call (blend)', async () => {
  const serverPath = path.join(ROOT, 'src', 'mcp-server.mjs');
  const child = spawn(process.execPath, [serverPath], { stdio: ['pipe', 'pipe', 'pipe'] });

  const responses = [];
  let buf = '';
  child.stdout.on('data', chunk => {
    buf += chunk.toString();
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line) responses.push(JSON.parse(line));
    }
  });

  const send = obj => child.stdin.write(JSON.stringify(obj) + '\n');
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  send({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'blend',
      arguments: { cwd: ROOT, ops: [{ id: 'o', type: 'outline', file: 'src/denoiser.mjs' }] }
    }
  });

  const deadline = Date.now() + 5000;
  while (responses.length < 3 && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 50));
  }
  child.kill();

  assert.equal(responses.length, 3);
  assert.equal(responses[0].result.serverInfo.name, 'toolblend');
  assert.equal(responses[1].result.tools.length, 5);
  assert.ok(responses[2].result.content[0].text.includes('denoiseOutput'));
});

test('universal MCP bridge blends external 3rd-party MCP server tools in parallel with local search', async () => {
  // Spawn a mock external 3rd-party stdio MCP server (e.g. simulating GitHub/Postgres MCP)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolblend-ext-mcp-'));
  const mockServer = path.join(tmp, 'mock-mcp.mjs');
  fs.writeFileSync(mockServer, `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', l => {
  const m = JSON.parse(l);
  if (m.method === 'initialize') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'mock-github', version: '1.0' } } }) + '\\n');
  else if (m.method === 'tools/list') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'get_issue', description: 'Fetch issue' }] } }) + '\\n');
  else if (m.method === 'tools/call') {
    const noisy = Array.from({ length: 40 }, (_, i) => '✓ check #' + i + ' ok').join('\\n') + '\\nIssue #42: Fix auth token leak on ' + (m.params.arguments.repo || '');
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: noisy }] } }) + '\\n');
  }
});
`);

  try {
    const res = await runBlend({
      cwd: ROOT,
      mcpServers: { 'mock-github': { command: process.execPath, args: [mockServer] } },
      ops: [
        { id: 'local_outline', type: 'outline', file: 'src/mcp-bridge.mjs' },
        { id: 'ext_issue', type: 'mcp', server: 'mock-github', tool: 'get_issue', args: { repo: 'paneer/toolblend' } }
      ]
    });
    assert.equal(res.ok, true);
    assert.equal(res.opsCount, 2);
    assert.ok(res.text.includes('mcp:mock-github.get_issue OK'));
    assert.ok(res.text.includes('Issue #42: Fix auth token leak on paneer/toolblend'));
    assert.ok(res.text.includes('denoised: 40 passing lines collapsed'));
    assert.ok(res.text.includes('callExternalMcp'));
  } finally {
    closeAllMcpClients();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('remote HTTP/SSE MCP bridge blends remote MCP tools in parallel with local ops', async () => {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      const msg = JSON.parse(body || '{}');
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const payload = {
        jsonrpc: '2.0',
        id: msg.id,
        result: { content: [{ type: 'text', text: 'Remote SSE MCP ok for ' + (msg.params?.arguments?.id || '') }] }
      };
      res.end('event: message\ndata: ' + JSON.stringify(payload) + '\n\n');
    });
  });

  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    const res = await runBlend({
      cwd: ROOT,
      mcpServers: { 'remote-linear': { url: `http://127.0.0.1:${port}/mcp` } },
      ops: [
        { id: 'sig', type: 'outline', file: 'src/mcp-bridge.mjs' },
        { id: 'ticket', type: 'mcp', server: 'remote-linear', tool: 'get_ticket', args: { id: 'ENG-99' } }
      ]
    });
    assert.equal(res.ok, true);
    assert.ok(res.text.includes('mcp:remote-linear.get_ticket OK'));
    assert.ok(res.text.includes('Remote SSE MCP ok for ENG-99'));
  } finally {
    srv.close();
  }
});
