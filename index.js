// dsh-pkill-guard — 拦下会打到自己的 pkill / pgrep / pidwait -f。
//
// `pkill -f 模式` 按完整命令行匹配进程，而发起它的工具 shell 以 `bash -c`
// 运行，命令行里就写着整条命令。模式若能匹配到命令文本，复合命令执行的
// 那一瞬间就是 SIGTERM 掉自己所在的 shell（pgrep/pidwait 则计数虚高或永挂）。
//
// 判定分两步：
//   1. 先把命令文本遮罩成「结构视图」：引号内容、注释、heredoc 正文都按字符
//      占位（长度不变），命令替换 $() 与反引号内部保持可见。只有在命令位置
//      （行首、分隔符、shell 关键字、前缀包装词之后）出现的 pkill/pgrep/pidwait
//      才是候选——引号里的提及、heredoc 文档里的示例都不算。
//   2. 对每个候选，按 procps 选项表解析出 -f 模式，把模式按正则语义去匹配
//      命令原文全文。命中即拒绝。写进脚本文件再执行的 heredoc（.sh 等脚本
//      扩展名，或随后被 bash/python 等显式执行）按同样的规则单独判一次。
//
// 判定与拒绝理由是纯函数（findSelfMatch / reason），test/ 用 node --test 覆盖。

const BASH = "bash";

// procps 里带值的短选项（pgrep(1) / pkill(1) / pidwait(1)）。
const SHORT_VALUE = new Set(["u", "U", "g", "G", "P", "s", "t", "F", "N", "d", "L"]);
// 带值的长选项（值内联 `--uid=1000` 或下一词 `--uid 1000`）。
const LONG_VALUE = new Set([
  "signal", "cgroup", "parent", "runstates", "session",
  "uid", "gid", "euid", "egid", "ns", "nslist",
  "logpidfile", "loguid", "loggid", "pidfile",
]);
// 允许出现在命令名之前的包装词。每个词自身也必须在命令位置（递归判定），
// 所以 `echo timeout 5 pkill -f x` 不会被误判成 timeout 调用。
const WRAPPERS = new Set([
  "if", "while", "until", "then", "else", "elif", "do",
  "sudo", "command", "time", "timeout", "nice", "env", "nohup", "stdbuf", "ionice",
]);
// 脚本扩展名：写进这类文件的 heredoc 正文会被当作命令区单独判定。
const SCRIPT_EXT = /\.(?:sh|bash|zsh|ksh|py|pl|rb|lua|ps1)$/;

function compiled(pattern) {
  try {
    return new RegExp(pattern);
  } catch {
    return null; // 不是 JavaScript 合法正则的，交给 pkill 自己去报错
  }
}

/* ---------------------------------------------------------------- 遮罩视图 --
 * 返回 { mask, spans, heredocs }。
 * mask 与原文等长：引号内容 → "Q"、注释 → 空格、heredoc 正文 → "H"（换行保留）；
 * 引号字符本身保留；命令替换 $() 与反引号内部按命令区递归处理（保持可见）。
 * spans: 每个引号字符串 { start, end, content }（content 已按 bash 规则去转义）。
 * heredocs: 每个 heredoc { bodyStart, bodyEnd, target }（target 为重定向目标文件名，无则 null）。
 */
