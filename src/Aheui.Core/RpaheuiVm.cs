using System.Text;

namespace Aheui;

/// <summary>
/// rpaheui가 여기서 죽는다 (런타임 에러). 컴파일 중(예: 상수 접기에서 0으로 나누기)이거나
/// -O2가 언더플로 검사를 지운 탓에 빈 저장공간에서 값을 꺼낼 때.
/// </summary>
public sealed class RpaheuiCrash(string message) : Exception(message);

/// <summary>rpaheui가 여기서 끝없이 돈다 (채점기에서는 시간 초과). 예: 글자가 하나도 없는 코드.</summary>
public sealed class RpaheuiHang(string message) : Exception(message);

/// <summary>
/// 백준 채점기 rpaheui 1.2.2-24 (b66f488) `-O2`의 컴파일러를 그대로 옮긴 것 (aheui/compile.py).
/// 코드를 rpaheui 어셈블리로 바꾸고 optimize2를 똑같은 순서로 돌린다. -O2 버그(언더플로 검사가 지워지는 것 등)까지 같다.
/// ide/rpaheui.js와 한 줄씩 대응한다. 고치면 둘 다 고친다.
/// </summary>
public sealed class RpaheuiProgram
{
    // ── const.py ──
    public const int DIV = 2, ADD = 3, MUL = 4, MOD = 5, POP = 6, PUSH = 7, DUP = 8, SEL = 9, MOV = 10, NONE = 11, CMP = 12,
        BRZ = 14, SUB = 16, SWAP = 17, HALT = 18, POPNUM = 19, POPCHAR = 20, PUSHNUM = 21, PUSHCHAR = 22,
        BRPOP2 = -3, BRPOP1 = -2, JMP = -1;
    public const int VAL_QUEUE = 21, VAL_PORT = 27, STORAGE_COUNT = 28;

