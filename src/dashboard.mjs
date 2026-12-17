// Zero-dependency Live Web Dashboard for toolblend (Apple Liquid Glass UI)
import http from 'node:http';
import { loadStats, runBlend } from './blend-engine.mjs';
import { discoverMcpServers } from './mcp-bridge.mjs';

export function startDashboard({ port = 4317, cwd = process.cwd() } = {}) {
  const server = http.createServer(async (req, res) => {
    const url = (req.url || '/').split('?')[0];

    if (url === '/api/stats' && req.method === 'GET') {
      const stats = loadStats();
      const servers = Object.entries(discoverMcpServers(cwd)).map(([name, d]) => ({
        name,
        transport: d.transport,
        target: d.transport === 'http' ? d.url : d.command
      }));
      const savedTokens = Math.max(0, (stats.rawTokens || 0) - (stats.finalTokens || 0));
      const savedPct = stats.rawTokens > 0 ? Math.round((savedTokens / stats.rawTokens) * 100) : 0;
      // Blended input token savings estimate (~$3 / 1M Sonnet, ~$15 / 1M Opus)
      const savedUsdSonnet = +((savedTokens / 1_000_000) * 3.0).toFixed(4);
      const savedUsdOpus = +((savedTokens / 1_000_000) * 15.0).toFixed(4);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        ok: true,
        stats,
        savedTokens,
        savedPct,
        savedUsdSonnet,
        savedUsdOpus,
        servers
      }));
    }

    if (url === '/api/bench' && req.method === 'POST') {
      const r = await runBlend({
        cwd,
        ops: [
          { id: 'search', type: 'search', pattern: 'denoiseOutput' },
          { id: 'refs', type: 'references', symbol: 'denoiseOutput' },
          { id: 'outline', type: 'outline', file: 'src/blend-engine.mjs' },
          { id: 'git', type: 'git', args: 'status --short' }
        ]
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: r.ok, totalMs: r.totalMs, rawTokens: r.rawTokens, finalTokens: r.finalTokens, savedPct: r.savedPct, turnsSaved: r.turnsSaved }));
    }

    if (url === '/' || url === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(DASHBOARD_HTML);
    }

    res.writeHead(404);
    res.end('Not found');
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>toolblend — Live Token &amp; Fusion Dashboard</title>
<style>
  :root{--bg:#07090F;--glass:linear-gradient(155deg,rgba(255,255,255,.09),rgba(255,255,255,.03));--bdr:rgba(255,255,255,.13);--top:rgba(255,255,255,.22);--txt:#F8FAFC;--mut:rgba(203,213,225,.65);--grn:#4ADE80;--blu:#38BDF8;--ylw:#FACC15}
  *{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',Roboto,sans-serif}
  body{min-height:100vh;background:radial-gradient(ellipse 65% 55% at 15% 10%,rgba(56,189,248,.18),transparent 60%),radial-gradient(ellipse 60% 55% at 88% 85%,rgba(74,222,128,.14),transparent 60%),var(--bg);color:var(--txt);padding:28px 24px 48px;-webkit-font-smoothing:antialiased}
  .wrap{max-width:1080px;margin:0 auto}
  .hdr{display:flex;align-items:center;justify-content:space-between;margin-bottom:26px;gap:16px}
  .brand{display:flex;align-items:center;gap:14px}
  .logo{width:44px;height:44px;border-radius:14px;background:linear-gradient(135deg,#38BDF8,#4ADE80);display:flex;align-items:center;justify-content:center;color:#07090F;font-weight:900;font-size:22px;box-shadow:0 10px 28px rgba(56,189,248,.3)}
  h1{font-size:28px;font-weight:800;letter-spacing:-.8px}
  .sub{font-size:13px;color:var(--mut)}
  .hdr-r{display:flex;align-items:center;gap:10px}
  .pill{display:inline-flex;align-items:center;gap:7px;padding:7px 14px;border-radius:999px;background:rgba(74,222,128,.12);border:1px solid rgba(74,222,128,.32);color:var(--grn);font-size:12.5px;font-weight:700}
  .dot{width:8px;height:8px;border-radius:50%;background:var(--grn);box-shadow:0 0 10px var(--grn)}
  .btn{height:38px;padding:0 16px;border-radius:12px;border:none;background:#fff;color:#07090F;font-size:13px;font-weight:700;cursor:pointer;transition:transform .14s}
  .btn:active{transform:scale(.96)}

  .grid4{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:20px}
  .card{background:var(--glass);border:1px solid var(--bdr);border-radius:22px;padding:20px;box-shadow:0 18px 40px rgba(0,0,0,.38),inset 0 1px 0 var(--top)}
  .k{font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:.7px;color:var(--mut);margin-bottom:8px}
  .v{font-size:34px;font-weight:800;letter-spacing:-1px;line-height:1.05;margin-bottom:6px}
  .v.grn{color:var(--grn)}.v.blu{color:var(--blu)}.v.ylw{color:var(--ylw)}
  .d{font-size:12.5px;color:var(--mut)}

  .cols{display:grid;grid-template-columns:1.55fr 1fr;gap:16px}
  .sec-t{font-size:14px;font-weight:700;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center}
  .list{display:flex;flex-direction:column;gap:9px}
  .row{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-radius:14px;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.08);gap:12px}
  .row-l{min-width:0;flex:1}
  .row-t{font-size:13.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .row-s{font-size:12px;color:var(--mut);margin-top:2px}
  .badge{font-size:11.5px;font-weight:700;padding:4px 9px;border-radius:8px;background:rgba(74,222,128,.14);color:var(--grn);flex-shrink:0}
  .badge.blu{background:rgba(56,189,248,.14);color:var(--blu)}
  @media(max-width:860px){.grid4{grid-template-columns:1fr 1fr}.cols{grid-template-columns:1fr}}
</style>
</head>
<body>
<div class="wrap">
  <div class="hdr">
    <div class="brand">
      <div class="logo">⚡</div>
      <div><h1>toolblend</h1><div class="sub">Live Parallel Tool-Fusion &amp; Context-Denoising Telemetry</div></div>
    </div>
    <div class="hdr-r">
      <div class="pill"><span class="dot"></span>MCP Engine Active</div>
      <button class="btn" onclick="runLiveBench()">Run Live Blend</button>
    </div>
  </div>

  <div class="grid4">
    <div class="card"><div class="k">Tokens Saved</div><div class="v grn" id="tokSaved">0</div><div class="d" id="tokPct">0% average reduction</div></div>
    <div class="card"><div class="k">LLM Turns Eliminated</div><div class="v blu" id="turns">0</div><div class="d" id="ops">0 ops fused</div></div>
    <div class="card"><div class="k">Est. Cost Saved</div><div class="v ylw" id="usd">$0.00</div><div class="d" id="usdOpus">Opus equiv: $0.00</div></div>
    <div class="card"><div class="k">Connected MCPs</div><div class="v" id="mcpCnt">0</div><div class="d">stdio + Streamable HTTP</div></div>
  </div>

  <div class="cols">
    <div class="card">
      <div class="sec-t"><span>Recent Parallel Blend Traces</span><span class="sub" id="callsCnt">0 calls</span></div>
      <div class="list" id="traces"></div>
    </div>
    <div class="card">
      <div class="sec-t"><span>Discovered External MCP Servers</span><span class="sub">Auto-bridged</span></div>
      <div class="list" id="servers"></div>
    </div>
  </div>
</div>
<script>
function esc(s){return String(s||'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}
async function load(){
  try{
    const r=await fetch('/api/stats');const d=await r.json();if(!d.ok)return;
    const s=d.stats||{};
    document.getElementById('tokSaved').textContent=(d.savedTokens||0).toLocaleString();
    document.getElementById('tokPct').textContent='-'+d.savedPct+'% context reduction';
    document.getElementById('turns').textContent=(s.turnsSaved||0).toLocaleString();
    document.getElementById('ops').textContent=(s.opsBlended||0).toLocaleString()+' ops fused';
    document.getElementById('usd').textContent='$'+(d.savedUsdSonnet||0).toFixed(3);
    document.getElementById('usdOpus').textContent='Opus equiv: $'+(d.savedUsdOpus||0).toFixed(3);
    document.getElementById('mcpCnt').textContent=(d.servers||[]).length;
    document.getElementById('callsCnt').textContent=(s.calls||0)+' total calls';
    const tr=document.getElementById('traces');
    const rawList=s.recentTraces||[];
    const filtered=rawList.filter(t=>t.savedPct>0);
    const list=filtered.length?filtered:rawList;
    tr.innerHTML=list.length?list.slice(0,6).map(t=>'<div class="row"><div class="row-l"><div class="row-t">'+esc(t.ops.join(' + '))+'</div><div class="row-s">'+t.opsCount+' ops in '+t.ms+'ms · '+t.rawTokens+' → '+t.finalTokens+' tokens</div></div><span class="badge">-'+t.savedPct+'%</span></div>').join(''):'<div class="row"><div class="row-l"><div class="row-t">Click "Run Live Blend" to record your first trace</div></div></div>';
    const sv=document.getElementById('servers');
    const sl=d.servers||[];
    sv.innerHTML=sl.length?sl.map(x=>'<div class="row"><div class="row-l"><div class="row-t">'+esc(x.name)+'</div><div class="row-s">'+esc(x.target)+'</div></div><span class="badge blu">'+esc(x.transport)+'</span></div>').join(''):'<div class="row"><div class="row-l"><div class="row-t">No external MCP servers detected yet</div></div></div>';
  }catch(e){}
}
async function runLiveBench(){await fetch('/api/bench',{method:'POST'});load();}
load();setInterval(load,2500);
</script>
</body>
</html>`;
