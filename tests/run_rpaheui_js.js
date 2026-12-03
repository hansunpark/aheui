// IDE의 rpaheui 실행기(ide/rpaheui.js)를 네이티브 포트(aheui --rpaheui)와 비교한다:
// -O2 어셈블리가 글자 하나까지 같은지, 실행 결과(출력, 종료 코드)가 같은지, 되감기(stepBack) 후 다시 실행해도 같은지.
// 사용법: node tests/run_rpaheui_js.js <aheui.exe> <폴더 또는 .aheui ...>   (.in 파일이 있으면 입력으로 쓴다)
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const Rpaheui = require('../ide/rpaheui.js');

const [exe, ...targets] = process.argv.slice(2);
if (!exe || !targets.length) { console.error('usage: node tests/run_rpaheui_js.js <aheui.exe> <dir|file ...>'); process.exit(2); }
const LIMIT = 5_000_000;

const files = [];
const walk = p => {
  if (fs.statSync(p).isDirectory()) for (const f of fs.readdirSync(p).sort()) { if (!f.startsWith('.')) walk(path.join(p, f)); }
  else if (p.endsWith('.aheui')) files.push(p);
};
targets.forEach(walk);

let ok = 0, fail = 0, skip = 0;
for (const f of files) {
  const code = fs.readFileSync(f).toString('utf8'); // BOM을 지우지 않는다 (rpaheui처럼)
  const inFile = f.slice(0, -6) + '.in';
  const input = fs.existsSync(inFile) ? fs.readFileSync(inFile) : Buffer.alloc(0);
  const problems = [];

  let jsAsm;
  try { jsAsm = Rpaheui.writeAsm(Rpaheui.compile(code)); } catch (e) { jsAsm = 'ERROR'; }
  const nat = spawnSync(exe, ['--rpaheui', '--dump', f], { encoding: 'utf8' });
  const natAsm = nat.status === 0 ? nat.stdout.replace(/\r\n/g, '\n') : 'ERROR';
  if (jsAsm !== natAsm) problems.push('어셈블리가 다름');

  const m = new Rpaheui.Machine(code, input);
  while (!m.halted && m.steps < LIMIT) m.step();
  if (!m.halted) { skip++; continue; }
  const run = spawnSync(exe, ['--rpaheui', f], { input, timeout: 20000 });
  if (run.status === null) { skip++; continue; }
  const natOut = run.stdout.toString('utf8');
  if (natOut !== m.output || run.status !== m.exitCode)
    problems.push(`실행 결과가 다름: js exit ${m.exitCode} ${JSON.stringify(m.output.slice(0, 80))} ${m.error || ''} / native exit ${run.status} ${JSON.stringify(natOut.slice(0, 80))} ${run.stderr.toString('utf8').trim()}`);

  if (!problems.length && m.steps < 3000) { // 되감기는 처음부터 다시 실행하므로 짧은 것만

    let moves = 0;
    const h = new Rpaheui.Machine(code, input, { history: true, onMove: (a, b, c, d, e, delta) => { moves += delta; } });
    while (!h.halted) h.step();
    const out1 = h.output, steps = h.steps, movesAll = moves;
    while (h.stepBack()) { /* 처음까지 */ }
    if (h.steps !== 0 || h.output !== '' || moves !== 0) problems.push(`되감기 후 처음 상태가 아님 (steps ${h.steps}, moves ${moves})`);
    while (!h.halted) h.step();
    if (h.output !== out1 || h.steps !== steps || moves !== movesAll) problems.push('되감고 다시 실행한 결과가 다름');
  }

  if (problems.length) { fail++; console.log(`FAIL ${f}\n  ${problems.join('\n  ')}`); }
  else ok++;
}
console.log(`${ok} ok, ${fail} fail, ${skip} skip (끝나지 않음)`);
process.exit(fail ? 1 : 0);