function buildMask(src) {
  const mask = src.split("");
  const spans = [];
  const heredocs = [];
  maskCommand(0, src.length);
  return { mask: mask.join(""), spans, heredocs };

  function put(from, to, ch) {
    for (let i = from; i < to; i++) if (mask[i] !== "\n") mask[i] = ch;
  }

  function maskCommand(from, to) {
    let i = from;
    while (i < to) {
      const c = src[i];
      if (c === "'") { i = singleQuote(i, to); continue; }
      if (c === '"') { i = doubleQuote(i, to); continue; }
      if (c === "\\" && i + 1 < to) { put(i, i + 2, " "); i += 2; continue; }
      if (c === "#") {
        const prev = i > from ? src[i - 1] : "";
        if (i === from || /[\s;&|(]/.test(prev)) {
          const nl = src.indexOf("\n", i);
          const end = nl === -1 ? to : Math.min(nl + 1, to);
          put(i, end, " ");
          i = end;
          continue;
        }
      }
      if (c === "<" && src[i + 1] === "<" && src[i - 1] !== "<" && src[i + 2] !== "<") {
        const next = heredoc(i, to);
        if (next !== -1) { i = next; continue; }
      }
      if (c === "$" && src[i + 1] === "(") {
        const close = matchParen(i + 1, to);
        maskCommand(i + 2, close === -1 ? to : close);
        i = close === -1 ? to : close + 1;
        continue;
      }
      if (c === "`") {
        const close = src.indexOf("`", i + 1);
        maskCommand(i + 1, close === -1 ? to : close);
        i = close === -1 ? to : close + 1;
        continue;
      }
      i++;
    }
  }

  // 单引号：内容到下一个 ' 为止，无转义。返回结束引号之后的下标。
  function singleQuote(start, to) {
    let i = start + 1;
    let content = "";
    while (i < to && src[i] !== "'") { content += src[i]; i++; }
    const closed = i < to;
    const end = closed ? i : to;
    spans.push({ start, end: closed ? i + 1 : end, content });
    put(start + 1, end, "Q");
    return closed ? i + 1 : end;
  }

  // 双引号：处理 \ 转义；$() 与反引号内部按命令区递归（保持可见）。
  function doubleQuote(start, to) {
    let i = start + 1;
    const contentStart = i;
    let content = "";
    while (i < to) {
      const c = src[i];
      if (c === '"') break;
      if (c === "\\" && i + 1 < to) {
        content += src[i + 1] === "\n" ? "" : src[i + 1];
        put(i, Math.min(i + 2, to), "Q");
        i += 2;
        continue;
      }
      if (c === "$" && src[i + 1] === "(") {
        const close = matchParen(i + 1, to);
        const segEnd = close === -1 ? to : close + 1;
        maskCommand(i + 2, close === -1 ? to : close);
        content += src.slice(i, segEnd); // 命令替换会先执行，其文本保留在 content 里
        i = segEnd;
        continue;
      }
      if (c === "`") {
        const close = src.indexOf("`", i + 1);
        const segEnd = close === -1 ? to : close + 1;
        maskCommand(i + 1, close === -1 ? to : close);
        content += src.slice(i, segEnd);
        i = segEnd;
        continue;
      }
      mask[i] = mask[i] === "\n" ? "\n" : "Q";
      content += c;
      i++;
    }
    const closed = i < to;
    spans.push({ start, end: closed ? i + 1 : to, content });
    if (contentStart === i) put(contentStart, i, "Q"); // 空引号串（""）占位保持词连续
    return closed ? i + 1 : to;
  }

  // i 指向 "<<"。解析定界符并把正文遮罩为 H。返回继续扫描的下标；不识别返回 -1。
  function heredoc(op, to) {
    let j = op + 2;
    if (src[j] === "-") j++;
    let delim = null;
    if (src[j] === "'" || src[j] === '"') {
      const before = spans.length;
      j = singleQuote(j, to);
      delim = spans[before]?.content ?? null;
    } else {
      let d = "";
      while (j < to && /[A-Za-z0-9_]/.test(src[j])) { d += src[j]; j++; }
      delim = d || null;
    }
    if (!delim) return -1;
    const nl = src.indexOf("\n", j);
    const bodyStart = nl === -1 ? to : nl + 1;
    // 重定向目标：heredoc 运算符之前的本行文本里找 "> file"
    const lineStart = src.lastIndexOf("\n", op) + 1;
    const before = src.slice(lineStart, op);
    const t = /(?:^|[\s;|&])>{1,2}\s*([^\s;|&<>]+)/.exec(before);
    const target = t ? t[1] : null;
    let k = bodyStart;
    while (k < to) {
      let le = src.indexOf("\n", k);
      if (le === -1) le = to;
      const line = src.slice(k, le);
      if (line.replace(/^\t+/, "") === delim) {
        heredocs.push({ bodyStart, bodyEnd: k, target });
        put(bodyStart, le === to ? to : le + 1, "H"); // 正文连同定界行一起占位（换行保留）
        return le === to ? to : le + 1;
      }
      k = le === to ? to : le + 1;
    }
    heredocs.push({ bodyStart, bodyEnd: to, target });
    put(bodyStart, to, "H");
    return to;
  }

  // 匹配与 src[openIdx] === "(" 配对的 ")"；跳过引号区。找不到返回 -1。
  function matchParen(openIdx, to) {
    let depth = 0;
    let i = openIdx;
    while (i < to) {
      const c = src[i];
      if (c === "'") { const nx = src.indexOf("'", i + 1); i = nx === -1 ? to : nx + 1; continue; }
      if (c === '"') { i = skipDoubleQuote(i, to); continue; }
      if (c === "(") depth++;
      else if (c === ")") { depth--; if (depth === 0) return i; }
      i++;
    }
    return -1;
  }

  function skipDoubleQuote(start, to) {
    let i = start + 1;
    while (i < to) {
      if (src[i] === "\\") { i += 2; continue; }
      if (src[i] === '"') return i + 1;
      i++;
    }
    return to;
  }
}

/* -------------------------------------------------------------- 命令位置 -- */
// mask[idx] 是候选工具名的首字符。从它往前走：越过空白；分隔符（; & | ( { ` !）
// 即命令边界；回读一个词，包装词或赋值前缀则继续递归（包装词自身也要在命令
// 位置）；带 - 开头的旗标词或时长数字最多容忍两个（timeout/nice 的参数）。
function isCommandPosition(mask, idx) {
  let i = idx - 1;
  let skips = 0;
  let crossedNewline = false;
  while (i >= 0) {
    const c = mask[i];
    if (c === " " || c === "\t" || c === "\n") {
      if (c === "\n") crossedNewline = true;
      i--;
      continue;
    }
    if (c === "H") return true; // heredoc 块之后必是新命令
    if (c === "Q") return false; // 引号词之后跟的词是参数，不是命令
    if (";&|({`!".includes(c)) return true;
    if (c === ")") return false;
    let e = i;
    while (e >= 0 && /[A-Za-z0-9_.+=/-]/.test(mask[e])) e--;
    const word = mask.slice(e + 1, i + 1);
    if (WRAPPERS.has(word)) return isCommandPosition(mask, e);
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) return isCommandPosition(mask, e);
    if (skips < 2 && (/^-[A-Za-z0-9]/.test(word) || /^[0-9]+[smhd]?$/.test(word))) {
      skips++;
      i = e;
      continue;
    }
    // 未知词：换行分隔说明它属于上一条完整命令，工具是新命令；仅空格分隔
    // 说明工具是它的参数。
    return crossedNewline;
  }
  return true;
}