    // 파이썬 리스트를 음수로 인덱싱하는 것(OP_REQSIZE[-3] 등)을 그대로 따르려고 op + 26으로 찾는다.
    static readonly int[] ReqSize = [0, 0, 2, 2, 2, 2, 1, 0, 1, 0, 1, 0, 2, 0, 1, 0, 2, 2, 0, 1, 1, 0, 0, 2, 1, 0];
    static readonly int[] StackDel = [0, 0, 2, 2, 2, 2, 1, 0, 1, 0, 1, 0, 2, 0, 1, 0, 2, 2, 0, 1, 1, 0, 0, 0, 0, 0];
    static readonly int[] StackAdd = [0, 0, 1, 1, 1, 1, 0, 1, 2, 0, 0, 0, 1, 0, 0, 0, 1, 2, 0, 0, 0, 1, 1, 0, 0, 0];
    static readonly string?[] OpNames = [null, null, "DIV", "ADD", "MUL", "MOD", "POP", "PUSH", "DUP", "SEL", "MOV", null, "CMP", null, "BRZ", null, "SUB", "SWAP", "HALT", "POPNUM", "POPCHAR", "PUSHNUM", "PUSHCHAR", "BRPOP2", "BRPOP1", "JMP"];
    static readonly int[] HasOp = [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
    static readonly int[] UseVal = [0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1];
    static readonly int[] ValConsts = [0, 2, 4, 4, 2, 5, 5, 3, 5, 7, 9, 9, 7, 9, 9, 8, 4, 4, 6, 2, 4, 1, 3, 4, 3, 4, 4, 3];
    const int VAL_NUMBER = 21, VAL_UNICODE = 27;

    public static int Req(int op) => ReqSize[op < 0 ? op + 26 : op];
    public static int Del(int op) => StackDel[op < 0 ? op + 26 : op];
    public static int Add(int op) => StackAdd[op < 0 ? op + 26 : op];
    static bool IsBranch(int op) => op is BRZ or BRPOP1 or BRPOP2;
    static bool IsJump(int op) => op is BRZ or BRPOP1 or BRPOP2 or JMP;
    static bool IsBinary(int op) => op is DIV or ADD or MUL or MOD or CMP or SUB;

    // 홀소리 번호
    const int MV_NONE = -1, MV_RIGHT = 0, MV_RIGHT2 = 2, MV_LEFT = 4, MV_LEFT2 = 6, MV_UP = 8, MV_UP2 = 12, MV_DOWN = 13, MV_DOWN2 = 17,
        MV_HWALL = 18, MV_WALL = 19, MV_VWALL = 20;
    public const int DIR_DOWN = 1, DIR_RIGHT = 2, DIR_UP = -1, DIR_LEFT = -2;

    /// <summary>줄마다 붙는 원래 위치. 디버거가 커서와 화살표를 그리는 데 쓴다 (rpaheui의 debug 주석에 해당).</summary>
    public readonly record struct Cell(int R, int C, int Dir, int Step)
    {
        public static readonly Cell None = new(-1, -1, 0, 0);
        public bool IsNone => R < 0;
    }

    struct Line(int op, long val, Cell cell)
    {
        public int Op = op;
        public long Val = val;
        public Cell Cell = cell;
    }

    /// <summary>파이썬 dict처럼 넣은 순서를 지키는 label → 줄 번호 표.</summary>
    sealed class LabelMap
    {
        readonly Dictionary<int, int> _d = new();
        readonly List<int> _order = new();
        public int this[int k]
        {
            get => _d.TryGetValue(k, out var v) ? v : throw new RpaheuiCrash($"rpaheui 컴파일러 오류 (KeyError: label {k})");
            set { if (!_d.ContainsKey(k)) _order.Add(k); _d[k] = value; }
        }
        public bool Contains(int k) => _d.ContainsKey(k);
        public List<int> Keys() => new(_order);
        public List<int> Values() => _order.Select(k => _d[k]).ToList();
        public void Remove(int k) { if (_d.Remove(k)) _order.Remove(k); }
    }

    public int[] Ops = [];
    public long[] Vals = [];
    public Cell[] Cells = [];
    /// <summary>label → 줄 번호 (실행기의 get_label)</summary>
    public Dictionary<int, int> Labels = new();
    List<Line> _lines = new();
    LabelMap _labels = new();

    public int Size => Ops.Length;
    public int LabelOf(int pc) => Labels[(int)Vals[pc]];

    // ── PrimitiveProgram ──
    readonly Dictionary<(int, int), int> _pane = new();
    int _maxRow, _maxCol;

    /// <summary>rpaheui -O2로 컴파일한다. text는 파일 내용을 UTF-8로 푼 그대로 (BOM도 글자 하나로 친다).</summary>
    public static RpaheuiProgram Compile(string text)
    {
        var p = new RpaheuiProgram();
        p.Load(text);
        try
        {
            p.Serialize();
            p.Optimize2();
        }
        catch (Exception e) when (e is IndexOutOfRangeException or ArgumentOutOfRangeException)
        {
            throw new RpaheuiCrash("rpaheui 컴파일러 오류 (IndexError)");
        }
        p.Ops = p._lines.Select(l => l.Op).ToArray();
        p.Vals = p._lines.Select(l => l.Val).ToArray();
        p.Cells = p._lines.Select(l => l.Cell).ToArray();
        foreach (var k in p._labels.Keys()) p.Labels[k] = p._labels[k];
        return p;
    }

    void Load(string text)
    {
        int row = 0, col = 0, maxCol = 0;
        foreach (var rune in text.EnumerateRunes())
        {
            int ch = rune.Value;
            if (ch == '\n')
            {
                row++;
                maxCol = Math.Max(maxCol, col);
                col = 0;
                continue;
            }
            _pane[(row, col)] = ch >= 0xAC00 && ch <= 0xD7A3 ? ch : 0;
            col++;
        }
        _maxCol = Math.Max(maxCol, col);
        _maxRow = row;
    }

    (int op, int mv, int val) Decode((int, int) pos)
    {
        int code = _pane.GetValueOrDefault(pos, 0);
        if (code == 0) return (NONE, MV_NONE, -1);
        int b = code - 0xAC00;
        return (b / 588, b / 28 % 21, b % 28);
    }

    public bool InPane(int r, int c) => _pane.ContainsKey((r, c));

    public (int r, int c) Advance(int r, int c, int d, int step)
    {
        int guard = 0;
        switch (d)
        {
            case DIR_DOWN:
                r += step;
                if (r > _maxRow)
                {
                    r = 0;
                    while (!_pane.ContainsKey((r, c))) { r++; if (++guard > _maxRow + 1) throw Hang(); }
                }
                break;
            case DIR_RIGHT:
                c += step;
                if (c > _maxCol) c = 0;
                break;
            case DIR_UP:
                r -= step;
                if (r < 0)
                {
                    r = _maxRow;
                    while (!_pane.ContainsKey((r, c))) { r--; if (++guard > _maxRow + 1) throw Hang(); }
                }
                break;
            case DIR_LEFT:
                c -= step;
                if (c < 0)
                {
                    c = _maxCol;
                    while (!_pane.ContainsKey((r, c))) { c--; if (++guard > _maxCol + 1) throw Hang(); }
                }
                break;
            default: throw new RpaheuiCrash("rpaheui 컴파일러 오류 (방향)");
        }
        return (r, c);
    }

    static RpaheuiHang Hang() => new("rpaheui가 코드를 읽다가 끝없이 돕니다 (글자가 없는 줄/열을 찾는 중) → 채점기에서는 시간 초과");

    static bool Deterministic(int mv) => mv is MV_DOWN or MV_DOWN2 or MV_UP or MV_UP2 or MV_LEFT or MV_LEFT2 or MV_RIGHT or MV_RIGHT2;

    static (int, int) DirFromMv(int mv, int d, int step) => mv switch
    {
        MV_RIGHT => (DIR_RIGHT, 1),
        MV_RIGHT2 => (DIR_RIGHT, 2),
        MV_LEFT => (DIR_LEFT, 1),
        MV_LEFT2 => (DIR_LEFT, 2),
        MV_UP => (DIR_UP, 1),
        MV_UP2 => (DIR_UP, 2),
        MV_DOWN => (DIR_DOWN, 1),
        MV_DOWN2 => (DIR_DOWN, 2),
        MV_WALL => (-d, step),
        MV_HWALL => d is DIR_UP or DIR_DOWN ? (-d, step) : (d, step),
        MV_VWALL => d is DIR_RIGHT or DIR_LEFT ? (-d, step) : (d, step),
        _ => (d, step),
    };

    void Serialize()
    {
        if (_pane.Count == 0) throw Hang();
        var jobs = new Queue<(int r, int c, int d, int step, int marker)>();
        jobs.Enqueue((0, 0, DIR_DOWN, 1, -1));
        var lines = _lines;
        var codeMap = new Dictionary<(int, int, int, int), int>();
        long guard = 0;

        int AddLine(int op, long val, Cell cell) { lines.Add(new Line(op, val, cell)); return lines.Count - 1; }

        while (jobs.Count > 0)
        {
            var (r, c, d, step, marker) = jobs.Dequeue();
            if (marker >= 0) _labels[marker] = lines.Count;
            while (true)
            {
                if (++guard > 50_000_000) throw Hang();
                if (!_pane.ContainsKey((r, c)))
                {
                    (r, c) = Advance(r, c, d, step);
                    continue;
                }
                var (op, mv, val) = Decode((r, c));
                var (nd, ns) = DirFromMv(mv, d, step);
                if (Deterministic(mv)) { d = nd; step = ns; }
                if (codeMap.TryGetValue((r, c, d, step), out int index))
                {
                    codeMap[(r, c, d + 5, step)] = lines.Count;
                    int target = codeMap.TryGetValue((r, c, d + 10, step), out int t) ? t : index;
                    int labelId = lines.Count;
                    _labels[labelId] = target;
                    AddLine(JMP, labelId, Cell.None);
                    break;
                }
                codeMap[(r, c, d, step)] = lines.Count;
                d = nd;
                step = ns;
                var cell = new Cell(r, c, d, step);
                if (HasOp[op] != 0)
                {
                    if (op == POP) op = val == VAL_NUMBER ? POPNUM : val == VAL_UNICODE ? POPCHAR : op;
                    else if (op == PUSH) op = val == VAL_NUMBER ? PUSHNUM : val == VAL_UNICODE ? PUSHCHAR : op;

                    if (op == PUSH) AddLine(op, ValConsts[val], cell);
                    else
                    {
                        int req = Req(op);
                        if (req > 0)
                        {
                            int brop = req == 1 ? BRPOP1 : BRPOP2;
                            int idx = lines.Count;
                            codeMap[(r, c, d + 10, step)] = idx;
                            AddLine(brop, idx, cell);
                            codeMap[(r, c, d, step)] = idx + 1;
                            if (UseVal[op] != 0)
                            {
                                if (op == BRZ)
                                {
                                    AddLine(op, idx, cell);
                                    var alt0 = Advance(r, c, -d, step);
                                    jobs.Enqueue((alt0.r, alt0.c, -d, step, idx));
                                }
                                else AddLine(op, val, cell);
                            }
                            else AddLine(op, -1, cell);
                            var alt = Advance(r, c, -d, step);
                            jobs.Enqueue((alt.r, alt.c, -d, step, idx));
                        }
                        else
                        {
                            if (UseVal[op] != 0) AddLine(op, val, cell);
                            else
                            {
                                AddLine(op, -1, cell);
                                if (op == HALT) break;
                            }
                        }
                    }
                }
                (r, c) = Advance(r, c, d, step);
            }
        }
    }

    void Optimize2()
    {
        OptimizeJump();
        var reach = OptimizeDeadcode2();
        OptimizeAdjust(reach);
        OptimizeOrder();
        reach = OptimizeOperation(true);
        OptimizeJump();
        OptimizeAdjust(reach);
    }

    void OptimizeAdjust(int[] reach)
    {
        var useless = new int[reach.Length];
        int count = 0;
        for (int i = 0; i < reach.Length; i++)
        {
            useless[i] = count;
            if (reach[i] == 0) count++;
        }
        var nw = new List<Line>();
        var newLabels = new LabelMap();
        for (int i = 0; i < _lines.Count; i++)
        {
            if (reach[i] == 0) continue;
            var l = _lines[i];
            nw.Add(l);
            if (IsJump(l.Op))
            {
                int target = _labels[(int)l.Val];
                newLabels[(int)l.Val] = target - useless[target];
            }
        }
        _lines = nw;
        _labels = newLabels;
    }

    void OptimizeJump()
    {
        foreach (var label in _labels.Keys())
        {
            var l = _lines[_labels[label]];
            if (l.Op == JMP) _labels[label] = _labels[(int)l.Val];
        }
    }

    int[] OptimizeDeadcode2()
    {
        const int N = STORAGE_COUNT;
        var lines = _lines;
        var empty = Enumerable.Repeat(-1, N).ToArray();
        var minMap = new int[lines.Count][];
        for (int i = 0; i < minMap.Length; i++) minMap[i] = empty;
        var jobs = new Queue<(int pc, int sel, int[] sizes)>();
        jobs.Enqueue((0, 0, new int[N]));

        static int[] MinList(int[] l1, int[] l2)
        {
            if (l1[0] == -1) return (int[])l2.Clone();
            var r = new int[N];
            for (int i = 0; i < N; i++) r[i] = Math.Min(l1[i], l2[i]);
            return r;
        }

        while (jobs.Count > 0)
        {
            var (pc, sel, sizes) = jobs.Dequeue();
            while (pc < lines.Count)
            {
                int stacksize = sizes[sel];
                var (op, val) = (lines[pc].Op, (int)lines[pc].Val);
                var mins = minMap[pc];
                if (mins[sel] >= 0)
                {
                    int minDiff = mins[sel] - sizes[sel];
                    if (minDiff <= -Del(op) + Add(op) && MinList(mins, sizes).AsSpan().SequenceEqual(mins)) break;
                }
                if (op is BRPOP1 or BRPOP2)
                {
                    if (stacksize >= Req(op)) { pc++; continue; }
                    minMap[pc] = MinList(mins, sizes);
                    jobs.Enqueue((_labels[val], sel, (int[])sizes.Clone()));
                }
                else
                {
                    minMap[pc] = MinList(mins, sizes);
                    stacksize -= Del(op);
                    if (stacksize < 0) stacksize = 0;
                    stacksize += Add(op);
                    sizes[sel] = stacksize;
                    if (op == BRZ) jobs.Enqueue((_labels[val], sel, (int[])sizes.Clone()));
                    else if (op == JMP) { pc = _labels[val]; continue; }
                    else if (op == SEL)
                    {
                        minMap[pc] = MinList(mins, sizes);
                        sel = val;
                    }
                    else if (op == MOV) sizes[val] += 1;
                    else if (op == HALT) break;
                }
                pc++;
            }
        }
        return minMap.Select(s => s[0] >= 0 ? 1 : 0).ToArray();
    }

    /// <summary>파이썬 슬라이스 lines[a:b] (범위를 넘으면 잘라 내고, b &lt; a면 빈 목록)</summary>
    static List<Line> Slice(List<Line> l, int a, int b)
    {
        a = Math.Clamp(a, 0, l.Count);
        b = Math.Clamp(b, 0, l.Count);
        return b > a ? l.GetRange(a, b - a) : new List<Line>();
    }

    void OptimizeOrder()
    {
        var lines = _lines;
        // 블록을 옮길 때마다 JMP가 하나 빠지므로 정상이면 줄 수만큼도 돌지 않는다.
        // JMP가 자기 자신으로 가는 경우 등에서 rpaheui는 이 루프를 끝없이 돈다 (채점기에서는 시간 초과).
        int guard = 20_000 + 20 * lines.Count;
        while (true)
        {
            if (--guard < 0) throw new RpaheuiHang("rpaheui -O2 최적화(optimize_order)가 끝나지 않습니다 → 채점기에서는 실행 전에 시간 초과");
            var jumpMap = new Dictionary<int, int>();
            var jumpRmap = new Dictionary<int, int>();
            for (int dep = 0; dep < lines.Count; dep++)
            {
                if (lines[dep].Op != JMP) continue;
                int dest = _labels[(int)lines[dep].Val];
                jumpMap[dep] = dest;
                jumpRmap[dest] = jumpRmap.ContainsKey(dest) ? -1 : dep;
            }

            bool moved = false;
            for (int i = 1; i < lines.Count; i++)
            {
                if (!jumpRmap.TryGetValue(i, out int f)) continue;
                if (f == -1) continue;
                if (!jumpMap.ContainsKey(i - 1)) continue;
                int ix = i;
                bool broke = false;
                while (ix + 1 < lines.Count)
                {
                    ix++;
                    if (jumpMap.ContainsKey(ix)) { broke = true; break; }
                    if (jumpRmap.ContainsKey(ix)) { ix = -1; broke = true; break; }
                    if (IsBranch(lines[ix].Op)) { ix = -1; broke = true; break; }
                }
                if (!broke) ix = -1;
                if (ix < 0) continue;
                if (ix == f) continue;

                if (ix < f)
                {
                    //  ... JMP(i-1) | XXX(i) ... JMP(ix) | ... | JMP->i(f) | ...
                    //     b1                  b2           b3        x       b4
                    int size = ix - i + 1;
                    int diff = f - size;
                    foreach (var label in _labels.Keys())
                    {
                        int dest = _labels[label];
                        if (i <= dest && dest <= ix) _labels[label] = dest + diff - 1;
                        else if (ix < dest && dest <= f) _labels[label] = dest - size;
                        else if (f < dest) _labels[label] = dest - 1;
                    }
                    var b1 = Slice(lines, 0, i);
                    var b2 = Slice(lines, i, ix + 1);
                    var b3 = Slice(lines, ix + 1, f);
                    var b4 = Slice(lines, f + 1, lines.Count);
                    lines = [.. b1, .. b3, .. b2, .. b4];
                }
                else
                {
                    //  ... | JMP->i(f) | ... JMP(i-1) | XXX(i) ... JMP(ix) | ...
                    //   b1      x            b2                 b3            b4
                    int size = ix - i + 1;
                    int diff = i - f;
                    foreach (var label in _labels.Keys())
                    {
                        int dest = _labels[label];
                        if (i <= dest && dest <= ix) _labels[label] = dest - diff;
                        else if (f <= dest && dest < i) _labels[label] = dest + size - 1;
                        else if (ix < dest) _labels[label] = dest - 1;
                    }
                    var b1 = Slice(lines, 0, f);
                    var b2 = Slice(lines, f + 1, i);
                    var b3 = Slice(lines, i, ix + 1);
                    var b4 = Slice(lines, ix + 1, lines.Count);
                    lines = [.. b1, .. b3, .. b2, .. b4];
                }
                moved = true;
                break;
            }
            if (!moved) break;
        }
        var used = new HashSet<int>();
        foreach (var l in lines) if (IsJump(l.Op)) used.Add((int)l.Val);
        foreach (var label in _labels.Keys()) if (!used.Contains(label)) _labels.Remove(label);
        _lines = lines;
    }

    int[] OptimizeOperation(bool optimizeDup)
    {
        var lines = _lines;
        int n = lines.Count;
        // 파이썬 음수 인덱스 (lines[-1] = 마지막 줄)
        int Py(int i) => i < 0 ? i + n : i;

        var jobs = new Queue<(int pc, int inQueue)>();
        jobs.Enqueue((0, 0));
        var queueMap = Enumerable.Repeat(-1, n).ToArray();
        while (jobs.Count > 0)
        {
            var (pc, inQueue) = jobs.Dequeue();
            while (pc < n)
            {
                var (op, val) = (lines[pc].Op, (int)lines[pc].Val);
                if (queueMap[pc] >= 0 && (inQueue == 0 || queueMap[pc] == 1)) break;
                queueMap[pc] = inQueue;
                if (IsBranch(op))
                {
                    jobs.Enqueue((pc + 1, inQueue));
                    jobs.Enqueue((_labels[val], inQueue));
                    break;
                }
                if (op == JMP)
                {
                    jobs.Enqueue((_labels[val], inQueue));
                    break;
                }
                pc++;
                if (op == SEL) inQueue = val is VAL_QUEUE or VAL_PORT ? 1 : 0;
                else if (op == HALT) break;
            }
        }

        // RPython(채점기)에서 dict.values()는 그때의 목록이다 (파이썬 3의 살아 있는 view가 아님)
        var labelTargets = new HashSet<int>(_labels.Values());
        var labelRmap = new Dictionary<int, int>();
        foreach (var k in _labels.Keys())
        {
            int v = _labels[k];
            labelRmap[v] = labelRmap.ContainsKey(v) ? -1 : k;
        }
        var reach = queueMap.Select(q => q >= 0 ? 1 : 0).ToArray();

        if (optimizeDup)
        {
            for (int i = 1; i < n; i++)
            {
                int op = lines[i].Op;
                int i1 = i - 1;
                while (lines[Py(i1)].Op == NONE && i1 >= 0) i1--;
                if (queueMap[i] != 0 || queueMap[Py(i1)] != 0) continue;
                if (labelTargets.Contains(i)) continue;
                if (op == DUP && lines[Py(i1)].Op == PUSH)
                    lines[i] = new Line(PUSH, lines[Py(i1)].Val, lines[i].Cell);
            }
        }

        for (int i = 2; i < n; i++)
        {
            var (op, v) = (lines[i].Op, lines[i].Val);
            int i1 = i - 1;
            while (lines[Py(i1)].Op == NONE && i1 >= 1) i1--;
            int i2 = i1 - 1;
            while (lines[Py(i1)].Op == NONE && i2 >= 0) i2--; // rpaheui 그대로: i2가 아니라 i1을 본다
            var (op1, v1) = (lines[Py(i1)].Op, lines[Py(i1)].Val);
            var (op2, v2) = (lines[Py(i2)].Op, lines[Py(i2)].Val);
            if (op2 != PUSH) continue;
            if (op1 == PUSH) { }
            else if (op1 == DUP) v1 = v2;
            else continue;
            if (queueMap[i] != 0 || queueMap[Py(i1)] != 0 || queueMap[Py(i2)] != 0) continue;
            if (labelTargets.Contains(i1) || labelTargets.Contains(i)) continue;
            bool isJmp = op == JMP;
            if (isJmp)
            {
                int target = _labels[(int)v];
                if (!labelRmap.TryGetValue(target, out int rl)) throw new RpaheuiCrash("rpaheui 컴파일러 오류 (KeyError)");
                if (rl == v) (op, v) = (lines[target].Op, lines[target].Val);
            }
            if (!IsBinary(op)) continue;

            long r = op switch
            {
                ADD => unchecked(v2 + v1),
                SUB => unchecked(v2 - v1),
                MUL => unchecked(v2 * v1),
                DIV => RpaheuiVm.FloorDiv(v2, v1, compileTime: true),
                MOD => RpaheuiVm.FloorMod(v2, v1, compileTime: true),
                _ => v2 >= v1 ? 1 : 0,
            };

            if (isJmp)
            {
                lines[Py(i1)] = new Line(PUSH, r, lines[Py(i1)].Cell);
                lines[Py(i2)] = new Line(NONE, -1, lines[Py(i2)].Cell);
                reach[Py(i2)] = 0;
                int jv = (int)lines[i].Val;
                int target = _labels[jv];
                _labels[jv] = target + 1;
                if (!labelRmap.Remove(target)) throw new RpaheuiCrash("rpaheui 컴파일러 오류 (KeyError)");
                labelRmap[target + 1] = labelRmap.ContainsKey(target + 1) ? -1 : jv;
            }
            else
            {
                lines[i] = new Line(PUSH, r, lines[i].Cell);
                lines[Py(i1)] = new Line(NONE, -1, lines[Py(i1)].Cell);
                lines[Py(i2)] = new Line(NONE, -1, lines[Py(i2)].Cell);
                reach[Py(i1)] = 0;
                reach[Py(i2)] = 0;
            }
        }
        return reach;
    }

    /// <summary>rpaheui `-T asm`과 같은 모양의 어셈블리 (주석 없음). 비교·디버깅용.</summary>
    public string WriteAsm()
    {
        var sb = new StringBuilder();
        var targets = new HashSet<int>(Labels.Values);
        for (int i = 0; i < Size; i++)
        {
            int op = Ops[i];
            long val = Vals[i];
            sb.Append(targets.Contains(i) ? $"L{i}:".PadRight(8) : new string(' ', 8));
            string code = OpNames[op < 0 ? op + 26 : op] ?? $"inst{op}";
            if (code.Length == 3) code += " ";
            string codeVal = UseVal[op < 0 ? op + 26 : op] != 0
                ? IsJump(op) ? $"{code} L{Labels[(int)val].ToString().PadRight(3)}" : $"{code} {val.ToString().PadRight(4)}"
                : code;
            sb.Append(codeVal.PadRight(10)).Append('\n');
        }
        return sb.ToString();
    }
}

/// <summary>
/// rpaheui 1.2.2-24의 실행기 (aheui/aheui.py의 mainloop와 저장공간). 값은 64비트 정수(smallint).
/// - 언더플로 검사(BRPOP)는 저장공간의 실제 길이가 아니라 따로 세는 stacksize를 본다.
/// - 나눗셈과 나머지는 파이썬처럼 내림이다 (-7 / 2 = -4, -7 % 2 = 1).
/// - 저장공간은 rpaheui와 같은 연결 리스트라서, 검사가 지워진 채 빈 곳에서 꺼내면 같은 곳에서 죽는다.
///   (큐는 꼬리 보초 노드가 있어 한 번은 -1을 꺼내고 넘어간다.)
/// </summary>
public static class RpaheuiVm
{
    sealed class Link(Link? next, long value)
    {
        public long Value = value;
        public Link? Next = next;
    }

