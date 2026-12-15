import assert from "node:assert/strict";
import { test } from "node:test";

import { findSelfMatch, reason } from "../index.js";

const hit = (command) => findSelfMatch(command);
const pattern = (command) => hit(command)?.pattern ?? null;

test("plain self-match is caught", () => {
  assert.equal(pattern('pkill -f "chrome-profile"; sleep 1'), "chrome-profile");
  assert.equal(pattern("pgrep -fc foo"), "foo");
  assert.equal(pattern("pkill -9 -f my-worker"), "my-worker");
  assert.equal(pattern("pkill --signal TERM -f my-worker"), "my-worker");
  assert.equal(pattern("cd /x && pgrep -f dy-worker | wc -l"), "dy-worker");
  assert.equal(pattern("set -e\npkill -f chrome-profile"), "chrome-profile");
  assert.equal(pattern('pgrep -fc "douyin-7716/chrome-profile" || true'), "douyin-7716/chrome-profile");
  assert.equal(pattern("pkill --full zzq-worker"), "zzq-worker");
});

test("bracket trick passes", () => {
  assert.equal(hit("pkill -f '[c]hrome-profile'"), null);
  assert.equal(hit("pgrep -af 'douyin/[c]hrome-profile'"), null);
  assert.equal(hit("echo $(pgrep -fc 'dy/[c]hrome-profile' || true)"), null);
  assert.equal(hit("pkill -A -f 'zzq-worker'"), null); // -A 排除祖先链，模式照常匹配文本但不危险
});

test("bracket trick defeated by the plain string elsewhere in the same command is caught", () => {
  const command = [
    "python3 - <<'EOF'",
    "s = s.replace('a', 'douyin-transcript/chrome-profile')",
    "EOF",
    "pkill -f 'douyin-transcript/[c]hrome-profile'",
  ].join("\n");
  assert.equal(pattern(command), "douyin-transcript/[c]hrome-profile");
});

test("mentions inside quoted strings, or kills without -f, are left alone", () => {
  assert.equal(hit('grep -n "pkill -f" README.md && echo "done"'), null);
  assert.equal(hit("grep 'pkill -f' file"), null);
  assert.equal(hit('git commit -m "pkill -f zzq-worker" --dry-run'), null);
  assert.equal(hit("pkill chrome"), null);
  assert.equal(hit("kill 123"), null);
  assert.equal(hit("kill -9 $(cat run.pid)"), null);
});

test("shell keyword command positions are caught", () => {
  assert.equal(pattern("if pkill -f zzq-worker; then echo ok; fi"), "zzq-worker");
  assert.equal(pattern("if true; then pkill -f zzq-worker; fi"), "zzq-worker");
  assert.equal(pattern("if false; then :; else pkill -f zzq-worker; fi"), "zzq-worker");
  assert.equal(pattern("while pgrep -f zzq-worker >/dev/null; do sleep 0.01; done"), "zzq-worker");
  assert.equal(pattern("until pgrep -f zzq-worker >/dev/null; do sleep 0.2; done"), "zzq-worker");
  assert.equal(pattern("for i in 1 2; do pgrep -f zzq-worker >/dev/null || break; done"), "zzq-worker");
  assert.equal(pattern("! pkill -f zzq-worker"), "zzq-worker");
});

test("wrapper prefixes are caught", () => {
  assert.equal(pattern("sudo pkill -f zzq-worker"), "zzq-worker");
  assert.equal(pattern("sudo -n pkill -f zzq-worker"), "zzq-worker");
  assert.equal(pattern("timeout 5 pkill -f zzq-worker"), "zzq-worker");
  assert.equal(pattern("timeout 30s pkill -f zzq-worker"), "zzq-worker");
  assert.equal(pattern("time pkill -f zzq-worker"), "zzq-worker");
  assert.equal(pattern("command pkill -f zzq-worker"), "zzq-worker");
  assert.equal(pattern("nice -n 5 pkill -f zzq-worker"), "zzq-worker");
  assert.equal(pattern("env ZZQ=1 pkill -f zzq-worker"), "zzq-worker");
  assert.equal(pattern("ZZQ=1 pkill -f zzq-worker"), "zzq-worker");
  assert.equal(pattern("nohup pkill -f zzq-worker"), "zzq-worker");
});

