import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', '.next', '.nuxt', '.cache',
  'coverage', '__pycache__', '.venv', 'venv', 'target', 'vendor', '.idea'
]);
const SKIP_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.tar',
  '.gz', '.apk', '.jar', '.class', '.dex', '.wasm', '.mp4', '.mp3', '.woff',
  '.woff2', '.ttf', '.eot', '.lock', '.map', '.sqlite', '.db', '.bin', '.exe'
]);
const SKIP_FILES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock']);

export function walkFiles(rootDir, maxFiles = 2000) {
  const out = [];
  const stack = [rootDir];
  while (stack.length && out.length < maxFiles) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (out.length >= maxFiles) break;
      const name = ent.name;
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(name)) stack.push(path.join(dir, name));
      } else if (ent.isFile()) {
        if (SKIP_FILES.has(name) || name.endsWith('.min.js') || name.endsWith('.min.css')) continue;
        const ext = path.extname(name).toLowerCase();
        if (SKIP_EXTS.has(ext)) continue;
        out.push(path.join(dir, name));
      }
    }
  }
  return out;
}

export function searchFiles(cwd, { pattern, regex = false, caseSensitive = false, pathFilter = '', maxResults = 30, contextLines = 1 }) {
  const baseDir = pathFilter ? path.resolve(cwd, pathFilter) : cwd;
  const files = fs.existsSync(baseDir) && fs.statSync(baseDir).isFile() ? [baseDir] : walkFiles(baseDir);
  const flags = caseSensitive ? 'g' : 'gi';
  const re = regex ? new RegExp(pattern, flags) : new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);

  const hits = [];
  for (const file of files) {
    if (hits.length >= maxResults) break;
    let stat;
    try { stat = fs.statSync(file); } catch { continue; }
    if (stat.size > 512 * 1024) continue;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    if (text.includes('\0')) continue;
    const lines = text.split('\n');
    const rel = path.relative(cwd, file);

    for (let i = 0; i < lines.length; i++) {
      re.lastIndex = 0;
      if (re.test(lines[i])) {
        const start = Math.max(0, i - contextLines);
        const end = Math.min(lines.length - 1, i + contextLines);
        const snippet = lines.slice(start, end + 1).map((l, idx) => `${start + idx + 1}: ${l}`).join('\n');
        hits.push({ file: rel, line: i + 1, match: lines[i].trim(), snippet });
        if (hits.length >= maxResults) break;
      }
    }
  }
  return hits;
}

export function findReferences(cwd, { symbol, pathFilter = '', maxResults = 40 }) {
  const esc = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const defRe = new RegExp(`(?:function|class|const|let|var|def|fn|func|interface|type|struct|enum)\\s+${esc}\\b`);
  const useRe = new RegExp(`\\b${esc}\\b`);
  const baseDir = pathFilter ? path.resolve(cwd, pathFilter) : cwd;
  const files = fs.existsSync(baseDir) && fs.statSync(baseDir).isFile() ? [baseDir] : walkFiles(baseDir);

  const definitions = [];
  const usages = [];
  for (const file of files) {
    if (definitions.length + usages.length >= maxResults) break;
    let text;
    try {
      const st = fs.statSync(file);
      if (st.size > 512 * 1024) continue;
      text = fs.readFileSync(file, 'utf8');
    } catch { continue; }
    if (!text.includes(symbol)) continue;
    const lines = text.split('\n');
    const rel = path.relative(cwd, file);
    for (let i = 0; i < lines.length; i++) {
      if (!useRe.test(lines[i])) continue;
      const item = { file: rel, line: i + 1, text: lines[i].trim() };
      if (defRe.test(lines[i])) definitions.push(item);
      else usages.push(item);
      if (definitions.length + usages.length >= maxResults) break;
    }
  }
  return { symbol, definitions, usages };
}

const OUTLINE_RE = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/,
  /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/,
  /^\s*(?:pub\s+)?(?:async\s+)?(?:fn|struct|enum|trait|impl)\s+([A-Za-z_]\w*)/,
  /^\s*func\s+(?:\([^)]+\)\s+)?([A-Za-z_]\w*)\s*\(/,
  /^\s*(?:public|private|protected|static|\s)+[\w<>\[\]]+\s+([A-Za-z_]\w*)\s*\([^)]*\)\s*\{?/
];