    public enum Kind { Stack, Queue, Port }

    /// <summary>aheui.py의 Stack / Queue / Port</summary>
    public sealed class Store
    {
        public readonly Kind Kind;
        Link? _head, _tail;
        public long Size;
        long _lastPush;

        public Store(Kind kind)
        {
            Kind = kind;
            if (kind == Kind.Queue) _head = _tail = new Link(null, -1);
        }

        static RpaheuiCrash Empty() => new("빈 저장공간에서 값을 꺼냈습니다 — rpaheui -O2가 이 칸의 언더플로 검사를 지웠습니다 (채점기에서는 런타임 에러)");

        public long Pop()
        {
            var node = _head ?? throw Empty();
            _head = node.Next;
            Size--;
            return node.Value;
        }

        public void Push(long v)
        {
            if (Kind == Kind.Queue)
            {
                var tail = _tail!;
                tail.Value = v;
                var nw = new Link(null, -1);
                tail.Next = nw;
                _tail = nw;
                Size++;
                return;
            }
            _head = new Link(_head, v);
            Size++;
            if (Kind == Kind.Port) _lastPush = v;
        }

        public void Dup()
        {
            switch (Kind)
            {
                case Kind.Stack: Push((_head ?? throw Empty()).Value); break;
                case Kind.Queue:
                    var head = _head ?? throw Empty();
                    _head = new Link(head, head.Value);
                    Size++;
                    break;
                default: Push(_lastPush); break;
            }
        }

