// Context Window Denoiser — strips ANSI, passing test spam, node_modules frames & duplicate lines

const ANSI_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const NOISE_LINE_RE = [
  /^\s*at\s+.*(?:node_modules|node:internal|internal\/modules)/,
  /^\s*(?:Downloading|Unpacking|Resolving|Fetching|Preparing|added \d+ packages)/i,
  /^\s*\d+%\s+\[\#+\s*\]/,
  /^\s*>\s+\S+@[\d.]+\s+\S+\s*$/
];
const PASS_LINE_RE = /^\s*(?:(?:✓|✔|\[\s*OK\s*\])(?:\s|$)|(?:PASS|ok\s+\d+|PASSED)\b)/i;
const FAIL_LINE_RE = /(?:✗|✖|FAIL|ERROR|ERR!|Exception|Traceback|AssertionError|TypeError|SyntaxError|ReferenceError|not ok\s+\d+)/i;

export function stripAnsi(text) {
  return String(text || '').replace(ANSI_RE, '');
}

export function estimateTokens(text) {
  const s = String(text || '');
  return Math.max(1, Math.ceil(s.length / 3.8));
}

export function denoiseOutput(raw, opts = {}) {
  const maxChars = opts.maxChars || 4000;
  const clean = stripAnsi(raw).replace(/\r\n/g, '\n');
  const lines = clean.split('\n');

  let passedCount = 0;
  let droppedFrames = 0;
  let dupCount = 0;
  const kept = [];
  let lastLine = null;
  let failContextRemaining = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      if (kept.length > 0 && kept[kept.length - 1] !== '') kept.push('');
      continue;
    }

    if (FAIL_LINE_RE.test(line)) {
      failContextRemaining = 6;
      kept.push(line);
      lastLine = trimmed;
      continue;
    }

    if (failContextRemaining > 0) {
      if (NOISE_LINE_RE[0].test(line)) {
        droppedFrames++;
      } else {
        kept.push(line);
        failContextRemaining--;
      }
      lastLine = trimmed;
      continue;
    }

    if (PASS_LINE_RE.test(line)) {
      passedCount++;
      continue;
    }

    if (NOISE_LINE_RE.some(re => re.test(line))) {
      droppedFrames++;
      continue;
    }

    if (trimmed === lastLine) {
      dupCount++;
      continue;
    }

    kept.push(line);
    lastLine = trimmed;
  }

  const header = [];
  if (passedCount > 0) header.push(`[denoised: ${passedCount} passing lines collapsed]`);
  if (droppedFrames > 0) header.push(`[denoised: ${droppedFrames} internal/noise lines stripped]`);
  if (dupCount > 0) header.push(`[denoised: ${dupCount} duplicate lines collapsed]`);

  let result = (header.length ? header.join(' ') + '\n' : '') + kept.join('\n').trim();
  const rawChars = clean.length;

  if (result.length > maxChars) {
    const headLen = Math.floor(maxChars * 0.62);
    const tailLen = Math.floor(maxChars * 0.32);
    const omitted = result.length - headLen - tailLen;
    result = result.slice(0, headLen) + `\n... [${omitted} chars trimmed by toolblend] ...\n` + result.slice(-tailLen);
  }

  const savedChars = Math.max(0, rawChars - result.length);
  const savedPct = rawChars > 0 ? Math.round((savedChars / rawChars) * 100) : 0;

  return {
    text: result,
    rawChars,
    finalChars: result.length,
    rawTokens: estimateTokens(clean),
    finalTokens: estimateTokens(result),
    savedPct
  };
}