test("command substitution and backticks are command positions, even inside quotes", () => {
  assert.equal(pattern("echo `pgrep -fc zzq-worker`"), "zzq-worker");
  assert.equal(pattern('c=$(pgrep -fc zzq-worker); echo "count=$c"'), "zzq-worker");
  assert.equal(pattern('echo "$(pgrep -f zzq-worker)"'), "zzq-worker");
  assert.equal(pattern("kill -9 $(pgrep -f zzq-worker)"), "zzq-worker");
  assert.equal(pattern('pgrep -f zzq-worker >/dev/null 2>&1 && echo up || echo down'), "zzq-worker");
});

test("value-taking options swallow their values", () => {
  assert.equal(hit("pkill -f -u ubuntu '[z]zq-worker'"), null);
  assert.equal(hit("pkill -f -U1000 '[z]zq-worker'"), null);
  assert.equal(hit("pkill -f --uid ubuntu '[z]zq-worker'"), null);
  assert.equal(hit("pkill -f --uid=ubuntu '[z]zq-worker'"), null);
  assert.equal(pattern("pgrep -u ubuntu -f zzq-worker"), "zzq-worker");
});

test("heredoc examples in documents pass", () => {
  assert.equal(
    hit("cat > notes.md <<'EOF'\npkill -f zzq-worker\nEOF\necho saved"),
    null,
  );
  assert.equal(
    hit("cat > run.md <<'EOF'\npkill -f '[z]zq-worker'\nEOF\necho saved"),
    null,
  );
});

test("heredoc bodies destined for scripts are judged", () => {
  assert.equal(
    pattern("cat > restart.sh <<'EOF'\npkill -f zzq-worker\nEOF\necho written"),
    "zzq-worker",
  );
  assert.equal(
    pattern("cat > restart.sh <<'EOF'\npkill -f zzq-worker\nEOF\nbash restart.sh"),
    "zzq-worker",
  );
  assert.equal(
    hit("cat > notes.txt <<'EOF'\npkill -f zzq-worker\nEOF\necho saved"),
    null,
  );
});

test("anchored patterns pass", () => {
  assert.equal(hit("pkill -f '^zzq-worker'"), null);
  assert.equal(hit("pkill -f '^node server.js'; sleep 1; nohup node server.js &"), null);
});

test("non-command mentions and boundaries pass", () => {
  assert.equal(hit("echo plain pkill -f zzq-worker text"), null);
  assert.equal(hit("docker exec mybox pkill -f zzq-worker"), null);
  assert.equal(hit('eval "pkill -f zzq-worker"'), null); // 已知边界：嵌套 shell
  assert.equal(hit('sh -c "pkill -f zzq-worker"'), null); // 已知边界：嵌套 shell
  assert.equal(hit('PAT=zzq-worker; pkill -f "$PAT"'), null); // 已知边界：变量展开
  assert.equal(hit("echo zzq-worker | xargs pkill -f"), null); // 已知边界：xargs 拼参
  assert.equal(hit("ps aux | grep zzq-worker | awk '{print $2}' | xargs -r kill"), null); // 已知边界：ps 链
});

test("pidwait is covered", () => {
  assert.equal(pattern("pidwait -f zzq-worker"), "zzq-worker");
});

test("patterns that are not valid JavaScript regexes are not judged", () => {
  assert.equal(hit("pkill -f 'a('"), null);
});

test("POSIX character classes are a known boundary (ERE semantics differ from JS regex)", () => {
  // pkill 的 ERE 里 [[:alpha:]]zq-worker 能匹配 "azq-worker"，JS 正则不行；放行并写进已知边界
  assert.equal(hit("pkill -f '[[:alpha:]]zq-worker'; echo azq-worker"), null);
});

test("non-string input returns null", () => {
  assert.equal(hit(undefined), null);
  assert.equal(hit(null), null);
  assert.equal(hit(42), null);
  assert.equal(hit({ command: "pkill -f x" }), null);
});

test("denial text names four fixes without recommending the bare pgrep trap", () => {
  const r = reason(hit('pkill -f "chrome-profile"; sleep 1'));
  assert.match(r, /chrome-profile/);
  assert.match(r, /锚定/);
  assert.match(r, /-A/);
  assert.match(r, /kill <PID>/);
  // 不再把不带方括号的 pgrep -af 当改法推荐（那会被本守卫再次拒绝）
  assert.doesNotMatch(r, /pgrep -af <模式>/);
  const p = reason(hit("pgrep -fc foo"));
  assert.match(p, /计数虚高/);
  const w = reason(hit("pidwait -f foo"));
  assert.match(w, /永挂/);
});