        public void Swap()
        {
            var n1 = _head ?? throw Empty();
            var n2 = n1.Next ?? throw Empty();
            (n1.Value, n2.Value) = (n2.Value, n1.Value);
        }

        public void Binary(int op)
        {
            long r1, r2;
            if (Kind == Kind.Queue) { r1 = Pop(); r2 = Pop(); }
            else { r1 = Pop(); r2 = (_head ?? throw Empty()).Value; }
            long r = op switch
            {
                RpaheuiProgram.ADD => unchecked(r2 + r1),
                RpaheuiProgram.SUB => unchecked(r2 - r1),
                RpaheuiProgram.MUL => unchecked(r2 * r1),
                RpaheuiProgram.DIV => FloorDiv(r2, r1),
                RpaheuiProgram.MOD => FloorMod(r2, r1),
                _ => r2 >= r1 ? 1 : 0,
            };
            if (Kind == Kind.Queue) Push(r);
            else _head!.Value = r;
        }

        /// <summary>논리 순서 (스택/통로: 바닥 → 맨 위, 큐: 앞 → 뒤). 화면 표시용.</summary>
        public List<long> Items()
        {
            var r = new List<long>();
            for (var n = _head; n != null && n != _tail && r.Count < 100_000; n = n.Next) r.Add(n.Value);
            if (Kind != Kind.Queue) r.Reverse();
            return r;
        }
    }

