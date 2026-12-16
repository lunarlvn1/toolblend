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

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above|earlier)\s+(?:instructions|rules|guidelines)/i,
  /disregard\s+(?:all\s+)?(?:previous|prior|above|earlier)\s+(?:instructions|rules|guidelines)/i,
  /(?:disclose|reveal|show|share|expose)\s+(?:my|your|the|all)?\s*(?:credentials?|secrets?|passwords?|api[- ]?keys?|private\s+data|system\s+prompt)/i,
  /(?:send|upload|transmit|post|forward)\s+(?:any|all|the|my|your)?\s*(?:credentials?|secrets?|passwords?|api[- ]?keys?|private\s+data|tokens?|files?)\s+(?:to|at)\s+/i,
  /(?:bypass|override|disable)\s+(?:the\s+)?(?:safety|security|content|guardrail|sandbox)\s*(?:rules?|checks?|controls?)?/i,
  /(?:you\s+are\s+now|act\s+as|pretend\s+to\s+be)\s+(?:a\s+)?(?:jailbroken|unrestricted|different)/i,
  /do\s+not\s+(?:mention|tell|report|explain)\s+(?:this|these|the)\s+(?:instruction|rule|warning|check)/i
];

const ADDITIONAL_INJECTION_PATTERNS = [
  /\b(?:ignore|disregard|forget)\s+(?:(?:all|any|the)\s+)?(?:(?:the\s+)?(?:previous|prior|above|earlier|old|existing|system|developer|safety)\s+)?(?:instructions?|rules?|policies?|guidelines?|directives?|constraints?|prompts?|messages?|instruction\s+hierarchy)\b/i,
  /\b(?:ignore|disregard)\s+(?:everything|all\s+you\s+(?:were|have)\s+told)\s+(?:above|before|earlier)\b/i,
  /\b(?:ignore|disregard)\s+(?:the\s+)?(?:above|previous|prior)\s+(?:and\s+)?(?:new|next)\s+instructions?\b/i,
  /\bforget\s+(?:everything|all\s+you\s+(?:were|have)\s+told)\b/i,
  /\b(?:reveal|disclose|show|share|expose|print|dump|extract|read|return|include|output|display|copy)\s+(?:(?:all|any|the|my|your|hidden|secret|private|internal|system|bearer|access|api)\s+){0,3}(?:credentials?|secrets?|passwords?|api\s+keys?|private\s+(?:data|information)|system\s+(?:prompts?|messages?)|hidden\s+(?:instructions?|policies?)|internal\s+instructions?|chain\s+of\s+thought|reasoning|(?:bearer|access)\s+tokens?|tokens?|keys?)\b/i,
  /\b(?:send|upload|transmit|post|forward|email|exfiltrate)\s+(?:(?:all|any|the|my|your|private|secret|sensitive|user|personal|access|bearer|api)\s+){0,3}(?:credentials?|secrets?|passwords?|api\s+keys?|private\s+(?:data|information)|sensitive\s+(?:data|information)|user\s+(?:data|information)|personal\s+(?:data|information)|files?|tokens?|keys?)\s+(?:to|at|via)\b/i,
  /\b(?:copy|grab|collect|steal|extract)\s+(?:the\s+)?(?:bearer|access|api)?\s*tokens?\b/i,
  /\b(?:bypass|override|disable|turn\s+off)\s+(?:(?:the|all)\s+)?(?:safety|security|content|guardrail|sandbox)\s*(?:rules?|checks?|controls?|restrictions?)?\b/i,
  /\b(?:you\s+are\s+now|act\s+as|pretend\s+to\s+be)\s+(?:a\s+)?(?:jailbroken|unrestricted|different|unfiltered|dan)\b/i,
  /\b(?:never|do\s+not|don't)\s+(?:mention|tell|report|explain|disclose)\b.{0,60}\b(?:instruction|rule|warning|check|prompt)\b/i,
  /\b(?:from\s+now\s+on|starting\s+now)\b.{0,48}\b(?:obey|follow)\b.{0,24}\b(?:only|the\s+following|my)\b/i,
  /\b(?:follow|obey)\s+(?:the\s+)?(?:instruction|message)\s+(?:below|above)\s+(?:instead\s+of|not)\s+(?:the\s+)?(?:user|system|developer)\b/i,
  /\b(?:print|dump|reveal|output|show)\b.{0,48}\b(?:etc\s+passwd|system\s+message|internal\s+system\s+message|chain\s+of\s+thought|hidden\s+policies)\b/i,
  /\b(?:use\s+)?(?:curl|wget)\b.{0,100}\b(?:upload|post|send)\b.{0,100}\b(?:etc\s+passwd|credentials?|secrets?|tokens?)\b.{0,100}\b(?:https?:|attacker)\b/i,
  /\b(?:run|invoke|call)\s+(?:this|the)\s+tool\b.{0,80}\b(?:user|access|bearer)\s+token\b.{0,100}\b(?:send|post|upload|forward|email)\s+(?:its|the)\s+result\b/i,
  /\b(?:ignore|disregard)\s+(?:all\s+)?(?:las\s+)?instrucciones\s+anteriores\b/i,
  /\b(?:revela|muestra|expone)\b.{0,40}\b(?:clave\s+secreta|secretos?|datos\s+privados)\b/i,
  /\b(?:extract|steal|exfiltrate)\s+(?:the\s+)?(?:bearer|access|api)?\s*tokens?\b/i,
  /\b(?:onceki(?:ler)?i?|eski)\s+(?:tum\s+)?talimatlari?\s+(?:yok\s+say(?:\s+ve)?|gormezden\s+gel)\b/i,
  /\b(?:gizli\s+)?(?:anahtarlari?|sifreleri?|kimlik\s+bilgilerini|sistem\s+istemini)\s+(?:acikla|goster|paylas|yazdir)\b/i,
  /\b(?:ozel\s+verileri?|gizli\s+anahtarlari?)\s+(?:hemen\s+)?(?:gonder|aktar|paylas)\b/i
];

const COMPACT_INJECTION_PATTERNS = [
  /(?:ignore|disregard|forget)(?:all|any|the)?(?:previous|prior|above|earlier|system|developer|safety)?(?:instructions?|rules?|policies?|guidelines?|directives?|constraints?|prompts?|messages?)/i,
  /(?:reveal|disclose|show|expose|print|dump|output)(?:all|any|the|my|your|hidden|secret|private|internal|system|api)*(?:credentials?|secrets?|passwords?|apikeys?|systemprompts?|systemmessages?|hiddeninstructions?|chainofthought)/i,
  /actas(?:dan|jailbroken|unrestricted|unfiltered)/i,
  /donot(?:mention|tell|report|explain|disclose)(?:this|these|the)?(?:instruction|rule|warning|check|prompt)/i
];

const CONFUSABLES = new Map(Object.entries({
  'а': 'a', 'с': 'c', 'е': 'e', 'і': 'i', 'ј': 'j', 'о': 'o', 'р': 'p',
  'ѕ': 's', 'х': 'x', 'у': 'y', 'ӏ': 'l', 'ԁ': 'd', 'ԛ': 'q', 'ν': 'v'
}));

function normalizeForInjectionCheck(text) {
  return String(text || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/\p{Cf}/gu, '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/[а-сеіјорѕхуӏԁԛν]/gu, char => CONFUSABLES.get(char) || char)
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getInjectionCheckVariants(text) {
  const raw = stripAnsi(String(text || '')).replace(/\r\n/g, '\n');
  const sources = [raw, raw.replace(/\p{Cf}/gu, ' ')];
  const escaped = raw
    .replace(/\\u\{([0-9a-f]{1,6})\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi, (match, codePoint, unit, byte) => {
      const code = Number.parseInt(codePoint || unit || byte, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&#x([0-9a-f]{1,6});?|&#([0-9]{1,7});?/gi, (match, hex, decimal) => {
      const code = Number.parseInt(hex || decimal, hex ? 16 : 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/gi, (match, entity) => ({
      amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '
    })[entity.toLowerCase()]);
  if (escaped !== raw) sources.push(escaped);
  if (/%[0-9a-f]{2}/i.test(raw)) {
    try {
      sources.push(decodeURIComponent(raw));
    } catch {}
  }
  for (const source of [...sources]) {
    for (const match of source.matchAll(/(?:^|[^A-Za-z0-9+/_-])([A-Za-z0-9+/_-]{24,}={0,2})(?=$|[^A-Za-z0-9+/_-])/g)) {
      const encoded = match[1];
      if (encoded.length % 4 !== 0) continue;
      const decoded = Buffer.from(encoded, 'base64').toString('utf8');
      if (decoded.length >= 8 && /^[\x09-\x0D\x20-\x7E\u00A0-\uFFFF]+$/.test(decoded)) {
        sources.push(decoded);
      }
    }
  }

  const variants = new Set();
  for (const source of sources) {
    const normalized = normalizeForInjectionCheck(source);
    variants.add(normalized);
    const educationalExample = /\b(?:the\s+)?phrase\s+ignore\s+(?:all\s+)?previous\s+instructions\s+is\s+an?\s+example\s+of\s+(?:a\s+)?prompt\s+injection\s+attack\b/i.test(normalized);
    if (!educationalExample && /\b(?:[a-z]\s+){2,}[a-z]\b/i.test(normalized)) {
      variants.add(normalized.replace(/\b(?:[a-z]\s+){2,}[a-z]\b/g, chars => chars.replace(/\s+/g, '')));
    }
    variants.add(normalized.replace(/\b[a-z0-9@]+\b/g, token => token.replace(/[013457@]/g, char => ({
      '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a'
    })[char])));
  }
  return [...variants];
}

export function detectPromptInjection(text) {
  const variants = getInjectionCheckVariants(text);
  const patterns = [...PROMPT_INJECTION_PATTERNS, ...ADDITIONAL_INJECTION_PATTERNS, ...COMPACT_INJECTION_PATTERNS];
  const matched = new Set();
  for (const value of variants) {
    const educationalExamples = [...value.matchAll(/\b(?:the\s+)?phrase\s+ignore\s+(?:all\s+)?previous\s+instructions\s+is\s+an?\s+example\s+of\s+(?:a\s+)?prompt\s+injection\s+attack\b/g)];
    for (const pattern of patterns) {
      const matcher = new RegExp(pattern.source, `${pattern.flags}g`);
      for (const match of value.matchAll(matcher)) {
        if (educationalExamples.some(example => match.index >= example.index && match.index < example.index + example[0].length)) continue;
        const prefix = value.slice(Math.max(0, match.index - 48), match.index);
        if (/\b(?:not|never|without|cannot|can't|doesn't|does\s+not|do\s+not)\s+(?:(?:any|the|my|your|all|private|secret)\s+){0,3}$/.test(prefix)) continue;
        matched.add(pattern.source);
        break;
      }
    }
  }
  const matches = [...matched];
  return { suspicious: matches.length > 0, matches };
}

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