export function outlineFile(cwd, relPath) {
  const full = path.resolve(cwd, relPath);
  const text = fs.readFileSync(full, 'utf8');
  const lines = text.split('\n');
  const symbols = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    for (const re of OUTLINE_RE) {
      const m = re.exec(l);
      if (m) {
        symbols.push({ line: i + 1, name: m[1], signature: l.trim().slice(0, 120) });
        break;
      }
    }
  }
  return { file: path.relative(cwd, full), totalLines: lines.length, symbols };
}

const symbolCache = new Map(); // key -> { mtimeMs, result }

export function readSymbol(cwd, { file, name }) {
  const full = path.resolve(cwd, file);
  const st = fs.statSync(full);
  const cacheKey = `${full}::${name}`;
  const cached = symbolCache.get(cacheKey);
  if (cached && cached.mtimeMs === st.mtimeMs) {
    return { ...cached.result, cacheHit: true };
  }

  const lines = fs.readFileSync(full, 'utf8').split('\n');
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\export function readRange(cwd, { file, startLine = 1, endLine = 120 }) {');
  const startRe = new RegExp(`(?:function\\*?\\s+${esc}\\b|class\\s+${esc}\\b|(?:const|let|var)\\s+${esc}\\s*=|def\\s+${esc}\\s*\\(|fn\\s+${esc}\\b|func\\s+(?:\\([^)]+\\)\\s+)?${esc}\\s*\\(|^\\s*(?:async\\s+)?${esc}\\s*\\([^)]*\\)\\s*\\{)`);

  let startIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (startRe.test(lines[i])) { startIdx = i; break; }
  }
  if (startIdx === -1) {
    throw new Error(`Symbol "${name}" not found in ${file}`);
  }

  const isPy = full.endsWith('.py');
  let endIdx = startIdx;
  if (isPy) {
    const baseIndent = (lines[startIdx].match(/^\s*/) || [''])[0].length;
    for (let i = startIdx + 1; i < lines.length; i++) {
      const l = lines[i];
      if (!l.trim()) { endIdx = i; continue; }
      const ind = (l.match(/^\s*/) || [''])[0].length;
      if (ind <= baseIndent) break;
      endIdx = i;
    }
  } else {
    let depth = 0;
    let sawOpen = false;
    for (let i = startIdx; i < Math.min(lines.length, startIdx + 250); i++) {
      const l = lines[i];
      for (const ch of l) {
        if (ch === '{') { depth++; sawOpen = true; }
        else if (ch === '}') { depth--; }
      }
      endIdx = i;
      if (sawOpen && depth <= 0) break;
    }
  }

  const body = lines.slice(startIdx, endIdx + 1).map((l, idx) => `${startIdx + idx + 1}: ${l}`).join('\n');
  const result = {
    file: path.relative(cwd, full),
    name,
    startLine: startIdx + 1,
    endLine: endIdx + 1,
    totalLines: lines.length,
    body,
    cacheHit: false
  };
  symbolCache.set(cacheKey, { mtimeMs: st.mtimeMs, result });
  return result;
}

export function readRange(cwd, { file, startLine = 1, endLine = 120 }) {
  const full = path.resolve(cwd, file);
  const lines = fs.readFileSync(full, 'utf8').split('\n');
  const s = Math.max(1, startLine);
  const e = Math.min(lines.length, endLine);
  const body = lines.slice(s - 1, e).map((l, i) => `${s + i}: ${l}`).join('\n');
  return { file: path.relative(cwd, full), startLine: s, endLine: e, totalLines: lines.length, body };
}

export async function runGit(cwd, argsStr) {
  const args = String(argsStr || 'status --short').trim().split(/\s+/).filter(Boolean);
  const allowed = new Set(['status', 'diff', 'log', 'blame', 'show', 'branch', 'rev-parse']);
  if (!args.length || !allowed.has(args[0])) {
    return { ok: false, error: `Read-only git subcommand required (${[...allowed].join(', ')})` };
  }
  try {
    const { stdout, stderr } = await execFileAsync('git', args, { cwd, timeout: 10000, maxBuffer: 2 * 1024 * 1024 });
    return { ok: true, output: (stdout || stderr || '').trim() };
  } catch (e) {
    return { ok: false, error: (e.stderr || e.message || String(e)).trim() };
  }
}