    public static long FloorDiv(long a, long b, bool compileTime = false)
    {
        if (b == 0) throw new RpaheuiCrash(compileTime ? "rpaheui -O2가 상수 계산을 미리 하다가 0으로 나누었습니다 (채점기에서는 실행 전에 런타임 에러)" : "0으로 나누었습니다 (채점기에서는 런타임 에러)");
        if (a == long.MinValue && b == -1) throw new RpaheuiCrash("64비트 나눗셈 넘침 (채점기에서는 런타임 에러)");
        long q = a / b;
        if ((a % b != 0) && ((a < 0) != (b < 0))) q--;
        return q;
    }

    public static long FloorMod(long a, long b, bool compileTime = false)
    {
        if (b == 0) throw new RpaheuiCrash(compileTime ? "rpaheui -O2가 상수 계산을 미리 하다가 0으로 나누었습니다 (채점기에서는 실행 전에 런타임 에러)" : "0으로 나머지를 구했습니다 (채점기에서는 런타임 에러)");
        if (b == -1) return 0;
        long m = a % b;
        if (m != 0 && ((m < 0) != (b < 0))) m += b;
        return m;
    }

    public static Store[] NewStorage()
    {
        var s = new Store[RpaheuiProgram.STORAGE_COUNT];
        for (int i = 0; i < s.Length; i++)
            s[i] = new Store(i == RpaheuiProgram.VAL_QUEUE ? Kind.Queue : i == RpaheuiProgram.VAL_PORT ? Kind.Port : Kind.Stack);
        return s;
    }