/* --------------------------------------------------------- 选项与模式解析 -- */
// 从工具名之后解析 procps 选项，返回 { full, pattern } 或 null。
// 第一个位置参数即模式；`--` 之后的词是模式；带值选项把值一并吞掉。
function parseInvocation(src, mask, spans, from) {
  const n = src.length;
  let i = from;
  let full = false;
  let ignoreAncestors = false;
  const isSpace = (k) => /\s/.test(mask[k]);
  const wordEndFrom = (k) => {
    let e = k;
    while (e < n && !/[\s;&|()<>`$]/.test(mask[e])) e++;
    return e;
  };
  while (true) {
    while (i < n && isSpace(i)) i++;
    if (i >= n) return null;
    const e = wordEndFrom(i);
    const raw = src.slice(i, e);
    if (raw === "--") {
      i = e;
      while (i < n && isSpace(i)) i++;
      if (i >= n) return null;
      const pe = wordEndFrom(i);
      return { full, pattern: extractPattern(src, spans, i, pe) };
    }
    if (raw.startsWith("--")) {
      const body = raw.slice(2);
      const eq = body.indexOf("=");
      const name = eq === -1 ? body : body.slice(0, eq);
      if (LONG_VALUE.has(name) && eq === -1) {
        // 长选项带值：值在下一个词，一并吞掉
        i = e;
        while (i < n && isSpace(i)) i++;
        i = wordEndFrom(i);
        continue;
      }
      if (name === "full") full = true;
      if (name === "ignore-ancestors") ignoreAncestors = true;
      i = e;
      continue;
    }
    if (raw.length > 1 && raw[0] === "-") {
      let consumeNext = false;
      for (let k = 1; k < raw.length; k++) {
        const ch = raw[k];
        if (SHORT_VALUE.has(ch)) {
          if (k + 1 >= raw.length) consumeNext = true; // 值在下一个词
          break; // 值连写在簇内（-U1000）时簇到此结束
        }
        if (ch === "f") full = true;
        if (ch === "A") ignoreAncestors = true;
      }
      i = e;
      if (consumeNext) { while (i < n && isSpace(i)) i++; i = wordEndFrom(i); }
      continue;
    }
    return { full, pattern: extractPattern(src, spans, i, e), ignoreAncestors };
  }
}

function extractPattern(src, spans, s, e) {
  const q = src[s];
  if (q === "'" || q === '"') {
    const span = spans.find((sp) => sp.start === s);
    if (span) return span.content;
  }
  return src.slice(s, e);
}

/* ------------------------------------------------------------------- 判定 -- */
function scanMask(text, mask, spans) {
  for (const m of mask.matchAll(/\b(?:pkill|pgrep|pidwait)\b/g)) {
    if (!isCommandPosition(mask, m.index)) continue;
    const inv = parseInvocation(text, mask, spans, m.index + m[0].length);
    if (!inv?.full || !inv.pattern) continue;
    if (inv.ignoreAncestors) continue; // -A 已把祖先链排除在外，模式命中也不危险
    const re = compiled(inv.pattern);
    if (re && re.test(text)) return { tool: m[0], pattern: inv.pattern };
  }
  return null;
}

const RE_EXEC = /(?:^|[;&|(\s])(?:bash|zsh|ksh|sh|python3|python|perl|ruby|source)\s+([^\s;|&"']+)/g;

function runsLater(src, from, target) {
  const short = target.replace(/.*\//, "");
  for (const m of src.slice(from).matchAll(RE_EXEC)) {
    if (m[1].replace(/.*\//, "") === short) return true;
  }
  return false;
}

function findSelfMatchCore(text) {
  const { mask, spans, heredocs } = buildMask(text);
  const hit = scanMask(text, mask, spans);
  if (hit) return hit;
  // 写进脚本文件再执行的 heredoc 正文：执行时那份文本仍活在工具 shell 的
  // 命令行里，正文里的 pkill -f 照样能匹配到它。文档类（.md/.txt）不算。
  for (const hd of heredocs) {
    if (!hd.target) continue;
    if (!SCRIPT_EXT.test(hd.target) && !runsLater(text, hd.bodyEnd, hd.target)) continue;
    const body = text.slice(hd.bodyStart, hd.bodyEnd);
    const bh = findSelfMatchCore(body);
    if (bh) return bh;
  }
  return null;
}

/** 返回第一条会匹配到自身的 pkill / pgrep / pidwait -f 调用（含 -f、-9f、--full）；没有则返回 null。 */
export function findSelfMatch(command) {
  if (typeof command !== "string") return null;
  return findSelfMatchCore(command);
}

/** 拒绝理由：说清后果，并按稳健程度给出四种改法。 */
export function reason(hit) {
  const t = hit.tool;
  const effect =
    t === "pkill"
      ? "复合命令中 pkill 会把发起它的 shell 一起 SIGTERM"
      : `${t} 会把发起它的 shell 算进结果：计数虚高，pidwait 则可能永挂`;
  return (
    `${t} -f 的模式 "${hit.pattern}" 会匹配到这条命令自己的文本（工具 shell 以 bash -c 运行，命令行里写着整条命令），${effect}。` +
    `改法按稳健程度任选其一：` +
    `① 锚定目标命令行开头，如 ${t} -f '^node server.js'（工具 shell 的命令行以 bash -c 开头，锚定后匹配不到它）；` +
    `② procps-ng ≥ 4.0.3 加 -A，如 ${t} -A -f "node server.js"（旧 procps 与 BusyBox 没有这个选项）；` +
    `③ 方括号技巧 ${t} -f "[n]ode server.js"（仅当原字符串不出现在命令其他位置时有效）；` +
    `④ 先 ${t} -af '[n]ode server.js'（注意自己加方括号）拿到 PID，再单独一条命令 kill <PID>。`
  );
}

export const inject = ["tools"];

export function apply(ctx) {
  ctx.tools.guard((exec) => {
    if (exec?.name !== BASH) return undefined;
    const hit = findSelfMatch(exec.arguments?.command);
    return hit ? { reason: reason(hit) } : undefined;
  });
}
