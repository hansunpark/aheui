// 백준 채점기 rpaheui 1.2.2-24 (b66f488) `-O2`를 그대로 옮긴 실행기 (IDE의 "백준(rpaheui -O2)" 실행 규칙).
// src/Aheui.Core/RpaheuiVm.cs와 한 줄씩 대응한다. 고치면 둘 다 고친다.
// - 코드를 rpaheui 어셈블리로 컴파일하고 optimize2를 같은 순서로 돌린다 → -O2 버그(언더플로 검사가 지워지는 것)까지 같다.
// - 값은 64비트 정수(넘치면 감김), 나눗셈·나머지는 파이썬처럼 내림, 가장자리 규칙과 입력 규칙도 rpaheui 그대로.
// - 단계 실행: 한 단계 = 명령이 있는 칸 하나. 커서는 다음에 실행할 칸에 있다.
'use strict';

const Rpaheui = (() => {
  // ── const.py (음수 op는 +26 해서 찾는다: 파이썬 리스트 음수 인덱스) ──
  const DIV = 2, ADD = 3, MUL = 4, MOD = 5, POP = 6, PUSH = 7, DUP = 8, SEL = 9, MOV = 10, NONE = 11, CMP = 12,
    BRZ = 14, SUB = 16, SWAP = 17, HALT = 18, POPNUM = 19, POPCHAR = 20, PUSHNUM = 21, PUSHCHAR = 22,
    BRPOP2 = -3, BRPOP1 = -2, JMP = -1;
  const VAL_QUEUE = 21, VAL_PORT = 27, STORAGE_COUNT = 28;
  const REQSIZE = [0, 0, 2, 2, 2, 2, 1, 0, 1, 0, 1, 0, 2, 0, 1, 0, 2, 2, 0, 1, 1, 0, 0, 2, 1, 0];
  const STACKDEL = [0, 0, 2, 2, 2, 2, 1, 0, 1, 0, 1, 0, 2, 0, 1, 0, 2, 2, 0, 1, 1, 0, 0, 0, 0, 0];
  const STACKADD = [0, 0, 1, 1, 1, 1, 0, 1, 2, 0, 0, 0, 1, 0, 0, 0, 1, 2, 0, 0, 0, 1, 1, 0, 0, 0];
  const OP_NAMES = [null, null, 'DIV', 'ADD', 'MUL', 'MOD', 'POP', 'PUSH', 'DUP', 'SEL', 'MOV', null, 'CMP', null, 'BRZ', null, 'SUB', 'SWAP', 'HALT', 'POPNUM', 'POPCHAR', 'PUSHNUM', 'PUSHCHAR', 'BRPOP2', 'BRPOP1', 'JMP'];
  const HASOP = [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
  const USEVAL = [0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1];
  const VAL_CONSTS = [0, 2, 4, 4, 2, 5, 5, 3, 5, 7, 9, 9, 7, 9, 9, 8, 4, 4, 6, 2, 4, 1, 3, 4, 3, 4, 4, 3];
  const VAL_NUMBER = 21, VAL_UNICODE = 27;
  const ix = op => (op < 0 ? op + 26 : op);
  const req = op => REQSIZE[ix(op)], del = op => STACKDEL[ix(op)], add = op => STACKADD[ix(op)];
  const isBranch = op => op === BRZ || op === BRPOP1 || op === BRPOP2;
  const isJump = op => isBranch(op) || op === JMP;
  const isBinary = op => op === DIV || op === ADD || op === MUL || op === MOD || op === CMP || op === SUB;

  const MV_NONE = -1, MV_RIGHT = 0, MV_RIGHT2 = 2, MV_LEFT = 4, MV_LEFT2 = 6, MV_UP = 8, MV_UP2 = 12, MV_DOWN = 13, MV_DOWN2 = 17,
    MV_HWALL = 18, MV_WALL = 19, MV_VWALL = 20;
  const DIR_DOWN = 1, DIR_RIGHT = 2, DIR_UP = -1, DIR_LEFT = -2;
  const DETERMINISTIC = new Set([MV_DOWN, MV_DOWN2, MV_UP, MV_UP2, MV_LEFT, MV_LEFT2, MV_RIGHT, MV_RIGHT2]);

  class Crash extends Error {}   // rpaheui가 여기서 죽는다 (채점기에서 런타임 에러)
  class Hang extends Error {}    // rpaheui가 여기서 끝없이 돈다 (채점기에서 시간 초과)
  const hang = () => new Hang('rpaheui가 코드를 읽다가 끝없이 돕니다 (글자가 없는 줄/열을 찾는 중) → 채점기에서는 시간 초과');
  const keyError = () => new Crash('rpaheui 컴파일러 오류 (KeyError) → 채점기에서는 런타임 에러');
  const indexError = () => new Crash('rpaheui 컴파일러 오류 (IndexError) → 채점기에서는 런타임 에러');

  const I64 = v => BigInt.asIntN(64, v);
  function floorDiv(a, b, compileTime) {
    if (b === 0n) throw new Crash(compileTime ? 'rpaheui -O2가 상수 계산을 미리 하다가 0으로 나누었습니다 (채점기에서는 실행 전에 런타임 에러)' : '0으로 나누었습니다 (채점기에서는 런타임 에러)');
    if (a === -(1n << 63n) && b === -1n) throw new Crash('64비트 나눗셈 넘침 (채점기에서는 런타임 에러)');
    let q = a / b;
    if (a % b !== 0n && ((a < 0n) !== (b < 0n))) q -= 1n;
    return q;
  }
  function floorMod(a, b, compileTime) {
    if (b === 0n) throw new Crash(compileTime ? 'rpaheui -O2가 상수 계산을 미리 하다가 0으로 나누었습니다 (채점기에서는 실행 전에 런타임 에러)' : '0으로 나머지를 구했습니다 (채점기에서는 런타임 에러)');
    if (b === -1n) return 0n;
    let m = a % b;
    if (m !== 0n && ((m < 0n) !== (b < 0n))) m += b;
    return m;
  }

  /** 파이썬 dict처럼 넣은 순서를 지키는 label → 줄 번호 표 (JS Map이 그렇다) */
  function getLabel(map, k) {
    if (!map.has(k)) throw keyError();
    return map.get(k);
  }

  /** rpaheui -O2로 컴파일. 돌려주는 줄: { op, val(BigInt 또는 수), cell: {r,c,dir,step} | null } */
  function compile(text) {
    // ── PrimitiveProgram ──
    const pane = new Map();
    let row = 0, col = 0, maxCol = 0;
    for (const ch of text) {
      if (ch === '\n') { row++; maxCol = Math.max(maxCol, col); col = 0; continue; }
      const cp = ch.codePointAt(0);
      pane.set(row + ',' + col, cp >= 0xAC00 && cp <= 0xD7A3 ? cp : 0);
      col++;
    }
    maxCol = Math.max(maxCol, col);
    const maxRow = row;
    const has = (r, c) => pane.has(r + ',' + c);
    const decode = (r, c) => {
      const code = pane.get(r + ',' + c) || 0;
      if (!code) return [NONE, MV_NONE, -1];
      const b = code - 0xAC00;
      return [Math.floor(b / 588), Math.floor(b / 28) % 21, b % 28];
    };
    const advance = (r, c, d, step) => {
      let guard = 0;
      if (d === DIR_DOWN) {
        r += step;
        if (r > maxRow) { r = 0; while (!has(r, c)) { r++; if (++guard > maxRow + 1) throw hang(); } }
      } else if (d === DIR_RIGHT) {
        c += step;
        if (c > maxCol) c = 0;
      } else if (d === DIR_UP) {
        r -= step;
        if (r < 0) { r = maxRow; while (!has(r, c)) { r--; if (++guard > maxRow + 1) throw hang(); } }
      } else if (d === DIR_LEFT) {
        c -= step;
        if (c < 0) { c = maxCol; while (!has(r, c)) { c--; if (++guard > maxCol + 1) throw hang(); } }
      } else throw new Crash('rpaheui 컴파일러 오류 (방향)');
      return [r, c];
    };
    const dirFromMv = (mv, d, step) => {
      switch (mv) {
        case MV_RIGHT: return [DIR_RIGHT, 1];
        case MV_RIGHT2: return [DIR_RIGHT, 2];
        case MV_LEFT: return [DIR_LEFT, 1];
        case MV_LEFT2: return [DIR_LEFT, 2];
        case MV_UP: return [DIR_UP, 1];
        case MV_UP2: return [DIR_UP, 2];
        case MV_DOWN: return [DIR_DOWN, 1];
        case MV_DOWN2: return [DIR_DOWN, 2];
        case MV_WALL: return [-d, step];
        case MV_HWALL: return d === DIR_UP || d === DIR_DOWN ? [-d, step] : [d, step];
        case MV_VWALL: return d === DIR_RIGHT || d === DIR_LEFT ? [-d, step] : [d, step];
        default: return [d, step];
      }
    };

    let lines = [];
    let labels = new Map();

    // ── serialize ──
    if (pane.size === 0) throw hang();
    {
      const jobs = [[0, 0, DIR_DOWN, 1, -1]];
      const codeMap = new Map();
      const K = (r, c, d, s) => `${r},${c},${d},${s}`;
      const addLine = (op, val, cell) => { lines.push({ op, val: BigInt(val), cell }); return lines.length - 1; };
      let guard = 0, head = 0;
      while (head < jobs.length) {
        let [r, c, d, step, marker] = jobs[head++];
        if (marker >= 0) labels.set(marker, lines.length);
        for (;;) {
          if (++guard > 50_000_000) throw hang();
          if (!has(r, c)) { [r, c] = advance(r, c, d, step); continue; }
          let [op, mv, val] = decode(r, c);
          const [nd, ns] = dirFromMv(mv, d, step);
          if (DETERMINISTIC.has(mv)) { d = nd; step = ns; }
          const k = K(r, c, d, step);
          if (codeMap.has(k)) {
            const index = codeMap.get(k);
            codeMap.set(K(r, c, d + 5, step), lines.length);
            const pd = K(r, c, d + 10, step);
            const target = codeMap.has(pd) ? codeMap.get(pd) : index;
            const labelId = lines.length;
            labels.set(labelId, target);
            addLine(JMP, labelId, null);
            break;
          }
          codeMap.set(k, lines.length);
          d = nd; step = ns;
          const cell = { r, c, dir: d, step };
          if (HASOP[op]) {
            if (op === POP) op = val === VAL_NUMBER ? POPNUM : val === VAL_UNICODE ? POPCHAR : op;
            else if (op === PUSH) op = val === VAL_NUMBER ? PUSHNUM : val === VAL_UNICODE ? PUSHCHAR : op;
            if (op === PUSH) addLine(op, VAL_CONSTS[val], cell);
            else {
              const rq = req(op);
              if (rq > 0) {
                const brop = rq === 1 ? BRPOP1 : BRPOP2;
                const idx = lines.length;
                codeMap.set(K(r, c, d + 10, step), idx);
                addLine(brop, idx, cell);
                codeMap.set(K(r, c, d, step), idx + 1);
                if (USEVAL[ix(op)]) {
                  if (op === BRZ) {
                    addLine(op, idx, cell);
                    const alt0 = advance(r, c, -d, step);
                    jobs.push([alt0[0], alt0[1], -d, step, idx]);
                  } else addLine(op, val, cell);
                } else addLine(op, -1, cell);
                const alt = advance(r, c, -d, step);
                jobs.push([alt[0], alt[1], -d, step, idx]);
              } else if (USEVAL[ix(op)]) addLine(op, val, cell);
              else {
                addLine(op, -1, cell);
                if (op === HALT) break;
              }
            }
          }
          [r, c] = advance(r, c, d, step);
        }
      }
    }

    const L = v => Number(v); // 줄 값 → label 번호
    const at = i => { if (i < 0 || i >= lines.length) throw indexError(); return lines[i]; };

    const optimizeJump = () => {
      for (const label of [...labels.keys()]) {
        const l = at(labels.get(label));
        if (l.op === JMP) labels.set(label, getLabel(labels, L(l.val)));
      }
    };

    const optimizeAdjust = reach => {
      const useless = new Array(reach.length);
      let count = 0;
      for (let i = 0; i < reach.length; i++) { useless[i] = count; if (!reach[i]) count++; }
      const nw = [];
      const newLabels = new Map();
      for (let i = 0; i < lines.length; i++) {
        if (!reach[i]) continue;
        const l = lines[i];
        nw.push(l);
        if (isJump(l.op)) {
          const target = getLabel(labels, L(l.val));
          if (target >= useless.length) throw indexError();
          newLabels.set(L(l.val), target - useless[target]);
        }
      }
      lines = nw;
      labels = newLabels;
    };

    const optimizeDeadcode2 = () => {
      const N = STORAGE_COUNT;
      const empty = new Array(N).fill(-1);
      const minMap = new Array(lines.length).fill(empty);
      const jobs = [[0, 0, new Array(N).fill(0)]];
      const minList = (l1, l2) => (l1[0] === -1 ? l2.slice() : l1.map((v, i) => Math.min(v, l2[i])));
      const same = (a, b) => a.every((v, i) => v === b[i]);
      let head = 0;
      while (head < jobs.length) {
        let [pc, sel, sizes] = jobs[head++];
        while (pc < lines.length) {
          let stacksize = sizes[sel];
          const { op } = lines[pc];
          const val = L(lines[pc].val);
          const mins = minMap[pc];
          if (mins[sel] >= 0) {
            const minDiff = mins[sel] - sizes[sel];
            if (minDiff <= -del(op) + add(op) && same(minList(mins, sizes), mins)) break;
          }
          if (op === BRPOP1 || op === BRPOP2) {
            if (stacksize >= req(op)) { pc++; continue; }
            minMap[pc] = minList(mins, sizes);
            jobs.push([getLabel(labels, val), sel, sizes.slice()]);
          } else {
            minMap[pc] = minList(mins, sizes);
            stacksize -= del(op);
            if (stacksize < 0) stacksize = 0;
            stacksize += add(op);
            sizes[sel] = stacksize;
            if (op === BRZ) jobs.push([getLabel(labels, val), sel, sizes.slice()]);
            else if (op === JMP) { pc = getLabel(labels, val); continue; }
            else if (op === SEL) { minMap[pc] = minList(mins, sizes); sel = val; }
            else if (op === MOV) sizes[val] += 1;
            else if (op === HALT) break;
          }
          pc++;
        }
      }
      return minMap.map(s => (s[0] >= 0 ? 1 : 0));
    };

    const optimizeOrder = () => {
      // 블록을 옮길 때마다 JMP가 하나 빠지므로 정상이면 줄 수만큼도 돌지 않는다.
      // JMP가 자기 자신으로 가는 경우 등에서 rpaheui는 이 루프를 끝없이 돈다 (채점기에서는 시간 초과).
      let guard = 20000 + 20 * lines.length;
      for (;;) {
        if (--guard < 0) throw new Hang('rpaheui -O2 최적화(optimize_order)가 끝나지 않습니다 → 채점기에서는 실행 전에 시간 초과');
        const jumpMap = new Map(), jumpRmap = new Map();
        lines.forEach((l, dep) => {
          if (l.op !== JMP) return;
          const dest = getLabel(labels, L(l.val));
          jumpMap.set(dep, dest);
          jumpRmap.set(dest, jumpRmap.has(dest) ? -1 : dep);
        });
        let moved = false;
        for (let i = 1; i < lines.length; i++) {
          if (!jumpRmap.has(i)) continue;
          const f = jumpRmap.get(i);
          if (f === -1) continue;
          if (!jumpMap.has(i - 1)) continue;
          let x = i, broke = false;
          while (x + 1 < lines.length) {
            x++;
            if (jumpMap.has(x)) { broke = true; break; }
            if (jumpRmap.has(x)) { x = -1; broke = true; break; }
            if (isBranch(lines[x].op)) { x = -1; broke = true; break; }
          }
          if (!broke) x = -1;
          if (x < 0) continue;
          if (x === f) continue;
          const size = x - i + 1;
          if (x < f) {
            const diff = f - size;
            for (const label of [...labels.keys()]) {
              const dest = labels.get(label);
              if (i <= dest && dest <= x) labels.set(label, dest + diff - 1);
              else if (x < dest && dest <= f) labels.set(label, dest - size);
              else if (f < dest) labels.set(label, dest - 1);
            }
            lines = [...lines.slice(0, i), ...lines.slice(x + 1, f), ...lines.slice(i, x + 1), ...lines.slice(f + 1)];
          } else {
            const diff = i - f;
            for (const label of [...labels.keys()]) {
              const dest = labels.get(label);
              if (i <= dest && dest <= x) labels.set(label, dest - diff);
              else if (f <= dest && dest < i) labels.set(label, dest + size - 1);
              else if (x < dest) labels.set(label, dest - 1);
            }
            lines = [...lines.slice(0, f), ...lines.slice(i, x + 1), ...lines.slice(f + 1, i), ...lines.slice(x + 1)];
          }
          moved = true;
          break;
        }
        if (!moved) break;
      }
      const used = new Set();
      for (const l of lines) if (isJump(l.op)) used.add(L(l.val));
      for (const label of [...labels.keys()]) if (!used.has(label)) labels.delete(label);
    };

    const optimizeOperation = optimizeDup => {
      const n = lines.length;
      const py = i => (i < 0 ? i + n : i); // 파이썬 음수 인덱스
      const jobs = [[0, 0]];
      const queueMap = new Array(n).fill(-1);
      let head = 0;
      while (head < jobs.length) {
        let [pc, inQueue] = jobs[head++];
        while (pc < n) {
          const { op } = lines[pc];
          const val = L(lines[pc].val);
          if (queueMap[pc] >= 0 && (inQueue === 0 || queueMap[pc] === 1)) break;
          queueMap[pc] = inQueue;
          if (isBranch(op)) { jobs.push([pc + 1, inQueue], [getLabel(labels, val), inQueue]); break; }
          if (op === JMP) { jobs.push([getLabel(labels, val), inQueue]); break; }
          pc++;
          if (op === SEL) inQueue = val === VAL_QUEUE || val === VAL_PORT ? 1 : 0;
          else if (op === HALT) break;
        }
      }
      // RPython(채점기)에서 dict.values()는 그때의 목록이다
      const labelTargets = new Set(labels.values());
      const labelRmap = new Map();
      for (const [k, v] of labels) labelRmap.set(v, labelRmap.has(v) ? -1 : k);
      const reach = queueMap.map(q => (q >= 0 ? 1 : 0));
      const q = i => queueMap[py(i)];

      if (optimizeDup) {
        for (let i = 1; i < n; i++) {
          const { op } = lines[i];
          let i1 = i - 1;
          while (lines[py(i1)].op === NONE && i1 >= 0) i1--;
          if (queueMap[i] !== 0 || q(i1) !== 0) continue;
          if (labelTargets.has(i)) continue;
          if (op === DUP && lines[py(i1)].op === PUSH) lines[i] = { op: PUSH, val: lines[py(i1)].val, cell: lines[i].cell };
        }
      }

      for (let i = 2; i < n; i++) {
        let { op, val: v } = lines[i];
        let i1 = i - 1;
        while (lines[py(i1)].op === NONE && i1 >= 1) i1--;
        let i2 = i1 - 1;
        while (lines[py(i1)].op === NONE && i2 >= 0) i2--; // rpaheui 그대로: i2가 아니라 i1을 본다
        const op1 = lines[py(i1)].op, op2 = lines[py(i2)].op;
        let v1 = lines[py(i1)].val;
        const v2 = lines[py(i2)].val;
        if (op2 !== PUSH) continue;
        if (op1 === PUSH) { /* 그대로 */ } else if (op1 === DUP) v1 = v2;
        else continue;
        if (queueMap[i] !== 0 || q(i1) !== 0 || q(i2) !== 0) continue;
        if (labelTargets.has(i1) || labelTargets.has(i)) continue;
        const isJmp = op === JMP;
        if (isJmp) {
          const target = getLabel(labels, L(v));
          if (!labelRmap.has(target)) throw keyError();
          if (labelRmap.get(target) === L(v)) ({ op, val: v } = at(target));
        }
        if (!isBinary(op)) continue;
        let r;
        switch (op) {
          case ADD: r = I64(v2 + v1); break;
          case SUB: r = I64(v2 - v1); break;
          case MUL: r = I64(v2 * v1); break;
          case DIV: r = floorDiv(v2, v1, true); break;
          case MOD: r = floorMod(v2, v1, true); break;
          default: r = v2 >= v1 ? 1n : 0n;
        }
        if (isJmp) {
          lines[py(i1)] = { op: PUSH, val: r, cell: lines[py(i1)].cell };
          lines[py(i2)] = { op: NONE, val: -1n, cell: lines[py(i2)].cell };
          reach[py(i2)] = 0;
          const jv = L(lines[i].val);
          const target = getLabel(labels, jv);
          labels.set(jv, target + 1);
          if (!labelRmap.delete(target)) throw keyError();
          labelRmap.set(target + 1, labelRmap.has(target + 1) ? -1 : jv);
        } else {
          lines[i] = { op: PUSH, val: r, cell: lines[i].cell };
          lines[py(i1)] = { op: NONE, val: -1n, cell: lines[py(i1)].cell };
          lines[py(i2)] = { op: NONE, val: -1n, cell: lines[py(i2)].cell };
          reach[py(i1)] = 0;
          reach[py(i2)] = 0;
        }
      }
      return reach;
    };

    // ── optimize2 ──
    optimizeJump();
    optimizeAdjust(optimizeDeadcode2());
    optimizeOrder();
    const reach = optimizeOperation(true);
    optimizeJump();
    optimizeAdjust(reach);

    return { lines, labels, has, advance, decode, dirFromMv, maxRow, maxCol };
  }

  /** rpaheui `-T asm`과 같은 모양 (주석 없음) */
  function writeAsm(prog) {
    const targets = new Set(prog.labels.values());
    let s = '';
    prog.lines.forEach(({ op, val }, i) => {
      s += targets.has(i) ? `L${i}:`.padEnd(8) : ' '.repeat(8);
      let code = OP_NAMES[ix(op)] || `inst${op}`;
      if (code.length === 3) code += ' ';
      const cv = USEVAL[ix(op)]
        ? (isJump(op) ? `${code} L${String(prog.labels.get(Number(val))).padEnd(3)}` : `${code} ${String(val).padEnd(4)}`)
        : code;
      s += cv.padEnd(10) + '\n';
    });
    return s;
  }

  // ── 저장공간 (aheui.py의 Stack / Queue / Port, 연결 리스트 그대로) ──
  const STACK = 0, QUEUE = 1, PORT = 2;
  const emptyCrash = () => new Crash('빈 저장공간에서 값을 꺼냈습니다 — rpaheui -O2가 이 칸의 언더플로 검사를 지웠습니다 (채점기에서는 런타임 에러)');
  class Store {
    constructor(kind) {
      this.kind = kind;
      this.size = 0;
      this.head = null;
      this.tail = null;
      this.lastPush = 0n;
      if (kind === QUEUE) this.head = this.tail = { value: -1n, next: null };
    }
    pop() {
      const node = this.head;
      if (!node) throw emptyCrash();
      this.head = node.next;
      this.size--;
      return node.value;
    }
    push(v) {
      if (this.kind === QUEUE) {
        const tail = this.tail;
        tail.value = v;
        const nw = { value: -1n, next: null };
        tail.next = nw;
        this.tail = nw;
        this.size++;
        return;
      }
      this.head = { value: v, next: this.head };
      this.size++;
      if (this.kind === PORT) this.lastPush = v;
    }
    dup() {
      if (this.kind === STACK) { if (!this.head) throw emptyCrash(); this.push(this.head.value); }
      else if (this.kind === QUEUE) {
        const head = this.head;
        if (!head) throw emptyCrash();
        this.head = { value: head.value, next: head };
        this.size++;
      } else this.push(this.lastPush);
    }
    swap() {
      const n1 = this.head;
      if (!n1 || !n1.next) throw emptyCrash();
      [n1.value, n1.next.value] = [n1.next.value, n1.value];
    }
    binary(op) {
      let r1, r2;
      if (this.kind === QUEUE) { r1 = this.pop(); r2 = this.pop(); }
      else { r1 = this.pop(); if (!this.head) throw emptyCrash(); r2 = this.head.value; }
      let r;
      switch (op) {
        case ADD: r = I64(r2 + r1); break;
        case SUB: r = I64(r2 - r1); break;
        case MUL: r = I64(r2 * r1); break;
        case DIV: r = floorDiv(r2, r1); break;
        case MOD: r = floorMod(r2, r1); break;
        default: r = r2 >= r1 ? 1n : 0n;
      }
      if (this.kind === QUEUE) this.push(r);
      else this.head.value = r;
    }
    /** 스택/통로: 바닥 → 맨 위, 큐: 앞 → 뒤 */
    items() {
      const r = [];
      for (let n = this.head; n && n !== this.tail && r.length < 100000; n = n.next) r.push(n.value);
      if (this.kind !== QUEUE) r.reverse();
      return r;
    }
  }

  // rpaheui 방향 → IDE 방향 코드 (0 위 1 아래 2 왼쪽 3 오른쪽, +4 두 칸)
  const dirCode = (d, step) => ({ [DIR_UP]: 0, [DIR_DOWN]: 1, [DIR_LEFT]: 2, [DIR_RIGHT]: 3 }[d] | (step === 2 ? 4 : 0));
  const HISTORY_LIMIT = 200000;

  /** IDE 단계 실행기. aheui.js의 Machine과 같은 모양. */
  class Machine {
    constructor(source, input, opts = {}) {
      this.source = source;
      this.keepHistory = !!opts.history;
      this.onMove = opts.onMove || null;
      this.rpaheui = true;
      this.compileError = null;
      try { this.prog = compile(source); } catch (e) { this.prog = null; this.compileError = e; }
      this.setInput(input || '');
      this.reset();
    }

    /** 입력: 문자열(UTF-8로 바꿔 읽음) 또는 바이트 배열 */
    setInput(text) { this.input = typeof text === 'string' ? new TextEncoder().encode(text) : Uint8Array.from(text); }

    reset() {
      this.stores = Array.from({ length: STORAGE_COUNT }, (_, i) => new Store(i === VAL_QUEUE ? QUEUE : i === VAL_PORT ? PORT : STACK));
      this.storage = 0;
      this.pc = 0;
      this.stacksize = 0;
      this.output = '';
      this.steps = 0;
      this.inPos = 0;
      this.halted = false;
      this.exitCode = null;
      this.error = null;
      this.history = [];
      this.dir = 1;
      this.x = 0; this.y = 0;
      if (this.compileError) { this.fail(this.compileError); return; }
      this.syncPos();
    }

    get height() { return this.prog ? this.prog.maxRow + 1 : 0; }
    get size() { return this.prog ? this.prog.lines.length : 0; }
    items(s) { return this.stores[s].items(); }

    fail(e) {
      if (!(e instanceof Crash || e instanceof Hang)) throw e;
      this.error = e.message;
      this.halted = true;
      this.exitCode = 1;
    }

    /** 다음에 실행할 줄(JMP는 따라간다)의 칸 */
    nextCell() {
      if (!this.prog) return null;
      const { lines, labels } = this.prog;
      let pc = this.pc;
      for (let guard = 0; pc < lines.length && guard < lines.length + 1; guard++) {
        const l = lines[pc];
        if (l.op !== JMP) return l.cell;
        pc = labels.get(Number(l.val));
      }
      return null;
    }

    syncPos() {
      const c = this.nextCell();
      if (c) { this.x = c.c; this.y = c.r; }
    }

    readNumber() {
      const inp = this.input;
      const peek = () => (this.inPos < inp.length ? inp[this.inPos] : -1);
      let s = '';
      if (peek() === 0x2D) { s = '-'; this.inPos++; }
      let digits = 0;
      for (;;) {
        const b = peek();
        if (b >= 0x30 && b <= 0x39) { s += String.fromCharCode(b); this.inPos++; digits++; continue; }
        if (b === 0x20 || b === 9 || b === 10) this.inPos++;
        if (!digits) {
          const what = b < 0 ? '입력이 끝났습니다' : `숫자가 아닌 ${b === 0x20 ? '공백' : b === 9 ? '탭' : b === 10 ? '개행' : b === 13 ? '\\r (CRLF 입력?)' : b < 0x80 && b >= 0x20 ? `'${String.fromCharCode(b)}'` : '바이트 0x' + b.toString(16)}를 만났습니다`;
          throw new Crash(`숫자 입력: ${what} (rpaheui는 런타임 에러)`);
        }
        break;
      }
      const v = BigInt(s);
      if (v !== I64(v)) throw new Crash('숫자 입력이 64비트 정수 범위를 넘었습니다 (채점기에서는 런타임 에러)');
      return v;
    }

    readChar() {
      const inp = this.input;
      if (this.inPos >= inp.length) return -1n;
      const b0 = inp[this.inPos];
      const len = b0 < 0x80 ? 1 : (b0 & 0xF0) === 0xF0 ? 4 : (b0 & 0xE0) === 0xE0 ? 3 : (b0 & 0xC0) === 0xC0 ? 2 : 0;
      if (len === 0) return BigInt(b0);
      const buf = inp.slice(this.inPos, this.inPos + len);
      this.inPos += buf.length;
      if (buf.length < len) return -1n;
      try {
        const s = new TextDecoder('utf-8', { fatal: true }).decode(buf);
        return BigInt(s.codePointAt(0));
      } catch { return -1n; }
    }

    writeChar(v) {
      if (!(v >= 0n && v < 0x110000n)) v = 0xFFFDn;
      const n = Number(v);
      this.output += n >= 0xD800 && n <= 0xDFFF ? '�' : String.fromCodePoint(n);
    }

    /** 명령 칸 하나를 실행한다. */
    step() {
      if (this.halted) return false;
      if (!this.prog) { this.halted = true; return false; }
      const { lines, labels } = this.prog;
      const fx = this.x, fy = this.y;
      this.steps++;
      let cell = null, reversed = false;
      try {
        for (let guard = 0; ; guard++) {
          if (this.pc >= lines.length) { this.halt(); break; }
          if (guard > lines.length + 2) throw new Hang('명령 없이 도는 무한 루프 (채점기에서는 시간 초과)');
          const { op, val } = lines[this.pc];
          const sel = this.stores[this.storage];
          const stackok = req(op) <= this.stacksize;
          this.stacksize += -del(op) + add(op);
          if (op === JMP) { this.pc = labels.get(Number(val)); continue; }
          cell = lines[this.pc].cell;
          if (op === BRPOP1 || op === BRPOP2) {
            if (!stackok) { reversed = true; this.pc = labels.get(Number(val)); break; }
            this.pc++;
            continue; // 같은 칸의 명령이 뒤따른다
          }
          if (op === BRZ) {
            if (sel.pop() === 0n) { reversed = true; this.pc = labels.get(Number(val)); }
            else this.pc++;
            break;
          }
          switch (op) {
            case ADD: case SUB: case MUL: case DIV: case MOD: case CMP: sel.binary(op); break;
            case POP: sel.pop(); break;
            case PUSH: sel.push(val); break;
            case DUP: sel.dup(); break;
            case SWAP: sel.swap(); break;
            case SEL: this.storage = Number(val); this.stacksize = this.stores[this.storage].size; break;
            case MOV: { const r = sel.pop(); this.stores[Number(val)].push(r); break; }
            case POPNUM: this.output += sel.pop().toString(); break;
            case POPCHAR: this.writeChar(sel.pop()); break;
            case PUSHNUM: sel.push(this.readNumber()); break;
            case PUSHCHAR: sel.push(this.readChar()); break;
            case NONE: break;
            case HALT: this.pc++; this.halt(); break;
            default: throw new Crash('Missing operator: ' + op);
          }
          if (!this.halted) this.pc++;
          break;
        }
      } catch (e) { this.fail(e); }

      const moves = [];
      if (!this.halted && cell) {
        const d = reversed ? -cell.dir : cell.dir;
        this.dir = dirCode(d, cell.step);
        this.walk(cell, d, cell.step, moves);
        for (const m of moves) if (this.onMove) this.onMove(m[0], m[1], m[2], m[3], m[4], 1, this.steps);
      }
      if (this.keepHistory) {
        this.history.push(moves);
        if (this.history.length > HISTORY_LIMIT) this.history.splice(0, this.history.length - HISTORY_LIMIT);
      }
      return !this.halted;
    }

    halt() {
      this.halted = true;
      const sel = this.stores[this.storage];
      this.exitCode = sel.size > 0 ? Number(BigInt.asUintN(8, sel.pop())) : 0;
    }

    /** 실행한 칸에서 다음 칸까지 rpaheui가 코드를 읽은 길을 따라가며 화살표를 남긴다. */
    walk(cell, d, step, moves) {
      const p = this.prog;
      const next = this.nextCell();
      if (!next) return;
      let r = cell.r, c = cell.c;
      const limit = 4 * (p.maxRow + p.maxCol + 4);
      for (let i = 0; i < limit; i++) {
        let nr, nc;
        try { [nr, nc] = p.advance(r, c, d, step); } catch { break; }
        moves.push([c, r, nc, nr, dirCode(d, step)]);
        r = nr; c = nc;
        if (r === next.r && c === next.c) { this.syncPos(); return; }
        if (p.has(r, c)) [d, step] = p.dirFromMv(p.decode(r, c)[1], d, step);
      }
      moves.length = 0;
      moves.push([cell.c, cell.r, next.c, next.r, dirCode(d, step)]);
      this.syncPos();
    }

    get canStepBack() { return this.history.length > 0; }

    /** 마지막 단계를 되돌린다 (처음부터 한 단계 덜 다시 실행). */
    stepBack() {
      if (!this.history.length) return false;
      const target = this.steps - 1;
      const moves = this.history.pop();
      if (this.onMove) for (const m of moves) this.onMove(m[0], m[1], m[2], m[3], m[4], -1, this.steps);
      const hist = this.history, onMove = this.onMove, keep = this.keepHistory;
      this.onMove = null;
      this.keepHistory = false;
      this.reset();
      while (this.steps < target && this.step()) { /* 다시 실행 */ }
      this.history = hist;
      this.onMove = onMove;
      this.keepHistory = keep;
      return true;
    }
  }

  return { compile, writeAsm, Machine, Crash, Hang };
})();

if (typeof module !== 'undefined') module.exports = Rpaheui;
else globalThis.Rpaheui = Rpaheui;