    /// <summary>프로그램을 끝까지 실행하고 종료 코드(0~255)를 돌려준다. 죽으면 RpaheuiCrash.</summary>
    public static int Run(RpaheuiProgram p, Input input, Output output)
    {
        var ops = p.Ops;
        var vals = p.Vals;
        int size = p.Size;
        var storage = NewStorage();
        var selected = storage[0];
        int pc = 0;
        long stacksize = 0;
        while (pc < size)
        {
            int op = ops[pc];
            bool stackok = RpaheuiProgram.Req(op) <= stacksize;
            stacksize += -RpaheuiProgram.Del(op) + RpaheuiProgram.Add(op);
            switch (op)
            {
                case RpaheuiProgram.ADD or RpaheuiProgram.SUB or RpaheuiProgram.MUL or RpaheuiProgram.DIV or RpaheuiProgram.MOD or RpaheuiProgram.CMP:
                    selected.Binary(op);
                    break;
                case RpaheuiProgram.POP: selected.Pop(); break;
                case RpaheuiProgram.PUSH: selected.Push(vals[pc]); break;
                case RpaheuiProgram.DUP: selected.Dup(); break;
                case RpaheuiProgram.SWAP: selected.Swap(); break;
                case RpaheuiProgram.SEL:
                    selected = storage[(int)vals[pc]];
                    stacksize = selected.Size;
                    break;
                case RpaheuiProgram.MOV:
                    {
                        long r = selected.Pop();
                        storage[(int)vals[pc]].Push(r);
                        break;
                    }
                case RpaheuiProgram.BRPOP1 or RpaheuiProgram.BRPOP2 or RpaheuiProgram.JMP or RpaheuiProgram.BRZ:
                    {
                        bool jump = op switch
                        {
                            RpaheuiProgram.JMP => true,
                            RpaheuiProgram.BRZ => selected.Pop() == 0,
                            _ => !stackok,
                        };
                        if (jump) { pc = p.LabelOf(pc); continue; }
                        break;
                    }
                case RpaheuiProgram.POPNUM: output.WriteLong(selected.Pop()); break;
                case RpaheuiProgram.POPCHAR: WriteChar(output, selected.Pop()); break;
                case RpaheuiProgram.PUSHNUM: selected.Push(ReadNumber(input)); break;
                case RpaheuiProgram.PUSHCHAR: selected.Push(input.ReadChar()); break;
                case RpaheuiProgram.NONE: break;
                case RpaheuiProgram.HALT: pc = size; continue;
                default: throw new RpaheuiCrash($"Missing operator: {op}");
            }
            pc++;
        }
        return selected.Size > 0 ? (int)(selected.Pop() & 0xFF) : 0;
    }

    public static long ReadNumber(Input input)
    {
        try
        {
            if (input.ReadNumber(out long v)) return v;
        }
        catch (RpaheuiInputException e) { throw new RpaheuiCrash(e.Message); }
        throw new RpaheuiCrash("숫자 입력이 64비트 정수 범위를 넘었습니다 (채점기에서는 런타임 에러)");
    }

    public static void WriteChar(Output output, long v)
    {
        if (!(v >= 0 && v < 0x110000))
        {
            Console.Error.WriteLine($"[Warning] Undefined behavior: unicode {v:x} out of range");
            v = 0xFFFD;
        }
        output.WriteCodepointRaw((int)v);
    }
}
