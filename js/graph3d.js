/* 韩语知识图谱 · 星座式图谱（3D）
   ────────────────────────────────────────────────
   连线是主角，星是线上的结。222 个知识点在初始化时跑一次确定性的
   力导向（只算 xz，y 由等级决定），算完锁死坐标 —— 两次刷新画面完全一致。
   静止态：六级矿物色的小星 @0.72 + 1px 细线；交互时按「角色」点亮：
   悬停白、选中带暖金环、先修四档紫、后续暖金；被点亮的边叠加不受光的光束，
   并用「流向珠」表示先修方向。选中即沿先修追到起点（trace）。
   ──────────────────────────────────────────────── */
(function () {
  "use strict";

  var K = window.HANGEUL_KG;
  var $ = function (id) { return document.getElementById(id); };
  var el3d = $("graph3d");

  if (!K) {
    document.body.innerHTML = '<p style="padding:40px;color:#fff">数据层加载失败，请用本地服务打开：python3 -m http.server</p>';
    return;
  }

  document.querySelectorAll("[data-stat]").forEach(function (el) {
    el.textContent = K.STATS[el.dataset.stat];
  });

  function hasWebGL() {
    try {
      var c = document.createElement("canvas");
      return !!(window.WebGLRenderingContext && (c.getContext("webgl") || c.getContext("experimental-webgl")));
    } catch (e) { return false; }
  }
  if (!hasWebGL() || typeof ForceGraph3D === "undefined" || typeof THREE === "undefined") {
    $("loading").style.display = "none";
    $("fallback").querySelector("a").href = "graph-2d.html" + location.hash;
    $("fallback").classList.add("on");
    return;
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  /* 系统「减弱动态效果」：所有过渡 0ms、不飞行、不自转、不呼吸 */
  var REDUCE = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  /* 触屏 / 粗指针：没有悬停，点一下就是选中 */
  var COARSE = !!(window.matchMedia && (matchMedia("(pointer: coarse)").matches || matchMedia("(hover: none)").matches));
  function sr(t) { var e = $("srstatus"); if (e) e.textContent = t; }
  var mmq = matchMedia("(hover: hover) and (pointer: fine)");
  function finePointer() { return mmq.matches && el3d.clientWidth > 900; }

  function hash01(s) {
    var h = 2166136261, i;
    for (i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 10007) / 10007;
  }
  /* 深空星尘：240×240 确定性 tile，只用 hash01（禁 Math.random），12 点 / 块。
     10 点冷紫 #CBBBF5 @.10–.20 + 2 点白 #EDE8F7 @.10–.16，半径 .5–1.1px，无星芒。
     合成后比最暗静止星还暗 3 倍以上，只做「底」，不做第二颗星。 */
  (function stardustTile() {
    var c = document.createElement("canvas"), x;
    c.width = c.height = 240;
    x = c.getContext("2d");
    for (var i = 0; i < 12; i++) {
      var px = hash01("stardust|x" + i) * 240, py = hash01("stardust|y" + i) * 240;
      var r = 0.5 + hash01("stardust|r" + i) * 0.6;
      var white = i >= 10;
      var a = white ? 0.10 + hash01("stardust|a" + i) * 0.06 : 0.10 + hash01("stardust|a" + i) * 0.10;
      x.fillStyle = white ? "#EDE8F7" : "#CBBBF5";
      x.globalAlpha = a;
      x.beginPath(); x.arc(px, py, r, 0, Math.PI * 2); x.fill();
    }
    document.documentElement.style.setProperty("--stardust", 'url("' + c.toDataURL() + '")');
  })();
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }

  /* ================= 1. 数据 ================= */
  var DOM = {};
  K.DOMAINS.forEach(function (d) { DOM[d.id] = d; });

  var NODES = K.NODES.map(function (n) {
    return { id: n.id, ko: n.ko, cn: n.cn, k: n.k, l: n.l, rel: n.rel, _n: n };
  });
  var BY = {};
  NODES.forEach(function (g) { BY[g.id] = g; });

  var LINKS = K.EDGES.map(function (e) { return { source: e.s, target: e.t, w: e.w }; });

  var nbr = {}, preOf = {}, unlockOf = {};
  K.EDGES.forEach(function (e) {
    (nbr[e.s] || (nbr[e.s] = [])).push(e.t);
    (nbr[e.t] || (nbr[e.t] = [])).push(e.s);
    (preOf[e.t] || (preOf[e.t] = [])).push(e.s);       /* e.s 是 e.t 的先修 */
    (unlockOf[e.s] || (unlockOf[e.s] = [])).push(e.t);
  });
  function isNear(a, b) {
    var list = nbr[a];
    return !!list && list.indexOf(b) > -1;
  }

  /* ================= 2. 布局：确定性预计算（视觉规范 §1） =================
     卫星锚点回归 + MINSEP 守卫，见 vivid-and-layout.md §B.2 */
  var GAP_Y = 92;
  var GEO = K.LEVELS.map(function (lv, l) {
    var arr = NODES.filter(function (g) { return g.l === l; });
    return { l: l, lv: lv, arr: arr, count: arr.length, y: (l - (K.LEVELS.length - 1) / 2) * GAP_Y };
  });
  GEO.forEach(function (b) {
    b.arr.slice().sort(function (p, q) {
      return (q.rel - p.rel) || (p.id < q.id ? -1 : 1);
    }).forEach(function (g, i) { g.__rank = i + 1; });
  });
  /* 档位只保留给常驻名字选点与对外契约，不再作用于半径与亮度 */
  function gradeOf(g) {
    if (g.__rank === 1) return "D";
    if (g.rel >= 4 || g.__rank <= 3) return "C";
    if (g.rel === 3 || g.__rank <= 6) return "B";
    return "A";
  }
  NODES.forEach(function (g) { g.__grade = gradeOf(g); });

  // [[LAYOUT]]
  function computeLayout(NODES, EDGES, hash01) {
    var GAP_Y = 92, KREP = 300, CUT = 70, DMIN = 8, KLINK = 0.4, KGRAV = 0.035;
    var deg = {}, byId = {}, i, j;
    EDGES.forEach(function (e) { deg[e.s] = (deg[e.s] || 0) + 1; deg[e.t] = (deg[e.t] || 0) + 1; });
    NODES.forEach(function (g) {
      byId[g.id] = g;
      g.__r = 2.8 + 0.38 * Math.min(deg[g.id] || 1, 12);
      g.x = (hash01(g.id + "x") * 2 - 1) * 70;
      g.z = (hash01(g.id + "z") * 2 - 1) * 70;
      var jy = g.l >= 4 ? 24 : 20;   /* 打散六张薄片；跨层最小距仍有 44 > 0，次序不倒 */
      g.y = (g.l - 2.5) * GAP_Y + (hash01(g.id + "|y") * 2 - 1) * jy;
    });
    var E = EDGES.map(function (e) {
      var s = byId[e.s], t = byId[e.t], span = Math.abs(s.l - t.l);
      return { s: s, t: t, L: span === 0 ? 40 : (span === 1 ? 27 : 24) };
    });
    var layers = [];
    NODES.forEach(function (g) { (layers[g.l] || (layers[g.l] = [])).push(g); });
    layers = layers.filter(Boolean);
    var n = NODES.length, fx = new Float64Array(n), fz = new Float64Array(n);
    NODES.forEach(function (g, k) { g.__i = k; });

    function repulsion() {
      fx.fill(0); fz.fill(0);
      layers.forEach(function (arr) {
        for (i = 0; i < arr.length; i++) {
          for (j = i + 1; j < arr.length; j++) {
            var a = arr[i], b = arr[j];
            var dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz;
            if (d2 >= CUT * CUT) continue;
            var d = Math.sqrt(d2);
            if (d < 1e-4) { dx = hash01(a.id + b.id) - 0.5; dz = hash01(b.id + a.id) - 0.5; d = Math.hypot(dx, dz); }
            var F = KREP / Math.max(d2, DMIN * DMIN);
            var ux = dx / d, uz = dz / d;
            fx[a.__i] -= F * ux; fz[a.__i] -= F * uz;
            fx[b.__i] += F * ux; fz[b.__i] += F * uz;
          }
        }
      });
    }
    function relax() {
      layers.forEach(function (arr) {
        for (i = 0; i < arr.length; i++) {
          for (j = i + 1; j < arr.length; j++) {
            var a = arr[i], b = arr[j];
            var dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz), min = a.__r + b.__r + 6;
            if (d >= min) continue;
            if (d < 1e-4) { dx = hash01(a.id + b.id) - 0.5; dz = hash01(b.id + a.id) - 0.5; d = Math.hypot(dx, dz); }
            var push = (min - d) / d * 0.5;
            a.x -= dx * push; a.z -= dz * push; b.x += dx * push; b.z += dz * push;
          }
        }
      });
    }
    var alphaEnd = Math.pow(0.985, 200), it;
    for (it = 0; it < 300; it++) {
      var alpha = it < 200 ? Math.pow(0.985, it) : alphaEnd;
      repulsion();
      E.forEach(function (e) {
        var dx = e.t.x - e.s.x, dz = e.t.z - e.s.z, d = Math.max(Math.hypot(dx, dz), 1e-6);
        var F = KLINK * (d - e.L) * alpha, ux = dx / d, uz = dz / d;
        fx[e.s.__i] += F * 0.5 * ux; fz[e.s.__i] += F * 0.5 * uz;
        fx[e.t.__i] -= F * 0.5 * ux; fz[e.t.__i] -= F * 0.5 * uz;
      });
      layers.forEach(function (arr) {
        var cx = 0, cz = 0;
        arr.forEach(function (g) { cx += g.x; cz += g.z; });
        cx /= arr.length; cz /= arr.length;
        /* 层质心逐层交替偏移 ±26 / ±22：把竖直码放的柱切成斜向生长的星群；
           上层点少，向心再放松一档，让 14/15 点顺边散成小团而不是齐整顶盖。 */
        var lv = arr[0].l, tx = cx + (lv % 2 ? 26 : -26), tz = cz + (lv % 2 ? -22 : 22);
        var kg = lv >= 4 ? 0.02 : KGRAV;
        arr.forEach(function (g) { fx[g.__i] += (tx - g.x) * kg * alpha; fz[g.__i] += (tz - g.z) * kg * alpha; });
      });
      NODES.forEach(function (g) {
        var k = g.__i, len = Math.hypot(fx[k], fz[k]);
        if (len > 8) { fx[k] *= 8 / len; fz[k] *= 8 / len; }
        g.x += fx[k]; g.z += fz[k];
      });
      if (it % 10 === 9) relax();
    }
    for (it = 0; it < 120; it++) relax();

    /* 小连通分量（< 10 点）→ 主图左上方独立的「卫星星座」
       卫星锚点回归 + MINSEP 守卫，见 vivid-and-layout.md §B.2：保留刚性平移，只把锚点拉近主图左缘 */
    var comp = {}, comps = [];
    NODES.forEach(function (g) {
      if (comp[g.id]) return;
      var queue = [g], list = [];
      comp[g.id] = 1;
      while (queue.length) {
        var u = queue.pop(); list.push(u);
        EDGES.forEach(function (e) {
          var v = e.s === u.id ? e.t : (e.t === u.id ? e.s : null);
          if (v && !comp[v]) { comp[v] = 1; queue.push(byId[v]); }
        });
      }
      comps.push(list);
    });
    comps.sort(function (p, q) { return q.length - p.length; });
    comps[0].forEach(function (g) { g.__main = 1; });
    var main = comps[0], rad = main.map(function (g) { return Math.hypot(g.x, g.z); }).sort(function (a, b) { return a - b; });
    var r95 = rad[Math.min(rad.length - 1, Math.floor(rad.length * 0.95))];
    comps.slice(1).forEach(function (list) {
      if (list.length >= 10) return;
      var cx = 0, cz = 0;
      list.forEach(function (g) { cx += g.x; cz += g.z; });
      cx /= list.length; cz /= list.length;
      var SAT_A = 0.40, SAT_B = 26, SAT_Z = 30;   // 预缩放坐标
      var tx = -(SAT_A * r95 + SAT_B), tz = SAT_Z;
      list.forEach(function (g) { g.x += tx - cx; g.z += tz - cz; });
    });
    /* 横向整体放大：力导向把跨层弹簧的理想长度定得很短（14–22），结果是一根只有高度 1/3 宽的细柱，
       跨层线几乎全部竖直、彼此叠在一起，读成「冰柱」而不是「星座」。等比放大 xz（不动 y、不改疏密）
       让长连线斜着穿过星团，同时把画布左右两侧的空白用起来。 */
    var XZ = 1.5;
    NODES.forEach(function (g) {
      g.x *= XZ; g.z *= XZ;
      /* 整体切变：星群斜着升起，跨层长线不再竖直叠成冰柱 */
      g.x += 0.16 * g.y; g.z += 0.08 * g.y;
    });
    /* 最终坐标同层最小间距守卫：卫星内移后只推开擦边近邻，不聚拢、不动 y。
       逐层点对按 layers 固定数组顺序遍历，破重合只用 hash01（禁 Math.random），
       故两次加载坐标逐位相同；见 vivid-and-layout.md §B.2 M-2。 */
    var MINSEP = 30, MINSEP_ITER = 60;
    for (it = 0; it < MINSEP_ITER; it++) {
      var moved = false;
      layers.forEach(function (arr) {
        for (i = 0; i < arr.length; i++) {
          for (j = i + 1; j < arr.length; j++) {
            var a = arr[i], b = arr[j];
            var dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
            if (d >= MINSEP) continue;
            if (d < 1e-4) {
              dx = hash01(a.id + b.id + "|s") - 0.5;
              dz = hash01(b.id + a.id + "|s") - 0.5;
              d = Math.hypot(dx, dz);
            }
            var push = (MINSEP - d) / d * 0.5;
            a.x -= dx * push; a.z -= dz * push;
            b.x += dx * push; b.z += dz * push;
            moved = true;
          }
        }
      });
      if (!moved) break;
    }
    NODES.forEach(function (g) { g.fx = g.x; g.fy = g.y; g.fz = g.z; delete g.__i; });
    return { r95: r95, xz: XZ, comps: comps.map(function (c) { return c.length; }) };
  }
  // [[/LAYOUT]]
  var LAYOUT_INFO = computeLayout(NODES, K.EDGES, hash01);

  /* ================= 2b. 入场包络「星群逐层苏醒」（intro-reveal.md §1–§6） =================
     只用锁定坐标与 __rank 做确定性错峰；REDUCE 下整个包络不存在（初态即 REST）。
     终值与无入场时逐值一致：op .94 / scale 1 / 硬线 .24 / 软线 .12 / TIERC 不变。 */
  var INTRO = {
    active: !REDUCE, startedAt: 0, userInteracted: false,
    hardTimer: null, demoGateTimer: null,
    LAYER: 160, RANK_STEP: 4, RANK_CAP: 64, RADIAL: 60, LINK_GAP: 60,
    DUR: 180, TOTAL: 1164, HARD_STOP: 1244, DEMO_GAP: 120
  };
  var Rmax = 0;
  NODES.forEach(function (g) { Rmax = Math.max(Rmax, Math.hypot(g.x, g.z)); });
  if (!(Rmax > 0)) Rmax = 1;
  function nodeDelay(g) {
    return INTRO.LAYER * g.l
      + Math.min(INTRO.RANK_CAP, (g.__rank - 1) * INTRO.RANK_STEP)
      + Math.round(INTRO.RADIAL * clamp(Math.hypot(g.x, g.z) / Rmax, 0, 1));
  }
  function linkDelay(l) {
    var p = ends(l), s = p[0], t = p[1];
    var a = s ? nodeDelay(s) : 0, b = t ? nodeDelay(t) : 0;
    return Math.max(a, b) + INTRO.LINK_GAP;
  }
  /* 标签 / hub 柔光每帧的包络因子：到点严格 1，不参与 colorOf() 的设计值 */
  function introFactor(g) {
    if (!INTRO.active || !INTRO.startedAt) return 1;
    var t = (performance.now() - INTRO.startedAt - nodeDelay(g)) / INTRO.DUR;
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return 1 - Math.pow(1 - t, 3);
  }

  /* 常驻名字 12 个：每层 3/3/2/2/1/1，rank 优先 + 60° 极角分散 + 领域分散 */
  var LABELED = {};
  GEO.forEach(function (b) {
    var quota = b.count >= 50 ? 3 : (b.l >= 4 ? 1 : 2);
    var cand = b.arr.slice().sort(function (p, q) { return p.__rank - q.__rank; });
    var used = [], doms = {};
    function tryTake(g, strictDomain) {
      if (used.length >= quota) return;
      if (strictDomain && doms[g.k]) return;
      var a = Math.atan2(g.z, g.x);
      if (used.length) {
        for (var i = 0; i < used.length; i++) {
          var d = Math.abs(a - used[i]); d = Math.min(d, Math.PI * 2 - d);
          if (d < Math.PI / 3) return;
        }
      }
      used.push(a); doms[g.k] = 1; LABELED[g.id] = 1;
    }
    cand.forEach(function (g) { tryTake(g, true); });
    cand.forEach(function (g) { if (!LABELED[g.id]) tryTake(g, false); });
  });

  /* ================= 3. 颜色（视觉规范 §5） ================= */
  var TIER_COLOR = ["#77B9F6", "#75E1DB", "#A0A5FF", "#D6A7F0", "#F4B4C8", "#FFC58E"];
  var C = {
    anc: "#CBBBF5", desc: "#F6D6A1", lit: "#F2EBFF", rel: "#C4AEFB", rest: "#B9AEFF",
    lime: "#F6D6A1", lime2: "#FFF0D2", hot: "#FFFFFF"
  };
  var LIME = C.lime;
  var TIERC = TIER_COLOR.map(function (h) { return new THREE.Color(h); });
  var DOMC = {};
  K.DOMAINS.forEach(function (d) { DOMC[d.id] = new THREE.Color(d.c); });
  /* 选中点体色 = 等级色的「提亮淡化」：饱和度 ×0.6、明度 +0.14（上限 0.88） */
  var ANCHORC = TIER_COLOR.map(function (h) {
    var c = new THREE.Color(h), o = {};
    c.getHSL(o);
    return new THREE.Color().setHSL(o.h, o.s * 0.6, Math.min(o.l + 0.14, 0.88));
  });
  var HOTC = new THREE.Color(C.hot);
  var ANCC = new THREE.Color(C.anc), DESCC = new THREE.Color(C.desc);
  var LITC = new THREE.Color(C.lit), RELC = new THREE.Color(C.rel), RESTC = new THREE.Color(C.rest);

  var OP = { DIM: 0.34, REST: 0.94, LEARNED: 0.95, UNLEARNED: 0.42, FOCUS_LIT: 0.95, DESC: 0.9, TRACE_DIM: 0.7 };
  var ANC_OP = [1.0, 0.9, 0.8, 0.7];
  var TRACE_ALPHA = [1.0, 0.9, 0.75, 0.6], TRACE_W = [2.0, 1.7, 1.4, 1.1];

  /* ================= 4. 纹理 / 文字 ================= */
  /* 选中环：Sprite 恒面向相机；按节点度数缓存（线宽换算成约 2px 屏幕宽） */
  var ringTexCache = {};
  function ringTexFor(r) {
    var key = Math.round(r * 10);
    if (ringTexCache[key]) return ringTexCache[key];
    var c = document.createElement("canvas");
    c.width = c.height = 96;
    var x = c.getContext("2d");
    var lw = clamp(2 * 96 / (3.6 * r * 1.17), 3, 12);
    x.strokeStyle = "#fff";
    x.lineWidth = lw;
    x.beginPath(); x.arc(48, 48, 40, 0, Math.PI * 2); x.stroke();
    var t = new THREE.CanvasTexture(c);
    t.minFilter = THREE.LinearFilter;
    ringTexCache[key] = t;
    return t;
  }

  function roundRectPath(x, px, py, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    if (typeof x.roundRect === "function") { x.beginPath(); x.roundRect(px, py, w, h, r); return; }
    x.beginPath();
    x.moveTo(px + r, py);
    x.arcTo(px + w, py, px + w, py + h, r);
    x.arcTo(px + w, py + h, px, py + h, r);
    x.arcTo(px, py + h, px, py, r);
    x.arcTo(px, py, px + w, py, r);
    x.closePath();
  }

  function textSprite(text, wh, color, weight, withPlate) {
    var fs = 104;
    var probe = document.createElement("canvas").getContext("2d");
    var font = (weight || 500) + " " + fs + 'px "Noto Serif KR","Apple SD Gothic Neo",serif';
    probe.font = font;
    var pad = withPlate ? 34 : 16;
    var w = Math.ceil(probe.measureText(text).width) + pad * 2;
    var h = Math.round(fs * 1.34);

    var c = document.createElement("canvas");
    c.width = w; c.height = h;
    var x = c.getContext("2d");
    if (withPlate) {
      roundRectPath(x, 1.5, 1.5, w - 3, h - 3, 16);
      x.fillStyle = "rgba(7,4,14,.76)";
      x.fill();
      x.strokeStyle = "rgba(203,191,232,.13)";
      x.lineWidth = 3;
      x.stroke();
    }
    x.font = font;
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.lineJoin = "round";
    x.strokeStyle = "rgba(5,3,9,.92)";
    x.lineWidth = withPlate ? 7 : 6;
    x.strokeText(text, w / 2, h / 2);
    x.fillStyle = color || "#EDE8F7";
    x.fillText(text, w / 2, h / 2);

    var tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    var spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, opacity: 0.92, depthWrite: false, depthTest: false
    }));
    spr.scale.set(wh * (w / h), wh, 1);
    spr.raycast = function () { };
    return spr;
  }

  /* ================= 5. 场景 ================= */
  var Graph = ForceGraph3D({ controlType: "orbit" })(el3d)
    .backgroundColor("rgba(0,0,0,0)")
    .showNavInfo(false)
    .nodeRelSize(1)
    .nodeOpacity(1)
    .nodeResolution(10)
    .linkOpacity(1)
    .linkResolution(6)
    .enableNodeDrag(false)
    .cooldownTicks(0)
    .nodeLabel(function () { return ""; })            /* 库自带 tooltip 关闭，用 #hcard */
    .nodeVisibility(function (g) { return !!active[g.k]; })
    .onNodeClick(function (g) { endDemo(); select(g.id, true, true); })
    .onNodeHover(function (g) {
      if (g && g.id !== hotId) finishIntro();
      el3d.style.cursor = g ? "pointer" : "grab";
      if (dragging) return;                           /* 拖拽旋转期间不触发悬停 */
      setHot(g ? g.id : null);
      if (g) pauseSpin(); else resumeSpin();
    })
    .onBackgroundClick(function (ev) { pickAt(ev); });

  /* ---- 节点：一颗小球 + 常驻名字，没有光晕 / 高光核 / 暗边 ---- */
  Graph.nodeThreeObject(function (g) {
    var r = g.__r, grp = new THREE.Group();
    var mesh = new THREE.Mesh(
      new THREE.SphereGeometry(r, 10, 8),
      new THREE.MeshBasicMaterial({
        color: TIERC[g.l].clone(), transparent: true,
        opacity: INTRO.active ? 0.06 : OP.REST, depthWrite: false
      })
    );
    /* 暗种子：同色、只缩小变暗；不新建几何体，颜色从第一帧就是等级色 */
    if (INTRO.active) mesh.scale.setScalar(0.62);
    mesh.renderOrder = 0;
    grp.add(mesh);

    if (LABELED[g.id]) {
      var lab = textSprite(g.ko, 13, "#EDE8F7", 500, false);
      lab.position.set(0, r + 9, 0);
      lab.renderOrder = 26;
      grp.add(lab);
      g.__lab = lab;
    }
    g.__mesh = mesh;
    g.__grp = grp;
    return grp;
  });

  /* ---- 连线：库的 1px 细线常驻（linkWidth 恒为 0），每条边一个独立材质 ---- */
  LINKS.forEach(function (l) {
    var restA = l.w === "soft" ? 0.12 : 0.24;
    l.__mat = new THREE.LineBasicMaterial({
      color: RESTC.clone(), transparent: true,
      opacity: INTRO.active ? 0 : restA, depthWrite: false
    });
  });
  Graph.linkWidth(0).linkCurvature(0).linkMaterial(function (l) { return l.__mat; });
  function ends(l) {
    var s = typeof l.source === "object" ? l.source : BY[l.source];
    var t = typeof l.target === "object" ? l.target : BY[l.target];
    return [s, t];
  }
  function linkVisible(l) {
    var p = ends(l);
    return !!(p[0] && p[1] && active[p[0].k] && active[p[1].k]);
  }
  Graph.linkVisibility(linkVisible);

  /* ---- 光束层 + 流向珠：不受光、普通混合；画在星之上，链路不会被星截断 ---- */
  var beamGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, false);
  var beadGeo = new THREE.SphereGeometry(1, 6, 5);
  var fxl = new THREE.Group();
  Graph.scene().add(fxl);
  var _Y = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3();
  LINKS.forEach(function (l) {
    var p = ends(l), s = p[0], t = p[1];
    var beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({
      color: RESTC.clone(), transparent: true, opacity: 0, depthWrite: false, depthTest: false
    }));
    /* 柔光套：与核心共用几何，半径 2.2×核心，α .12，renderOrder 19（核心 20 压在其上） */
    var sleeve = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({
      color: RESTC.clone(), transparent: true, opacity: 0, depthWrite: false, depthTest: false
    }));
    var bead = new THREE.Mesh(beadGeo, new THREE.MeshBasicMaterial({
      color: RESTC.clone(), transparent: true, opacity: 0, depthWrite: false, depthTest: false
    }));
    _d.set(t.x - s.x, t.y - s.y, t.z - s.z);
    var len = _d.length() || 1;
    beam.position.set((s.x + t.x) / 2, (s.y + t.y) / 2, (s.z + t.z) / 2);
    beam.quaternion.setFromUnitVectors(_Y, _d.clone().normalize());
    beam.scale.set(0.5, len, 0.5);
    sleeve.position.copy(beam.position);
    sleeve.quaternion.copy(beam.quaternion);
    sleeve.scale.set(1.1, len, 1.1);
    /* 珠在距起点（先修）70% 处：靠向哪一端，哪一端就是被解锁的点 */
    bead.position.set(lerp(s.x, t.x, 0.7), lerp(s.y, t.y, 0.7), lerp(s.z, t.z, 0.7));
    bead.scale.setScalar(1.6);
    beam.renderOrder = 20; sleeve.renderOrder = 19; bead.renderOrder = 18;
    beam.visible = false; sleeve.visible = false; bead.visible = false;
    beam.raycast = function () { }; sleeve.raycast = function () { }; bead.raycast = function () { };
    fxl.add(beam); fxl.add(sleeve); fxl.add(bead);
    l.__beam = beam; l.__sleeve = sleeve; l.__bead = bead;
    l.__len = len;
  });

  /* ---- 选中环：同一时刻只有这一个 ---- */
  var ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexFor(4), color: LIME, transparent: true, opacity: 0.9, depthWrite: false, depthTest: false }));
  ring.renderOrder = 30;
  ring.visible = false;
  ring.raycast = function () { };
  Graph.scene().add(ring);

  /* ---- 辉光层：共享一张 96px 径向纹理，边缘 α 必须为 0；NormalBlending 不堆白 ---- */
  var GLOW_TEX = (function () {
    var c = document.createElement("canvas"), x;
    c.width = c.height = 96;
    x = c.getContext("2d");
    var g = x.createRadialGradient(48, 48, 0, 48, 48, 48);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.38, "rgba(255,255,255,.45)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = g; x.fillRect(0, 0, 96, 96);
    var t = new THREE.CanvasTexture(c);
    t.minFilter = THREE.LinearFilter;
    return t;
  })();
  function haloSprite(color, op) {
    var s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: GLOW_TEX, color: color, transparent: true, opacity: op,
      blending: THREE.NormalBlending, depthWrite: false, depthTest: false
    }));
    s.renderOrder = -1;              /* 先画光晕，星体 0 压在其上，星芯保持锐利 */
    s.raycast = function () { };
    Graph.scene().add(s);
    return s;
  }
  var DEG = {};
  K.EDGES.forEach(function (e) { DEG[e.s] = (DEG[e.s] || 0) + 1; DEG[e.t] = (DEG[e.t] || 0) + 1; });
  /* 每层用一颗主星强化空间深度，聚焦时让位给链路辉光。 */
  var HUBS = GEO.map(function (layer) {
    return layer.arr.slice().sort(function (a, b) { return DEG[b.id] - DEG[a.id]; })[0];
  }).filter(Boolean).map(function (g) {
    var s = haloSprite(ANCHORC[g.l].clone(), 0.28), d = 5 * g.__r;
    s.position.set(g.x, g.y, g.z);
    s.scale.set(2 * d, 2 * d, 1);
    return { g: g, s: s };
  });
  /* C 层：最多 11 张，只服务 ANCHOR / HOT / DESC；复用池，不随点选新建对象 */
  var LIT_POOL = [];
  for (var hi = 0; hi < 11; hi++) LIT_POOL.push(haloSprite(new THREE.Color(C.anc), 0));
  LIT_POOL.forEach(function (s) { s.visible = false; });
  var haloStat = { count: 0, hubs: 0, lit: 0, ids: [], hubIds: [] };

  function haloQuiet() {
    return !!(hotId || pinnedLv !== null || TRACE || searchActive() || chipHover || learned);
  }
  function applyHubHalos(t) {
    var quiet = haloQuiet(), chosen = [];
    /* 常驻柔光互斥：60 世界单位内只留度数高的一颗。HUBS 已按度降序，
       前一颗优先；阈值必须大于实测 44.7，否则底部仍会叠成白斑。 */
    if (!quiet) HUBS.forEach(function (h) {
      if (!active[h.g.k]) return;
      for (var i = 0; i < chosen.length; i++) {
        var a = h.g, b = chosen[i].g;
        if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 60) return;
      }
      chosen.push(h);
    });
    HUBS.forEach(function (h) {
      h.s.visible = chosen.indexOf(h) > -1;
      if (!h.s.visible) return;
      var base = REDUCE ? 0.28 : 0.28 + 0.035 * Math.sin(t / 6400 * Math.PI * 2 + hash01(h.g.id + "|glow") * 6.283);
      h.s.material.opacity = base * introFactor(h.g);   /* 星先亮，光晕随后；到点因子严格 1 */
    });
    haloStat.hubs = chosen.length;
    haloStat.hubIds = chosen.map(function (h) { return h.g.id; });
  }
  function applyLitHalos() {
    var cand = [], id, cls;
    for (id in CLS_NODE) {
      cls = CLS_NODE[id];
      if (cls === "ANCHOR") cand.push({ id: id, col: C.anc, op: 0.18, pri: 0 });
      else if (cls === "HOT") cand.push({ id: id, col: C.lit, op: 0.20, pri: 1 });
      else if (cls === "DESC") cand.push({ id: id, col: C.desc, op: 0.18, pri: 2 });
    }
    cand.sort(function (a, b) { return a.pri - b.pri || (DEG[b.id] || 0) - (DEG[a.id] || 0); });
    var chosen = [];
    cand.forEach(function (c) {
      if (!active[BY[c.id].k]) return;
      for (var i = 0; i < chosen.length; i++) {
        var a = BY[c.id], b = BY[chosen[i].id];
        if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 30) {
          /* 太近只留度数高的一颗，防止两团柔光叠成白斑 */
          if ((DEG[c.id] || 0) > (DEG[chosen[i].id] || 0)) chosen[i] = c;
          return;
        }
      }
      if (chosen.length < 11) chosen.push(c);
    });
    LIT_POOL.forEach(function (s, i) {
      var c = chosen[i];
      if (!c) { s.visible = false; return; }
      var g = BY[c.id], d = 2.4 * g.__r;
      s.visible = true;
      s.position.set(g.x, g.y, g.z);
      s.scale.set(2 * d, 2 * d, 1);
      s.material.color.set(c.col);
      s.material.opacity = c.op;
    });
    haloStat.lit = chosen.length;
    haloStat.ids = chosen.map(function (c) { return c.id; });
    haloStat.count = haloStat.hubs + haloStat.lit;
  }

  /* 选中涟漪：单枚复用，620ms，1.2r→4.5r、α .55→0；新选中替换旧的，hover 不触发 */
  var rippleSpr = null, rippleRaf = 0;
  function fireRipple(g) {
    if (REDUCE || !g) return;
    if (!rippleSpr) {
      rippleSpr = haloSprite(new THREE.Color(C.lime), 0);
      rippleSpr.renderOrder = 22;
    }
    if (rippleRaf) cancelAnimationFrame(rippleRaf);
    rippleSpr.position.set(g.x, g.y, g.z);
    rippleSpr.visible = true;
    var t0 = performance.now();
    (function step(now) {
      var p = Math.min(1, (now - t0) / 620), r = lerp(1.2, 4.5, 1 - Math.pow(1 - p, 3)) * g.__r;
      rippleSpr.scale.set(2 * r, 2 * r, 1);
      rippleSpr.material.opacity = 0.55 * (1 - p);
      if (p < 1) rippleRaf = requestAnimationFrame(step);
      else { rippleRaf = 0; rippleSpr.visible = false; }
    })(t0);
  }

  /* ================= 6. 状态 ================= */
  var active = {};
  K.DOMAINS.forEach(function (d) { active[d.id] = true; });

  var learned = null;        /* null = 无筛选 */
  var hotId = null;
  var pinnedLv = null;       /* 点击锁定的层 */
  var selectedId = null;     /* 选中（面板打开） */
  var traceId = null;        /* 当前点亮的链路：选中 或 演示 */
  var expanded = false;      /* 后继是否已再展开一层 */
  var chipHover = null;      /* 左栏 chip 悬停预览 */
  var searchOn = false, hits = [], cur = -1;
  var history = [];          /* 「返回上一个」历史栈 */
  var demo = false, demoAuto = false, demoTimer = null;
  var dragging = false, panelOpenedAt = 0, searchFlew = false;
  var CLS_NODE = {}, CLS_LINK = {}, TRACE = null;

  /* ---- 先修追溯：祖先闭包（BFS + visited）、直接后继一步、可再展开一层 ---- */
  var MAX_TRACE = 40;
  function computeTrace(id) {
    var g = BY[id];
    if (!g) return null;
    var anc = {}, q = [], k;
    (preOf[id] || []).forEach(function (p) { if (anc[p] === undefined) { anc[p] = 1; q.push(p); } });
    while (q.length) {
      var u = q.shift();
      (preOf[u] || []).forEach(function (p) {
        if (anc[p] === undefined) { anc[p] = anc[u] + 1; q.push(p); }
      });
    }
    var ids = Object.keys(anc);
    if (ids.length > MAX_TRACE) {                      /* 保险：按深度从浅到深截断 */
      ids.sort(function (a, b) { return anc[a] - anc[b]; });
      var keep = {};
      ids.slice(0, MAX_TRACE).forEach(function (a) { keep[a] = anc[a]; });
      anc = keep;
    }
    var d1 = {}, d2 = {};
    (unlockOf[id] || []).forEach(function (u) { d1[u] = 1; });
    if (expanded) d1 && Object.keys(d1).forEach(function (u) {
      (unlockOf[u] || []).forEach(function (v) { if (v !== id && !d1[v]) d2[v] = 2; });
    });
    var maxDepth = 0;
    for (k in anc) maxDepth = Math.max(maxDepth, anc[k]);
    return { id: id, anc: anc, d1: d1, d2: d2, maxDepth: maxDepth, truncated: ids.length - Object.keys(anc).length };
  }

  /* 聚光优先级：chip 悬停 > 搜索 > 选中链路 > 悬停 > 等级聚焦 > 静止 */
  function searchActive() { return searchOn && hits.length > 0; }

  function nodeGoal(g) {
    var col = TIERC[g.l], op = OP.REST, scale = 1, cls = "REST", labLit = 0, labDim = 0;
    var T = TRACE, dimMul = 1, dimOp;
    dimOp = (learned && learned[g.id]) ? 0.45 : OP.DIM;

    /* 底色层：进度 */
    if (learned) { op = learned[g.id] ? OP.LEARNED : OP.UNLEARNED; }

    if (chipHover) {
      if (g.k === chipHover) { col = DOMC[chipHover]; op = 1; cls = "LIT"; }
      else { op = dimOp; cls = "DIM"; labDim = 1; }
    } else if (searchActive()) {
      var hi = hits.indexOf(g._n);
      if (hi > -1) { col = TIERC[g.l]; op = 1; cls = "LIT"; labLit = 1; }
      else { op = dimOp; cls = "DIM"; labDim = 1; }
      if (hi > -1 && hi === cur) { col = HOTC; cls = "HOT"; scale = 1.2; }
    } else if (T) {
      var mul = (hotId && hotId !== T.id) ? OP.TRACE_DIM : 1;   /* 选中 + 悬停另一个点：链路 ×0.7 */
      if (g.id === T.id) { col = ANCHORC[g.l]; op = 1 * mul; scale = 1.25; cls = "ANCHOR"; labLit = 1; }
      else if (T.anc[g.id] !== undefined) { col = ANCC; op = ANC_OP[Math.min(T.anc[g.id], 4) - 1] * mul; cls = "ANC"; labLit = 1; }
      else if (T.d1[g.id] || T.d2[g.id]) { col = DESCC; op = OP.DESC * mul; cls = "DESC"; labLit = 1; }
      else { op = (pinnedLv === g.l) ? 0.60 : dimOp; cls = "DIM"; labDim = 1; }
      if (hotId && g.id !== T.id) {
        if (g.id === hotId) { col = HOTC; op = 1; scale = 1.2; cls = "HOT"; labLit = 1; labDim = 0; }
        else if (isNear(hotId, g.id)) { col = TIERC[g.l]; op = 1; scale = 1; cls = "LIT"; labLit = 1; labDim = 0; }
      }
    } else if (hotId) {
      if (g.id === hotId) { col = HOTC; op = 1; scale = 1.2; cls = "HOT"; labLit = 1; }
      else if (isNear(hotId, g.id)) { col = TIERC[g.l]; op = 1; cls = "LIT"; labLit = 1; }
      else { op = dimOp; cls = "DIM"; labDim = 1; }
    } else if (pinnedLv !== null) {
      if (g.l === pinnedLv) { col = TIERC[g.l]; op = OP.FOCUS_LIT; cls = "LIT"; }
      else { op = dimOp; cls = "DIM"; }
    }
    return { col: col, op: op, scale: scale, cls: cls, labLit: labLit, labDim: labDim };
  }

  function linkGoal(l) {
    var p = ends(l), s = p[0], t = p[1];
    var hard = l.w !== "soft";
    var col = RESTC, a = hard ? 0.24 : 0.12, beam = 0, bead = 0, order = 20, cls = "REST";
    if (!s || !t || !active[s.k] || !active[t.k]) return { col: col, a: 0, beam: 0, bead: 0, order: 20, cls: "HIDDEN", glow: false };
    var baseA = a;
    if (learned) baseA = (learned[s.id] && learned[t.id]) ? 0.45 : ((learned[s.id] || learned[t.id]) ? 0.20 : 0.08);
    a = baseA;
    var dimA = Math.max(0.04, baseA * 0.30);
    var key = s.id + ">" + t.id;

    if (chipHover) {
      if (s.k === chipHover && t.k === chipHover) { col = RELC; a = 0.75; beam = 1.5; bead = 1.3; cls = "LIT"; }
      else { a = dimA; cls = "DIM"; }
    } else if (searchActive()) {
      var hs = hits.indexOf(s._n) > -1, ht = hits.indexOf(t._n) > -1;
      if (hs && ht) { col = RELC; a = 0.8; beam = 1.5; bead = 1.3; cls = "LIT"; }
      else { a = dimA; cls = "DIM"; }
    } else if (TRACE) {
      var T = TRACE, e = T.edges[key];
      var mul = (hotId && hotId !== T.id) ? OP.TRACE_DIM : 1;
      if (e) {
        if (e.lime) { col = DESCC; a = 0.9 * mul; beam = 2.0; bead = 1.6; order = 20 + 4; }
        else { var st = Math.min(e.step, 4); col = ANCC; a = TRACE_ALPHA[st - 1] * mul; beam = TRACE_W[st - 1]; bead = 1.6; order = 20 + (4 - st); }
        cls = "TRACE";
      } else if (hotId && (s.id === hotId || t.id === hotId)) {
        col = LITC; a = hard ? 0.95 : 0.75; beam = hard ? 2.0 : 1.5; bead = hard ? 1.6 : 1.3; order = 24; cls = "LIT";
      } else { a = dimA; cls = "DIM"; }
    } else if (hotId) {
      if (s.id === hotId || t.id === hotId) { col = LITC; a = hard ? 0.95 : 0.75; beam = hard ? 2.0 : 1.5; bead = hard ? 1.6 : 1.3; order = 24; cls = "LIT"; }
      else { a = dimA; cls = "DIM"; }
    } else if (pinnedLv !== null) {
      if (s.l === pinnedLv || t.l === pinnedLv) { col = RELC; a = hard ? 0.75 : 0.40; beam = hard ? 1.5 : 0; bead = 0; cls = "LIT"; }
      else { a = dimA; cls = "DIM"; }
    }
    /* 柔光只给 hard 的 LIT / DESC / TRACE 第 1–3 步；soft 与第 4 档不加，避免交点堆雾 */
    var glow = false;
    if (hard && beam > 0) {
      if (cls === "LIT" || cls === "DESC") glow = true;
      else if (cls === "TRACE") {
        var te = TRACE && TRACE.edges[key];
        glow = !!(te && (te.lime || Math.min(te.step, 4) <= 3));
      }
    }
    return { col: col, a: a, beam: beam, bead: bead, order: order, cls: cls, glow: glow };
  }

  /* ---- 过渡：180ms，逐波时每波 160ms；reduced-motion 直接切换 ---- */
  var tweens = [], rafId = 0, DUR = 180;
  function ease(t, dim) { return dim ? t * t * t : 1 - Math.pow(1 - t, 3); }
  function addTween(owner, step, delay, dim) {
    if (owner && owner.__tw) owner.__tw.dead = true;
    var tw = {
      t0: performance.now() + (REDUCE ? 0 : (delay || 0)), dur: REDUCE ? 1 : DUR,
      step: step, dim: !!dim, dead: false,
      intro: !!INTRO.active   /* 供 finishIntro() 一次性作废整段入场动画 */
    };
    if (owner) owner.__tw = tw;
    if (REDUCE) { step(1); return; }
    tweens.push(tw);
    /* 兜底：低帧率 / 后台标签页下 rAF 可能迟迟不来，到点后用定时器把终值写死 */
    tw.to = setTimeout(function () {
      if (tw.dead) return;
      tw.dead = true;
      tw.step(1);
    }, (delay || 0) + DUR + 40);
    if (!rafId) rafId = requestAnimationFrame(runTweens);
  }
  function runTweens() {
    rafId = 0;
    var now = performance.now(), keep = [];
    tweens.forEach(function (tw) {
      if (tw.dead) return;
      var t = (now - tw.t0) / tw.dur;
      if (t < 0) { keep.push(tw); return; }
      tw.step(t >= 1 ? 1 : ease(t, tw.dim));
      if (t < 1) keep.push(tw);
    });
    tweens = keep;
    if (keep.length) rafId = requestAnimationFrame(runTweens);
  }
  function sameColor(a, b) { return Math.abs(a.r - b.r) < 1e-5 && Math.abs(a.g - b.g) < 1e-5 && Math.abs(a.b - b.b) < 1e-5; }
  function near(a, b) { return Math.abs(a - b) < 1e-4; }

  function traceEdgesOf(T) {
    var edges = {};
    /* 一条边的步数 = 靠近选中点那一端的步数 */
    Object.keys(T.anc).forEach(function (a) {
      if (a === T.id) return;
      (preOf[a] || []).forEach(function (p) {
        if (T.anc[p] !== undefined) edges[p + ">" + a] = { step: Math.min(T.anc[p], T.anc[a]), lime: false };
      });
      if (K.EDGES.some(function (e) { return e.s === a && e.t === T.id; })) edges[a + ">" + T.id] = { step: T.anc[a], lime: false };
    });
    Object.keys(T.d1).forEach(function (u) {
      if (K.EDGES.some(function (e) { return e.s === T.id && e.t === u; })) edges[T.id + ">" + u] = { step: 1, lime: true };
      if (expanded) Object.keys(T.d2).forEach(function (v) {
        if (K.EDGES.some(function (e) { return e.s === u && e.t === v; })) edges[u + ">" + v] = { step: 2, lime: true };
      });
    });
    T.edges = edges;
  }

  function setTrace(id) {
    if (!id) { TRACE = null; return; }
    var T = computeTrace(id);
    if (!T) { TRACE = null; return; }
    traceEdgesOf(T);
    TRACE = T;
  }

  function traceLitCount() {
    if (!TRACE) return 0;
    return 1 + Object.keys(TRACE.anc).length + Object.keys(TRACE.d1).length + Object.keys(TRACE.d2).length;
  }

  /* 全量重算：节点 / 细线 / 光束 / 珠 / 选中环 / 名字 / 层名，并驱动过渡 */
  function recompute() {
    CLS_NODE = {}; CLS_LINK = {};
    var now = performance.now();
    NODES.forEach(function (g) {
      var gl = nodeGoal(g);
      CLS_NODE[g.id] = gl.cls;
      if (!g.__mesh) return;
      var m = g.__mesh.material;
      var from = { col: m.color.clone(), op: m.opacity, sc: g.__mesh.scale.x };
      var lf = g.__lf === undefined ? 0 : g.__lf, df = g.__df === undefined ? 0 : g.__df;
      /* 逐波只发生在「进入链路」时；已经在链路上的点（如选中 + 悬停的 ×0.7）不再延迟 */
      var wasIn = g.__goal && (g.__goal.cls === "ANC" || g.__goal.cls === "DESC");
      var wave = (gl.cls === "ANC" && TRACE) ? Math.min(TRACE.anc[g.id], 6) : 1;
      /* 入场包络与 trace 逐波互斥：intro.active 时只走 nodeDelay，两套 delay 永不叠加 */
      var delay = INTRO.active ? nodeDelay(g)
        : ((TRACE && !wasIn && (gl.cls === "ANC" || gl.cls === "DESC")) ? (wave - 1) * 160 : 0);
      var dim = gl.op < from.op - 1e-4 && sameColor(from.col, gl.col);
      var lit = gl.labLit, dmf = gl.labDim;
      var same = sameColor(from.col, gl.col) && near(from.op, gl.op) && near(from.sc, gl.scale) && lf === lit && df === dmf;
      var enRoute = g.__tw && !g.__tw.dead && g.__goal && sameColor(g.__goal.col, gl.col) && near(g.__goal.op, gl.op) && g.__goal.cls === gl.cls;
      g.__goal = gl;
      if (same) {
        if (g.__tw) g.__tw.dead = true;           /* 已在目标值：作废还在路上的过渡 */
      } else if (enRoute) {
        /* 正在过渡到同一目标（含逐波延迟）：不重启动画 */
      } else {
        g.__lf = lit; g.__df = dmf;
        addTween(g, function (e) {
          m.color.copy(from.col).lerp(gl.col, e);
          m.opacity = lerp(from.op, gl.op, e);
          g.__mesh.scale.setScalar(lerp(from.sc, gl.scale, e));
        }, delay, dim);
      }
    });

    LINKS.forEach(function (l) {
      var gl = linkGoal(l);
      var p = ends(l), key = p[0] && p[1] ? p[0].id + ">" + p[1].id : "?";
      CLS_LINK[key] = gl.cls;
      var m = l.__mat, bm = l.__beam, sm = l.__sleeve, bd = l.__bead;
      var from = { col: m.color.clone(), a: m.opacity, glow: sm.material.opacity };
      var step = (TRACE && TRACE.edges[key]) ? Math.min(TRACE.edges[key].step, 6) : 1;
      /* 连线晚于两端节点 60ms；同样与 trace 逐波互斥 */
      var delay = INTRO.active ? linkDelay(l)
        : ((TRACE && gl.cls === "TRACE" && l.__goalCls !== "TRACE") ? (step - 1) * 160 : 0);
      l.__goalCls = gl.cls;
      var dim = gl.a < from.a - 1e-4;
      if (gl.beam) { bm.scale.x = bm.scale.z = gl.beam / 2; bm.renderOrder = gl.order; bm.material.color.copy(gl.col); bm.visible = true; }
      if (gl.glow) { sm.scale.x = sm.scale.z = gl.beam * 1.1; sm.material.color.copy(gl.col); sm.visible = true; }
      else sm.visible = false;
      if (gl.bead) { bd.scale.setScalar(gl.bead); bd.material.color.copy(gl.col); bd.visible = true; }
      var same = sameColor(from.col, gl.col) && near(from.a, gl.a);
      if (same) {
        if (l.__tw) l.__tw.dead = true;
        bm.material.opacity = gl.beam ? gl.a : 0; bm.visible = !!gl.beam && gl.a > 0.004;
        sm.material.opacity = gl.glow ? 0.12 : 0; sm.visible = !!gl.glow && gl.a > 0.004;
        bd.material.opacity = gl.bead ? Math.min(1, gl.a * 1.1) : 0; bd.visible = !!gl.bead && gl.a > 0.004;
        if (!gl.beam) bd.visible = false;
        return;
      }
      addTween(l, function (e) {
        var a = lerp(from.a, gl.a, e);
        m.color.copy(from.col).lerp(gl.col, e);
        m.opacity = a;
        /* 光束与珠只淡入淡出，不缩放 */
        bm.material.opacity = gl.beam ? a : lerp(from.a, 0, e);
        bm.visible = bm.material.opacity > 0.004;
        sm.material.opacity = gl.glow ? 0.12 * e : lerp(from.glow, 0, e);
        sm.visible = sm.material.opacity > 0.004;
        bd.material.opacity = gl.bead ? Math.min(1, a * 1.1) : lerp(Math.min(1, from.a * 1.1), 0, e);
        bd.visible = bd.material.opacity > 0.004;
      }, delay, dim);
    });

    /* 选中环：只在链路存在且锚点可见时出现 */
    var anchor = TRACE ? BY[TRACE.id] : null;
    if (anchor && anchor.__mesh && active[anchor.k]) {
      var rs = 3.6 * anchor.__r;
      ring.material.map = ringTexFor(anchor.__r);
      ring.position.set(anchor.x, anchor.y, anchor.z);
      ring.scale.set(rs, rs, 1);
      ring.visible = true;
    } else ring.visible = false;
    applyLitHalos();
    applyHubHalos(performance.now());
  }

  /* ---- 原子收束：用户交互 / 硬截止统一走这里 ----
     cancelGate=false 只用于 introStart+1244ms 的硬截止：视觉落定但保留 1284ms 的首访演示 gate。
     其余入口一律取消 gate（含 intro 已自然落定、gate 仍待触发的 1244–1284ms 窗口）。 */
  function finishIntro(cancelGate) {
    if (cancelGate !== false) {
      INTRO.userInteracted = true;
      /* demoAuto 在脚本顶层「决定要自动演示」时就已置位；只有 gate 尚未触发的用户中断才撤销 */
      if (INTRO.demoGateTimer) {
        clearTimeout(INTRO.demoGateTimer);
        INTRO.demoGateTimer = null;
        demoAuto = false;
      }
    }
    if (!INTRO.active) return;
    INTRO.active = false;
    if (INTRO.hardTimer) { clearTimeout(INTRO.hardTimer); INTRO.hardTimer = null; }
    /* 作废全部在途入场 tween 及其终值兜底 timer，避免交互后被写回中间值 */
    tweens.forEach(function (tw) {
      if (tw.intro) { tw.dead = true; if (tw.to) clearTimeout(tw.to); }
    });
    /* 同步写终值：无状态变化时当帧即 REST，随后 recompute 只做幂等收口 */
    NODES.forEach(function (g) {
      if (!g.__mesh) return;
      var gl = nodeGoal(g), mat = g.__mesh.material;
      mat.color.copy(gl.col); mat.opacity = gl.op;
      g.__mesh.scale.setScalar(gl.scale);
      if (g.__tw && g.__tw.intro) g.__tw.dead = true;
    });
    LINKS.forEach(function (l) {
      var gl = linkGoal(l), mat = l.__mat;
      mat.color.copy(gl.col); mat.opacity = gl.a;
      l.__beam.visible = false; l.__sleeve.visible = false; l.__bead.visible = false;
      if (l.__tw && l.__tw.intro) l.__tw.dead = true;
    });
    recompute();
  }

  /* 常驻名字避让：标签配额按层算（12 个），但新布局下层与层在屏幕上重叠，
     选点时的「同层极角 ≥60°」不再能保证不压字。这里按屏幕矩形贪心避让：
     按 NODES 顺序（即数据的等级/重要度顺序）保留，重叠者暂隐，HOST 节点始终保留。
     相机飞行与窗口缩放都会改变投影，所以每帧重算；12 次投影的开销可忽略。 */
  function layoutLabels() {
    var H = el3d.clientHeight || 1, cam = Graph.camera(), kept = [];
    NODES.forEach(function (g) {
      if (!g.__lab) return;
      _pv.set(g.x, g.y + (g.__r || 4) + 9, g.z);
      var dist = _pv.distanceTo(cam.position);
      _pv.project(cam);
      if (_pv.z > 1) { g.__labVis = false; return; }
      var wpp = 2 * dist * Math.tan((cam.fov || 50) * Math.PI / 360) / H;
      wpp = Math.max(wpp, 0.01);
      var cx = (_pv.x * .5 + .5) * el3d.clientWidth;
      var cy = (-_pv.y * .5 + .5) * H;
      var w = g.__lab.scale.x / wpp, h = g.__lab.scale.y / wpp;
      var r = { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 };
      var hit = kept.some(function (k) {
        return r.x0 < k.x1 + 4 && r.x1 > k.x0 - 4 && r.y0 < k.y1 + 3 && r.y1 > k.y0 - 3;
      });
      g.__labVis = !hit;
      if (!hit) kept.push(r);
    });
  }

  /* 常驻名字：呼吸 0.72–1.0（周期 3.2s，相位错开）；点亮链路 1.0；其余 0.16 */
  function applyLabels(t) {
    layoutLabels();
    NODES.forEach(function (g) {
      if (!g.__lab) return;
      var breath = REDUCE ? 0.92 : 0.86 + 0.14 * Math.sin(t / 3200 * Math.PI * 2 + hash01(g.id + "|ph") * 6.283);
      var lf = g.__lf || 0, df = g.__df || 0;
      /* 呼吸终值口径不变；入场期只乘包络，不另建 tween，到点后精确回到呼吸值 */
      var op = lerp(lerp(breath, 1, lf), 0.16, df) * introFactor(g);
      g.__lab.material.opacity = (g.__labVis === false && lf < 0.01) ? 0 : op;
    });
  }

  /* 悬停防抖：进入 140ms / 离开 90ms，rAF 合帧 */
  var hotTimer = null, hotWant = null, hotRaf = 0;
  function setHot(id) {
    if (id !== hotId) finishIntro();
    hotWant = id;
    if (hotTimer) { clearTimeout(hotTimer); hotTimer = null; }
    hotTimer = setTimeout(function () {
      hotTimer = null;
      if (hotWant === hotId) return;
      hotId = hotWant;
      if (hotRaf) return;
      hotRaf = requestAnimationFrame(function () {
        hotRaf = 0;
        recompute();
        renderHcard();
        if (!hotId) resumeSpin();
      });
    }, id === null ? 90 : 140);
  }

  /* ================= 7. 悬停卡片 #hcard（触屏不显示） ================= */
  var hcard = $("hcard"), hotCardId = null;
  function hcardVisible() { return !!(hcard && hcard.classList.contains("on")); }
  function renderHcard() {
    if (!hcard) return;
    if (!hotId || !finePointer() || searchActive() || chipHover) {
      hcard.classList.remove("on"); hotCardId = null; return;
    }
    var g = BY[hotId], n = g._n, d = DOM[n.k], lv = K.LEVELS[n.l];
    if (hotCardId !== hotId) {
      hotCardId = hotId;
      var extra = "";
      if (TRACE && traceId && hotId !== TRACE.id) {
        if (TRACE.anc[hotId] !== undefined) extra = '<div class="hc-trace anc">先修链路 · 第 ' + TRACE.anc[hotId] + " 步</div>";
        else if (TRACE.d1[hotId] || TRACE.d2[hotId]) extra = '<div class="hc-trace desc">它解锁的知识点</div>';
      }
      hcard.innerHTML =
        '<div class="hc-ko" lang="ko"><i style="background:' + d.c + '"></i>' + esc(n.ko) + "</div>" +
        '<div class="hc-cn">' + esc(n.cn) + "</div>" +
        '<div class="hc-meta"><b style="color:' + TIER_COLOR[n.l] + '">' + lv.label + "</b> · " + esc(d.cn) + "</div>" +
        '<div class="hc-rel">先修 ' + n.pre.length + " · 解锁 " + n.unlock.length + "</div>" + extra;
    }
    hcard.classList.add("on");
    positionHcard(g);
  }
  var _hp = new THREE.Vector3();
  function positionHcard(g) {
    var W = el3d.clientWidth, H = el3d.clientHeight;
    var pn = $("panel"), pw = (pn.classList.contains("on") && W > 900) ? pn.offsetWidth : 0;
    _hp.set(g.x, g.y, g.z).project(Graph.camera());
    var ax = (_hp.x * 0.5 + 0.5) * W, ay = (-_hp.y * 0.5 + 0.5) * H;
    var cw = hcard.offsetWidth || 220, ch = hcard.offsetHeight || 90;
    var left = ax + 14, top = ay - 14 - ch;
    if (left + cw > W - pw - 12) left = ax - 14 - cw;
    if (top < 60) top = ay + 14;
    /* 避让状态条与画布工具 */
    var avoid = [document.querySelector(".vtools")];
    var fb = $("focusbar"); if (fb.classList.contains("on")) avoid.push(fb);
    avoid.forEach(function (el) {
      var r = el.getBoundingClientRect(), v = el3d.getBoundingClientRect();
      var rx0 = r.left - v.left, rx1 = r.right - v.left, ry0 = r.top - v.top, ry1 = r.bottom - v.top;
      if (left < rx1 && left + cw > rx0 && top < ry1 && top + ch > ry0) top = ry1 + 8;
    });
    left = clamp(left, 8, Math.max(8, W - pw - cw - 8));
    top = clamp(top, 8, Math.max(8, H - ch - 8));
    hcard.style.transform = "translate(" + left.toFixed(1) + "px," + top.toFixed(1) + "px)";
  }

  /* ================= 8. 点选：raycast 先、屏幕吸附兜底 ================= */
  var ptr = { x: 0, y: 0 }, downPt = null;
  el3d.addEventListener("pointermove", function (ev) {
    var rct = el3d.getBoundingClientRect();
    ptr.x = ev.clientX - rct.left; ptr.y = ev.clientY - rct.top;
  });
  el3d.addEventListener("pointerdown", function (ev) {
    downPt = { x: ev.clientX, y: ev.clientY };
    dragging = true;
    endDemo();
  });
  addEventListener("pointerup", function () { dragging = false; }, true);
  addEventListener("pointercancel", function () { dragging = false; }, true);

  var _pv = new THREE.Vector3();
  function screenOf(g) {
    _pv.set(g.x, g.y, g.z).project(Graph.camera());
    return {
      x: (_pv.x * 0.5 + 0.5) * el3d.clientWidth,
      y: (-_pv.y * 0.5 + 0.5) * el3d.clientHeight,
      z: _pv.z
    };
  }

  function pickAt(ev) {
    if (downPt && Math.hypot(ev.clientX - downPt.x, ev.clientY - downPt.y) > 6) return;
    var cands = [], minZ = 1e9, snap = COARSE ? 32 : 24;
    NODES.forEach(function (g) {
      if (!active[g.k]) return;
      var p = screenOf(g);
      if (p.z > 1) return;
      var d = Math.hypot(p.x - ptr.x, p.y - ptr.y);
      if (d > snap) return;
      cands.push({ g: g, p: p, d: d });
      if (p.z < minZ) minZ = p.z;
    });
    if (!cands.length) {
      setHot(null);
      /* 点空白 = 取消选中（面板打开不足 600ms 时不取消，防误触） */
      if (selectedId && performance.now() - panelOpenedAt > 600) { closePanel(); sr("已取消选中"); }
      return;
    }
    var best = null, bestScore = 1e9;
    cands.forEach(function (c) {
      var score = c.d + Math.max(0, c.p.z - minZ) * 400;
      if (score < bestScore) { bestScore = score; best = c.g; }
    });
    if (best) { endDemo(); select(best.id, true, true); }
  }

  /* ================= 9. 安全区 / 相机 ================= */
  function panelW() {
    var pn = $("panel");
    return (pn.classList.contains("on") && !narrowPanel.matches) ? pn.offsetWidth : 0;
  }
  /* 上面让状态条 60px、下面让底部条 68px、右边让详情面板 */
  function safeBox() {
    var W = el3d.clientWidth || 1, H = el3d.clientHeight || 1;
    var on = $("panel").classList.contains("on");
    var pw = panelW();
    var y0 = 60, y1 = H - 68;
    if (on && narrowPanel.matches && !$("panel").classList.contains("fold")) y1 = H * 0.40 - 12;   /* 窄屏抽屉：纵向让位到上方 40% */
    return {
      x0: 24, y0: y0, x1: W - pw - 24, y1: y1,
      w: Math.max(160, W - pw - 48), h: Math.max(160, y1 - y0),
      fx: (24 + W - pw - 24) / 2 - W / 2
    };
  }

  var spinWanted = !COARSE && !REDUCE, spinTimer = null;
  var userMoved = false;   /* 用户是否自己拖过相机：拖过就不再抢镜头 */
  function spinOk() { return spinWanted && !REDUCE; }
  function ctl() { return Graph.controls(); }
  function pauseSpin() {
    var c = ctl();
    if (c) c.autoRotate = false;
    if (spinTimer) { clearTimeout(spinTimer); spinTimer = null; }
  }
  function resumeSpin(delay) {
    if (!spinOk()) return;
    pauseSpin();
    spinTimer = setTimeout(function () { var c = ctl(); if (c) c.autoRotate = true; }, delay || 1600);
  }

  function visibleNodes() { return NODES.filter(function (g) { return active[g.k]; }); }
  function litNodes() {
    if (!TRACE) return visibleNodes();
    var out = [BY[TRACE.id]], k;
    for (k in TRACE.anc) out.push(BY[k]);
    for (k in TRACE.d1) out.push(BY[k]);
    for (k in TRACE.d2) out.push(BY[k]);
    return out.filter(function (g) { return g && active[g.k]; });
  }

  var ELEV = 15 * Math.PI / 180, AZ = 0.52;
  var PAD = 18, defaultDist = 600;
  var _up = new THREE.Vector3(0, 1, 0);

  /* 把一组点装进安全区：逐节点求「刚好进画面」的距离（按安全区的半宽 / 半高折算，
     而不是整图等比缩小，否则面板一打开窄高的星柱会被无谓地缩很小）。
     dMin/dMax 钳制；keepDir=true 保持当前相机方向（选中后的飞行不把用户转晕）。 */
  function frame(list, ms, dMin, dMax, keepDir) {
    if (!list.length) list = visibleNodes();
    var b = { mnx: 1e9, mxx: -1e9, mny: 1e9, mxy: -1e9, mnz: 1e9, mxz: -1e9 };
    list.forEach(function (g) {
      b.mnx = Math.min(b.mnx, g.x - g.__r); b.mxx = Math.max(b.mxx, g.x + g.__r);
      b.mny = Math.min(b.mny, g.y - g.__r); b.mxy = Math.max(b.mxy, g.y + g.__r);
      b.mnz = Math.min(b.mnz, g.z - g.__r); b.mxz = Math.max(b.mxz, g.z + g.__r);
    });
    var cx = (b.mnx + b.mxx) / 2, cy = (b.mny + b.mxy) / 2, cz = (b.mnz + b.mxz) / 2;
    /* 取景中心以主连通分量的质心为准：5 个点的卫星星座不该把整张图推离画面中心 */
    var mains = list.filter(function (g) { return g.__main; }), mx = 0, my = 0, mz = 0;
    if (mains.length && mains.length < list.length) {
      mains.forEach(function (g) { mx += g.x; my += g.y; mz += g.z; });
      cx = mx / mains.length; cy = my / mains.length; cz = mz / mains.length;
    }

    var W = el3d.clientWidth || 1, H = el3d.clientHeight || 1;
    var cam = Graph.camera();
    var v = (cam.fov || 50) * Math.PI / 180;
    var aspect = W / H;
    var hf = 2 * Math.atan(Math.tan(v / 2) * aspect);
    var dir, rt, up;
    if (keepDir) {
      var tg = ctl() && ctl().target ? ctl().target : new THREE.Vector3();
      dir = new THREE.Vector3().subVectors(cam.position, tg).normalize();
      rt = new THREE.Vector3().crossVectors(dir, _up).normalize();
      up = new THREE.Vector3().crossVectors(rt, dir).normalize();
    } else {
      var sa = Math.sin(AZ + 0.9), ca = Math.cos(AZ + 0.9);
      dir = { x: Math.cos(ELEV) * sa, y: Math.sin(ELEV), z: Math.cos(ELEV) * ca };
      up = { x: -Math.sin(ELEV) * sa, y: Math.cos(ELEV), z: -Math.sin(ELEV) * ca };
      rt = { x: ca, y: 0, z: -sa };
    }
    var sb = safeBox();
    var tv = Math.tan(v / 2) * (sb.h / H), th = Math.tan(hf / 2) * (sb.w / W);
    /* 安全区不一定以画布为中心（面板在右 / 抽屉在下）：把注视点沿屏幕的右、上两个方向平移，
       让取景中心落在安全区中心，再按节点求距离 */
    var ox = 0, oy = 0, oz = 0, dist = 0;
    for (var pass = 0; pass < 2; pass++) {
      dist = 0;
      list.forEach(function (g) {
        var px = g.x - cx - ox, py = g.y - cy - oy, pz = g.z - cz - oz;
        var dd = px * dir.x + py * dir.y + pz * dir.z;
        var du = (Math.abs(px * up.x + py * up.y + pz * up.z) + PAD) / tv;
        var dr = (Math.abs(px * rt.x + pz * rt.z) + PAD) / th;
        var need = Math.max(dd + du, dd + dr);
        if (need > dist) dist = need;
      });
      dist *= 1.02;
      if (dMin !== undefined) dist = clamp(Math.max(dist, dMin), dMin, dMax);
      var wppX = 2 * dist * Math.tan(hf / 2) / W, wppY = 2 * dist * Math.tan(v / 2) / H;
      var off = sb.fx * wppX, offY = ((sb.y0 + sb.y1) / 2 - H / 2) / H * 2 * dist * Math.tan(v / 2);
      ox = rt.x * off + up.x * offY; oy = up.y * offY; oz = rt.z * off + up.z * offY;
    }
    var pos = { x: cx + dist * dir.x + ox, y: cy + dist * dir.y, z: cz + dist * dir.z + oz };
    var look = { x: cx + ox, y: cy + oy, z: cz + oz };
    if (ms === undefined) ms = 900;
    if (REDUCE) ms = 0;
    if (!ms) {
      cam.position.set(pos.x, pos.y, pos.z);
      var c0 = ctl();
      if (c0 && c0.target) { c0.target.set(look.x, look.y, look.z); c0.update(); }
      else cam.lookAt(look.x, look.y, look.z);
      Graph.cameraPosition(pos, look, 0);
    } else {
      Graph.cameraPosition(pos, look, ms);
    }
    return dist;
  }
  function fitView(ms) { return frame(visibleNodes(), ms); }
  /* 选中后：链路居中取景，距离钳到 380–560 的中间尺度——旧版 220 贴脸、
     全塔远景又把链路缩成一簇，这一档让链路可读、周围星群仍提供上下文。
     keepDir 保持当前相机方向，避免选中时把用户转晕。 */
  function flyToTrace() {
    var list = litNodes();
    if (!list.length) return;
    return frame(list, 800, 380, 560, true);
  }
  function focusLevel(l) {
    frame(GEO[l].arr.filter(function (g) { return active[g.k]; }), 950, undefined, undefined, false);
    pauseSpin();
    resumeSpin(4200);
  }
  function dolly(factor) {
    var cam = Graph.camera();
    var dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    var tg = ctl() && ctl().target ? ctl().target : new THREE.Vector3();
    var step = (factor - 1) * cam.position.distanceTo(tg);
    var p = cam.position.clone().addScaledVector(dir, step);
    if (p.distanceTo(tg) < 140) return;
    Graph.cameraPosition(p, undefined, REDUCE ? 0 : 300);
  }

  /* ================= 10. 详情面板（沿用 #panel） ================= */
  var panel = $("panel");
  var narrowPanel = matchMedia("(max-width: 900px)");
  var flatLink = $("flat-link");
  flatLink.href = "graph-2d.html" + location.hash;
  var prevFocus = null;

  function relBtn(p, arrow, step, w, hidden) {
    return '<button data-go="' + p.id + '"' + (hidden ? " disabled" : "") + ' title="' + (hidden ? "所属领域已隐藏" : "") + '">' +
      (step ? '<span class="step">' + step + "</span>" : "") +
      '<span class="arrow">' + arrow + "</span>" +
      '<span class="t" lang="ko">' + esc(p.ko) + "</span>" +
      '<span class="c">' + esc(p.cn) + (hidden ? "（所属领域已隐藏）" : "") + "</span>" +
      '<span class="w ' + (w === "soft" ? "soft" : "") + '">' + (w === "soft" ? "建议" : "") + "</span>" +
      "</button>";
  }
  function hiddenDom(id) { var g = BY[id]; return !g || !active[g.k]; }
  function edgeW(a, b) {
    var e = K.EDGES.filter(function (x) { return (x.s === a && x.t === b) || (x.s === b && x.t === a); })[0];
    return e ? e.w : "hard";
  }

  /* select = trace(id) + 开面板 + 移焦点；nav=true 表示来自面板内跳转 / 画布点选另一颗（记入历史栈） */
  function select(id, focus, nav) {
    finishIntro();
    var g = BY[id];
    if (!g) return;
    var n = g._n;
    var wasOpen = panel.classList.contains("on");
    if (!wasOpen) prevFocus = document.activeElement;
    if (nav && selectedId && selectedId !== id) {
      history.push(selectedId);
      if (history.length > 50) history.shift();
    }
    selectedId = id; traceId = id; expanded = false;
    flatLink.href = "graph-2d.html#" + encodeURIComponent(id);
    if (!wasOpen) userMoved = false;
    setTrace(id);
    fireRipple(g);

    var d = DOM[n.k];
    $("pdom").innerHTML = '<i style="background:' + d.c + '"></i><span>' + d.ko + " · " + d.cn + "</span>";
    $("pko").textContent = n.ko;
    $("pcn").textContent = n.cn;

    var lv = K.LEVELS[n.l];
    var T = TRACE, M = Object.keys(T.anc).length, U = Object.keys(T.d1).length;
    $("pmeta").innerHTML =
      '<span class="tag hi">' + lv.label + "</span>" +
      '<span class="tag">' + (M ? "追溯 " + T.maxDepth + " 步 · 先修 " + M + " · 解锁 " + U : "无先修 · 可从这里开始 · 解锁 " + U) + "</span>" +
      '<span class="tag">' + esc(K.sourceTag(n)) + "</span>";

    var h = "";
    h += '<div class="blk"><h4>说明</h4><p>' + esc(n.des) + "</p></div>";
    if (n.ex) h += '<div class="blk"><h4>例句</h4><p class="ko" lang="ko">' + esc(n.ex) + "</p></div>";
    if (n.pit) h += '<div class="blk pit"><h4>易错点</h4><p>' + esc(n.pit) + "</p></div>";
    if (n.ev) h += '<div class="blk ev"><h4>自测标准</h4><p>' + esc(n.ev) + "</p></div>";

    /* 先修：直接先修带步数角标 1；更早的折叠在 <details> 里，按深度分组 */
    var preH = '<div class="blk"><h4>先修 · 学习参考</h4><div class="rel">';
    if (n.pre.length) {
      preH += n.pre.map(function (pid) { var p = K.byId(pid); return p ? relBtn(p, "←", 1, edgeW(pid, id), hiddenDom(pid)) : ""; }).join("");
      var byDepth = {}, dd;
      for (dd in T.anc) { if (T.anc[dd] >= 2) (byDepth[T.anc[dd]] || (byDepth[T.anc[dd]] = [])).push(dd); }
      var keys = Object.keys(byDepth).sort(function (a, b) { return a - b; });
      var earlier = 0;
      keys.forEach(function (k) { earlier += byDepth[k].length; });
      if (earlier) {
        preH += '<details><summary>更早的学习参考 · ' + earlier + " 个（最深 " + T.maxDepth + " 步）</summary>";
        keys.forEach(function (k) {
          preH += '<div class="grp">第 ' + k + " 步</div>";
          byDepth[k].sort(function (a, b) { return a < b ? -1 : 1; }).forEach(function (aid) {
            var p = K.byId(aid); if (!p) return;
            preH += relBtn(p, "←", k, "hard", hiddenDom(aid));
          });
        });
        preH += "</details>";
      }
      if (T.truncated > 0) preH += '<p class="empty">更早的先修还有 ' + T.truncated + " 个未显示</p>";
    } else {
      /* 起点文案兼容「追到环路」：闭包内没有无先修的点时写「追溯到 N 步前」 */
      var roots = Object.keys(T.anc).filter(function (a) { return K.byId(a).pre.length === 0; });
      preH += roots.length
        ? '<p class="empty">已追溯到起点：' + roots.map(function (a) { return esc(K.byId(a).ko); }).join("、") + "</p>"
        : '<p class="empty">已追溯到 ' + T.maxDepth + " 步前</p>";
    }
    preH += "</div></div>";
    h += preH;

    /* 解锁：直接后继 + 「再展开一层」 */
    var d2Count = 0;
    Object.keys(T.d1).forEach(function (u) { d2Count += (unlockOf[u] || []).filter(function (v) { return v !== id && !T.d1[v]; }).length; });
    h += '<div class="blk"><h4>进阶 · 学会后可看</h4><div class="rel" id="relunlock">' +
      (n.unlock.length ? n.unlock.map(function (uid) {
        var u = K.byId(uid);
        return u ? relBtn(u, "→", 0, edgeW(id, uid), hiddenDom(uid)) : "";
      }).join("") : '<p class="empty">当前末端节点</p>');
    if (n.unlock.length) {
      var tooMany = traceLitCount() + d2Count > MAX_TRACE;
      h += '<button type="button" class="more" id="pmore"' +
        ((expanded || tooMany) ? " disabled" : "") + ">" +
        (expanded ? "已展开 2 步 · 再多会看不清" : (tooMany ? "展开后会超过 40 个点，请直接点选某个后继" : "再展开一层" + (d2Count ? " · " + d2Count + " 个" : ""))) +
        "</button>";
    }
    h += "</div></div>";

    if (n.compare.length) {
      h += '<div class="blk"><h4>对照学习</h4><div class="rel">' + n.compare.map(function (cid) {
        return relBtn(K.byId(cid), "↔", 0, "", hiddenDom(cid));
      }).join("") + "</div></div>";
    }
    h += '<div class="blk"><h4>数据来源</h4><p class="src">' + esc(K.sourceNote(n)) + "</p></div>";

    $("pbody").innerHTML = h;
    $("pbody").scrollTop = 0;
    var pb = $("pback");
    pb.disabled = history.length === 0;

    panel.classList.add("on");
    panel.setAttribute("aria-hidden", "false");
    panel.removeAttribute("inert");
    panelOpenedAt = performance.now();

    pauseSpin();
    setHot(null);
    hotId = null;
    if (hotTimer) { clearTimeout(hotTimer); hotTimer = null; }
    recompute();
    if (focus && !userMoved) flyToTrace();
    var pc = $("pclose");
    if (pc && pc.focus) { try { pc.focus({ preventScroll: true }); } catch (e) { pc.focus(); } }
    var dmo = (M === 0) ? "没有先修，可以从这里开始" : ("先修 " + n.pre.length + " 个，沿先修追溯 " + T.maxDepth + " 步");
    sr("已选中 " + n.ko + "，" + n.cn + "，" + lv.label + "。" + dmo + "；解锁 " + U + " 个。详情已打开。");
  }

  function trace(id) {
    finishIntro();
    traceId = id || null;
    setTrace(id || null);
    recompute();
  }

  function back() {
    if (!history.length) return;
    var id = history.pop();
    if (!BY[id]) return;
    select(id, true, false);
    sr("已回到 " + BY[id].ko);
  }

  function expandMore() {
    if (expanded || !TRACE) return;
    expanded = true;
    var T2 = computeTrace(traceId);
    T2.edges = TRACE.edges;
    var added = Object.keys(T2.d2).length;
    TRACE = T2;
    traceEdgesOf(TRACE);
    recompute();
    var btn = $("pmore");
    if (btn) { btn.disabled = true; btn.textContent = "已展开 2 步 · 再多会看不清"; }
    sr("已展开下一层解锁，新增 " + added + " 个知识点");
  }

  function closePanel(quiet) {
    if (!panel.classList.contains("on")) return;
    panel.classList.remove("on");
    panel.setAttribute("aria-hidden", "true");
    panel.setAttribute("inert", "");
    panel.classList.remove("fold");
    selectedId = null; traceId = null; expanded = false; history = [];
    setTrace(null);
    setHot(null);
    hotId = null;
    if (hotTimer) { clearTimeout(hotTimer); hotTimer = null; }
    recompute();
    if (!quiet && !userMoved) fitView(700);
    if (prevFocus && prevFocus.focus) {
      try { prevFocus.focus({ preventScroll: true }); } catch (e2) { prevFocus.focus(); }
    }
    prevFocus = null;
    resumeSpin(700);
  }

  $("pbody").addEventListener("click", function (ev) {
    var more = ev.target.closest("#pmore");
    if (more) { expandMore(); return; }
    var b = ev.target.closest("[data-go]");
    if (b && !b.disabled) { endDemo(); select(b.getAttribute("data-go"), true, true); }
  });
  /* 面板里的按钮悬停 → 该节点在图上以 HOT 预览（走 §3.1 的叠加） */
  $("pbody").addEventListener("mouseover", function (ev) {
    var b = ev.target.closest("[data-go]");
    if (b) setHot(b.getAttribute("data-go"));
  });
  $("pbody").addEventListener("mouseleave", function () { setHot(null); });
  $("pclose").onclick = function () { closePanel(); sr("已取消选中"); };
  $("pback").onclick = back;
  $("pfold").onclick = function () {
    var f = panel.classList.toggle("fold");
    $("pfold").textContent = f ? "展开详情 ⌃" : "收起，看完整链路 ⌄";
    $("pfold").setAttribute("aria-expanded", f ? "false" : "true");
    if (!userMoved && selectedId) flyToTrace();
  };

  /* ================= 11. 左栏：六级列表 / 聚焦 ================= */
  var LV_ORDER = K.LEVELS.map(function (lv, i) { return i; }).reverse();
  $("levels").innerHTML = LV_ORDER.map(function (l) {
    var lv = K.LEVELS[l];
    var w = Math.max(8, lv.count / GEO[0].count * 100).toFixed(1);
    var segs = K.DOMAINS.map(function (d) {
      var c = 0;
      GEO[l].arr.forEach(function (g) { if (g.k === d.id) c++; });
      if (!c) return "";
      return '<i title="' + d.cn + " " + c + ' 点" style="width:' + (c / lv.count * 100).toFixed(2) + '%;background:' + (d.c2 || d.c) + '"></i>';
    }).join("");
    var caption = l < 2 ? lv.book + " · 目录参考" : "站内编排 · 难度参考";
    return '<button class="lv" data-lv="' + l + '" style="--c:' + TIER_COLOR[l] + '" ' +
      'title="' + esc(caption + " · " + lv.desc) + '">' +
      '<span class="idx">' + ("0" + (l + 1)).slice(-2) + "</span>" +
      '<span class="mid"><span class="nm">' + lv.label + ' <em lang="ko">' + lv.ko + "</em></span>" +
      '<span class="bk">' + esc(caption) + "</span></span>" +
      '<span class="cnt">' + lv.count + "<b>点</b></span>" +
      '<span class="bar"><b style="width:' + w + '%">' + segs + "</b></span>" +
      "</button>";
  }).join("");

  function levelEdgeCount(l) {
    return LINKS.filter(function (lk) { var p = ends(lk); return p[0] && p[1] && (p[0].l === l || p[1].l === l); }).length;
  }
  function applyFocus(fly) {
    finishIntro();
    Array.prototype.forEach.call($("levels").children, function (b) {
      var hit = +b.getAttribute("data-lv") === pinnedLv;
      b.classList.toggle("on", hit);
      if (hit) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
    });
    var bar = $("focusbar");
    if (pinnedLv === null) bar.classList.remove("on");
    else {
      $("fblv").textContent = K.LEVELS[pinnedLv].label;
      $("fbcnt").textContent = GEO[pinnedLv].count + " 点 · 连出 " + levelEdgeCount(pinnedLv) + " 条线";
      bar.classList.add("on");
    }
    recompute();
    if (pinnedLv === null) sr("已退出聚焦，回到全图");
    else sr("已聚焦 " + K.LEVELS[pinnedLv].label + "，" + GEO[pinnedLv].count + " 个知识点");
    if (fly === undefined || fly) { if (pinnedLv === null) fitView(800); else focusLevel(pinnedLv); }
  }
  $("levels").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-lv]");
    if (!b) return;
    finishIntro();
    endDemo();
    var l = +b.getAttribute("data-lv");
    pinnedLv = (pinnedLv === l) ? null : l;
    applyFocus();
  });
  $("fbx").onclick = function () { finishIntro(); endDemo(); pinnedLv = null; applyFocus(); };

  /* ================= 12. 搜索 ================= */
  var q = $("q"), sug = $("sug");
  function norm(s) { return String(s).toLowerCase(); }
  function closeSug() {
    var was = searchOn;
    sug.classList.remove("on");
    q.setAttribute("aria-expanded", "false");
    q.removeAttribute("aria-activedescendant");
    hits = []; cur = -1; searchOn = false; searchFlew = false;
    if (was) recompute();
  }
  function refreshSearch() {
    searchOn = hits.length > 0;
    if (searchOn && !searchFlew) {
      /* 候选全部在视野外时，飞到候选包围球（一次性） */
      var sb = safeBox(), allOut = true;
      hits.forEach(function (n) {
        var g = BY[n.id], p = screenOf(g);
        if (p.z < 1 && p.x > sb.x0 && p.x < sb.x1 && p.y > sb.y0 && p.y < sb.y1) allOut = false;
      });
      if (allOut) { searchFlew = true; frame(hits.map(function (n) { return BY[n.id]; }), 800, 200, 520, true); }
    }
    recompute();
  }
  q.addEventListener("input", function () {
    finishIntro();
    endDemo();
    var v = norm(q.value.trim());
    if (!v) { closeSug(); return; }
    hits = K.NODES.filter(function (n) {
      return norm(n.ko).indexOf(v) > -1 || norm(n.cn).indexOf(v) > -1 || norm(n.des).indexOf(v) > -1;
    }).slice(0, 9);
    if (!hits.length) { closeSug(); sr("没有找到匹配的知识点"); return; }
    sug.innerHTML = hits.map(function (n, i) {
      return '<button data-i="' + i + '" id="sugopt' + i + '" role="option" aria-selected="' +
        (i === 0 ? "true" : "false") + '" class="' + (i === 0 ? "cur" : "") + '">' +
        '<span class="k">' + esc(n.ko) + "</span>" +
        '<span class="c">' + esc(n.cn) + "</span>" +
        '<span class="lv">' + K.LEVELS[n.l].label + "</span></button>";
    }).join("");
    sug.classList.add("on");
    q.setAttribute("aria-expanded", "true");
    cur = 0;
    q.setAttribute("aria-activedescendant", "sugopt0");
    refreshSearch();
  });
  function setCur(i) {
    finishIntro();
    cur = i;
    Array.prototype.forEach.call(sug.children, function (c, k) {
      c.classList.toggle("cur", k === cur);
      c.setAttribute("aria-selected", k === cur ? "true" : "false");
    });
    q.setAttribute("aria-activedescendant", "sugopt" + cur);
    recompute();
  }
  sug.addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-i]");
    if (!b) return;
    var n = hits[+b.getAttribute("data-i")];
    closeSug();
    q.blur();
    endDemo();
    select(n.id, true, true);
  });
  sug.addEventListener("mouseover", function (ev) {
    var b = ev.target.closest("[data-i]");
    if (b && +b.getAttribute("data-i") !== cur) setCur(+b.getAttribute("data-i"));
  });
  q.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") { if (sug.classList.contains("on")) { ev.stopPropagation(); closeSug(); } return; }
    if (!hits.length) return;
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      setCur(Math.max(0, Math.min(hits.length - 1, cur + (ev.key === "ArrowDown" ? 1 : -1))));
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      var n = hits[cur]; closeSug(); q.blur(); endDemo(); select(n.id, true, true);
    }
  });
  document.addEventListener("click", function (ev) {
    if (!ev.target.closest(".s-search")) closeSug();
  });

  /* ================= 13. 领域筛选 ================= */
  $("chips").innerHTML = K.DOMAINS.map(function (d) {
    return '<button class="chip on" data-d="' + d.id + '" style="color:' + d.c + '">' +
      "<i></i>" + d.ko + " <b>" + d.n + "</b></button>";
  }).join("");

  function applyVisibility(announce) {
    Graph.nodeVisibility(function (g) { return !!active[g.k]; });
    Graph.linkVisibility(linkVisible);
    Graph.d3ReheatSimulation();             /* 让库补一次 tick，重新进场的细线才有坐标（坐标已锁死，节点不会动） */
    var anyOn = K.DOMAINS.some(function (d) { return !!active[d.id]; });
    var es = $("emptystate");
    if (es) es.hidden = anyOn;
    /* 所选点的领域被隐藏 → 取消选中并关面板 */
    if (selectedId && !active[BY[selectedId].k]) {
      var d = DOM[BY[selectedId].k];
      closePanel(true);
      sr("已隐藏 " + d.cn + "，所选知识点不再显示，详情已关闭");
    } else if (selectedId) {
      Array.prototype.forEach.call($("pbody").querySelectorAll("[data-go]"), function (b) {
        var hid = hiddenDom(b.getAttribute("data-go"));
        b.disabled = hid;
      });
    }
    recompute();
    if (!anyOn) sr("已隐藏全部领域，画面为空");
    else if (announce) {
      var d2 = DOM[announce], on = active[announce];
      var n = NODES.filter(function (g) { return active[g.k]; }).length;
      sr(on ? "已显示 " + d2.cn : "已隐藏 " + d2.cn + "，剩余 " + n + " 个知识点");
    }
  }
  var esAll = $("esall");
  if (esAll) esAll.onclick = function () {
    K.DOMAINS.forEach(function (d) { active[d.id] = true; });
    Array.prototype.forEach.call($("chips").children, function (b) {
      b.classList.add("on"); b.classList.remove("off");
    });
    applyVisibility();
    sr("已恢复显示全部领域");
  };
  $("chips").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-d]");
    if (!b) return;
    finishIntro();
    endDemo();
    var id = b.getAttribute("data-d");
    active[id] = !active[id];
    b.classList.toggle("on", active[id]);
    b.classList.toggle("off", !active[id]);
    applyVisibility(id);
  });
  /* chip 悬停 = 领域点亮预览（临时用领域色）；触屏不启用 */
  $("chips").addEventListener("mouseover", function (ev) {
    var b = ev.target.closest("[data-d]");
    if (!b || COARSE) return;
    finishIntro();
    var id = b.getAttribute("data-d");
    if (chipHover === id) return;
    chipHover = id; recompute();
  });
  $("chips").addEventListener("mouseleave", function () {
    if (chipHover === null) return;
    finishIntro();
    chipHover = null; recompute();
  });

  /* ================= 14. 学习进度：不点亮，只分层 ================= */
  var order = K.LESSONS.slice().sort(function (a, b) { return (a.bk - b.bk) || (a.no - b.no); });
  var range = $("range");
  range.max = order.length;
  $("ptot").textContent = K.NODES.length;
  var progTimer = null;
  function progress(idx, quiet) {
    finishIntro();
    var done = {};
    order.slice(0, idx).forEach(function (l) { done[l.id] = 1; });
    var lit = 0;
    if (idx === 0) learned = null;
    else {
      learned = {};
      K.NODES.forEach(function (n) { if (done[n.ls]) { learned[n.id] = 1; lit++; } });
    }
    recompute();
    $("pnum").textContent = lit;
    range.style.setProperty("--p", (idx / order.length * 100).toFixed(1) + "%");
    var l = order[Math.max(0, idx - 1)];
    var txt = "第 " + idx + " / " + order.length + " 课";
    var label = "已点亮 " + lit + " / " + K.NODES.length + " 个知识点";
    $("pstat").setAttribute("aria-label", label);
    range.setAttribute("aria-valuetext", "第 " + idx + " / " + order.length + " 课，" + label);
    $("pfrom").textContent = txt;
    var f2 = $("pfrom2");
    if (f2) f2.textContent = txt;
    $("pto").textContent = idx === 0 ? "拖到你的进度" : (K.LEVELS[l.level].label + " 第" + l.no + "课 · " + l.cn);
    if (progTimer) clearTimeout(progTimer);
    if (!quiet) progTimer = setTimeout(function () { sr("第 " + idx + " 课，已点亮 " + lit + " / " + K.NODES.length + " 个知识点"); }, 300);
  }
  range.addEventListener("input", function () { finishIntro(); endDemo(); progress(+range.value); });

  /* ================= 15. 工具 / 键盘 ================= */
  $("zin").onclick = function () { finishIntro(); dolly(0.78); };
  $("zout").onclick = function () { finishIntro(); dolly(1.28); };
  $("fit").onclick = function () { finishIntro(); endDemo(); pinnedLv = null; applyFocus(); fitView(800); };

  var spinBtn = $("spin");
  spinBtn.classList.toggle("on", spinWanted);
  spinBtn.setAttribute("aria-pressed", String(spinWanted));
  if (REDUCE) {
    spinBtn.disabled = true;
    spinBtn.setAttribute("aria-disabled", "true");
    spinBtn.title = "系统已开启「减弱动态效果」，自动旋转已停用";
  }
  spinBtn.onclick = function () {
    finishIntro();
    spinWanted = !spinWanted;
    spinBtn.classList.toggle("on", spinWanted);
    spinBtn.setAttribute("aria-pressed", String(spinWanted));
    var c = ctl();
    if (c) c.autoRotate = spinOk();
  };

  addEventListener("resize", function () {
    Graph.width(el3d.clientWidth).height(el3d.clientHeight);
  });

  /* 任意键盘（含 Tab / Escape / 方向键）在 capture 阶段立即收束入场，不吞键 */
  document.addEventListener("keydown", function () { finishIntro(); }, true);

  /* Esc 分级：搜索候选展开 → 关候选；面板开 → 关面板；等级聚焦 → 退出聚焦；演示 → 结束 */
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") {
      if (demo) { endDemo(); return; }
      if (sug.classList.contains("on")) { closeSug(); return; }
      if (panel.classList.contains("on")) { closePanel(); sr("已取消选中"); return; }
      if (pinnedLv !== null) { pinnedLv = null; applyFocus(); return; }
      return;
    }
    var tg = ev.target;
    var inPanel = tg && tg.closest && tg.closest("#panel");
    if (inPanel && tg.tagName !== "INPUT") {
      var n = selectedId ? BY[selectedId]._n : null;
      if (n && ev.key === "ArrowLeft" && n.pre.length) { ev.preventDefault(); endDemo(); select(n.pre[0], true, true); return; }
      if (n && ev.key === "ArrowRight" && n.unlock.length) { ev.preventDefault(); endDemo(); select(n.unlock[0], true, true); return; }
      if (ev.key === "Backspace" && history.length) { ev.preventDefault(); back(); return; }
    }
    if (tg.tagName === "INPUT") return;
    if (ev.key === "/") { ev.preventDefault(); q.focus(); q.select(); return; }
    if (ev.key === "0") { endDemo(); pinnedLv = null; applyFocus(); fitView(700); }
  });

  /* ================= 16. 层名：DOM 投影 + 每帧循环 ================= */
  var tierTags = [];
  (function buildTiers() {
    var box = $("tiers");
    if (!box) return;
    GEO.forEach(function (b) {
      var d = document.createElement("div");
      d.className = "tier-tag";
      d.style.setProperty("--tier-ink", TIER_COLOR[b.l]);
      d.innerHTML = b.lv.label + "<b>" + b.count + " 点</b>";
      if (b.l === 5) d.classList.add("t6");
      box.appendChild(d);
      tierTags.push(d);
    });
  })();

  function projectTiers() {
    requestAnimationFrame(projectTiers);
    var now = performance.now();
    applyHubHalos(now);
    applyLabels(now);
    if (hotId && hcardVisible()) { var hg = BY[hotId]; if (hg) positionHcard(hg); }
    if (!tierTags.length) return;
    var W = el3d.clientWidth || 1, H = el3d.clientHeight || 1;
    var limitR = W - 12;
    if (panel.classList.contains("on") && !narrowPanel.matches) limitR = W - panelW() - 8;
    var ys = [], xs = [];
    for (var i = 0; i < tierTags.length; i++) {
      var b = GEO[i], tt = tierTags[i], mx = -1e9;
      var pc = Graph.graph2ScreenCoords(0, b.y, 0);
      if (!pc || !isFinite(pc.x) || !isFinite(pc.y)) { ys.push(-1e9); xs.push(-1e9); continue; }
      b.arr.forEach(function (g) {
        if (!active[g.k]) return;
        var p = screenOf(g);
        if (p.z < 1 && p.x > mx) mx = p.x;
      });
      ys.push(pc.y); xs.push(mx);
    }
    /* 六个层名排成右侧一列：x = 全部可见节点里屏幕 x 最大者 + 22px（钳制在画布右缘 / 面板左缘）。
       按层各自取 x 时，透视会让更宽的下层节点顶到上层的层名上。 */
    var colX = Math.max.apply(null, xs);
    for (i = 0; i < xs.length; i++) {
      xs[i] = colX > -1e9 ? Math.min(colX + 28, limitR - tierTags[i].offsetWidth) : -1e9;
      xs[i] = Math.max(xs[i], 8);
    }
    /* 相邻标签屏幕纵距 < 22px 时只保留 1·3·5급 */
    var keep = [true, true, true, true, true, true];
    for (i = 0; i < 5; i++) {
      if (Math.abs(ys[i + 1] - ys[i]) < 22 && ys[i] > -1e8 && ys[i + 1] > -1e8) keep = [true, false, true, false, true, false];
    }
    for (i = 0; i < tierTags.length; i++) {
      var tt2 = tierTags[i];
      if (xs[i] < 0 || ys[i] < 0 || !keep[i] || ys[i] < 52 || ys[i] > H - 60) { tt2.style.opacity = "0"; continue; }
      tt2.style.opacity = "";
      tt2.style.transform = "translate(0,-50%) translate(" + xs[i].toFixed(1) + "px," + ys[i].toFixed(1) + "px)";
      tt2.classList.toggle("on", pinnedLv === GEO[i].l);
    }
  }

  /* ================= 17. 首访自动演示 ================= */
  var DEMO_ID = "gr-seumnida";
  var demoCard = $("demo-card");
  function startDemo(auto) {
    finishIntro();
    if (auto) demoAuto = true;
    demo = true;
    try { localStorage.setItem("kg-demo-seen", "1"); } catch (e) { }
    trace(DEMO_ID);
    sr("示例：-습니다/ㅂ니다 的先修链路。点任意知识点可查看它要先会什么。");
    setTimeout(function () {
      if (!demo) return;
      demoCard.classList.add("on");
      demoCard.setAttribute("aria-hidden", "false");
      demoCard.removeAttribute("inert");
    }, REDUCE ? 0 : 800);
    if (!REDUCE) demoTimer = setTimeout(endDemo, 12000);
  }
  function endDemo() {
    finishIntro();
    if (!demo) return;
    demo = false;
    if (demoTimer) { clearTimeout(demoTimer); demoTimer = null; }
    demoCard.classList.remove("on");
    demoCard.setAttribute("aria-hidden", "true");
    demoCard.setAttribute("inert", "");
    if (traceId === DEMO_ID && !selectedId) { traceId = null; setTrace(null); }
    recompute();
  }
  demoCard.querySelector("button").onclick = function () { endDemo(); };
  ["pointerdown", "wheel", "touchstart"].forEach(function (evn) {
    el3d.addEventListener(evn, endDemo);
    /* capture：用户第一次按下/滚动即收束入场并取消尚未触发的演示 gate */
    el3d.addEventListener(evn, function () { finishIntro(); }, { capture: true, passive: true });
  });
  document.addEventListener("keydown", function (ev) { if (demo && (ev.key === "Tab" || ev.key === "Escape")) endDemo(); });
  q.addEventListener("focus", function () { finishIntro(); endDemo(); });

  /* ================= 18. 启动 ================= */
  function openHashNode() {
    var id = location.hash.slice(1);
    if (!K.byId(id)) return;
    endDemo();
    select(id, true);
  }
  var deep = !!K.byId(location.hash.slice(1));
  window.addEventListener("hashchange", openHashNode);
  var seen = false;
  try { seen = localStorage.getItem("kg-demo-seen") === "1"; } catch (e) { }
  /* 「决定要自动演示」的语义在这里就成立：慢速软件渲染下 introStart 可被首帧阻塞到 10s+，
     若等到 gate 执行才置位，13s 探针会读到 false。真实浏览器行为不变；交互取消时会撤销。 */
  var willDemo = !deep && !seen && !REDUCE;
  if (willDemo) demoAuto = true;
  Graph.d3AlphaDecay(0.3).d3VelocityDecay(0.5);
  Graph.cameraPosition({ x: 0, y: 0, z: 600 }, { x: 0, y: 0, z: 0 }, 0);
  Graph.graphData({ nodes: NODES, links: LINKS });

  setTimeout(function () {
    Graph.width(el3d.clientWidth).height(el3d.clientHeight);
    var c = ctl();
    if (c) {
      c.enableDamping = true;
      c.dampingFactor = 0.1;
      c.autoRotate = spinOk();
      c.autoRotateSpeed = 0.42;
      c.minDistance = 140;
      c.target.set(0, 0, 0);
      c.addEventListener("start", function () { userMoved = true; });
    }
    defaultDist = fitView(0);
    if (c) c.maxDistance = defaultDist * 1.8;
    /* t0：首次 recompute 之前，#loading 加 off 前夕；之后所有 delay 都相对此时刻 */
    INTRO.startedAt = performance.now();
    recompute();
    /* 硬截止：rAF 被后台标签页挂起时也必须落定；不取消首访 demo gate（早于 gate 40ms） */
    if (INTRO.active) INTRO.hardTimer = setTimeout(function () {
      INTRO.hardTimer = null;
      finishIntro(false);
    }, INTRO.HARD_STOP);
    /* gate 必须相对 introStart 排程：fitView() 在慢速首帧上可能耗时数百 ms，
       若沿用脚本解析时刻 +1284ms，演示会在渐亮中途触发并覆盖未完成的上层。 */
    if (willDemo && !INTRO.userInteracted) INTRO.demoGateTimer = setTimeout(function () {
      INTRO.demoGateTimer = null;
      startDemo(true);
    }, INTRO.TOTAL + 4100);
    /* 深链同理：与 demo 共用 gate 常量，保证 reveal 完整落定后再 select（无中间态） */
    if (deep) setTimeout(openHashNode, INTRO.TOTAL + INTRO.DEMO_GAP);
    projectTiers();
    $("loading").classList.add("off");
    setTimeout(function () { $("loading").style.display = "none"; }, 900);
  }, 120);

  if (COARSE || innerWidth < 900) {
    $("hint").textContent = "拖拽旋转 · 双指缩放 · 点星星看它要先会什么";
  } else {
    $("hint").textContent = "拖拽旋转 · 滚轮缩放 · 点一颗星，沿连线追到它的先修";
  }
  setTimeout(function () { $("hint").classList.add("dim"); }, 9000);

  /* ================= 19. 调试钩子 ================= */
  var GRADE = { A: { op: OP.REST }, B: { op: OP.REST }, C: { op: OP.REST }, D: { op: OP.REST } };
  function hex2rgb(h) { return [1, 3, 5].map(function (i) { return parseInt(h.substr(i, 2), 16) / 255; }); }
  function lin(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function lum(a) { return 0.2126 * lin(a[0]) + 0.7152 * lin(a[1]) + 0.0722 * lin(a[2]); }
  var CONTRAST_BG = "#120A22";
  function contrastOf(fg, op, bg) {
    var f = hex2rgb(fg), b = hex2rgb(bg || CONTRAST_BG);
    var mix = f.map(function (c, i) { return c * op + b[i] * (1 - op); });
    var A = lum(mix), B = lum(b);
    return (Math.max(A, B) + 0.05) / (Math.min(A, B) + 0.05);
  }
  function materialHex(m) { return "#" + m.color.getHexString().toUpperCase(); }

  window.__KG3D = {
    Graph: Graph, NODES: NODES, BY: BY, GEO: GEO, GRADE: GRADE, LINKS: LINKS,
    TIER: TIER_COLOR, TIER_COLOR: TIER_COLOR, LABELED: LABELED, COLOR: C, OP: OP, REDUCE: REDUCE, COARSE: COARSE,
    /* 调试钩子的默认行为与「点节点」一致：会开面板并飞到链路；传 false 可只开面板不飞行 */
    select: function (id, focus) { endDemo(); select(id, focus !== false, true); },
    trace: trace, setHot: setHot, fitView: fitView, progress: progress,
    focus: function (l) { pinnedLv = l; applyFocus(); },
    refresh: function () { recompute(); },
    lit: function () { return { nodes: CLS_NODE, links: CLS_LINK, traceId: traceId, expanded: expanded, count: traceLitCount() }; },
    contrast: function (id, bg) {
      var g = BY[id];
      if (!g || !g.__mesh) return null;
      return Math.round(contrastOf(materialHex(g.__mesh.material), g.__mesh.material.opacity, bg) * 100) / 100;
    },
    contrastHex: function (hex, op, bg) { return Math.round(contrastOf(hex, op, bg) * 100) / 100; },
    /* 当前实际渲染色（含过渡中间态） */
    colorOf: function (id) {
      var g = BY[id];
      if (!g || !g.__mesh) return null;
      return { color: materialHex(g.__mesh.material), op: g.__mesh.material.opacity, scale: g.__mesh.scale.x, cls: CLS_NODE[id] };
    },
    linkAlpha: function (s, t) {
      var l = LINKS.filter(function (x) { var p = ends(x); return p[0].id === s && p[1].id === t; })[0];
      return l ? l.__mat.opacity : null;
    },
    endDemo: endDemo, startDemo: function () { startDemo(false); }, flyToTrace: flyToTrace, frame: frame, RING: ring,
    expand: expandMore, back: back,
    state: function () {
      return {
        hotId: hotId, pinnedLv: pinnedLv, selectedId: selectedId, traceId: traceId, expanded: expanded,
        learned: !!learned, demo: demo, demoAuto: demoAuto, chipHover: chipHover, search: searchOn, history: history.slice(), userMoved: userMoved, focusLv: pinnedLv,
        introActive: INTRO.active, introStart: INTRO.startedAt, introEnd: INTRO.startedAt + INTRO.TOTAL
      };
    },
    halos: function () {
      return {
        count: haloStat.hubs + haloStat.lit, hubs: haloStat.hubs, lit: haloStat.lit,
        ids: haloStat.ids.slice(), hubIds: haloStat.hubIds.slice()
      };
    },
    layout: LAYOUT_INFO,
    debugNodeColor: function (id) {
      var g = BY[id];
      if (!g || !g.__mesh) return null;
      var mat = g.__mesh.material, p = new THREE.Vector3(g.x, g.y, g.z).project(Graph.camera());
      return {
        id: g.id, tierIdx: g.l, tier: g.l + 1, grade: g.__grade,
        design: { base: TIER_COLOR[g.l], op: OP.REST },
        render: { color: materialHex(mat), op: mat.opacity, scale: Math.round(g.__mesh.scale.x * 100) / 100 },
        contrast: this.contrast(id),
        geom: { r: Math.round(g.__r * 100) / 100 },
        ndc: { x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000, z: Math.round(p.z * 1000) / 1000 }
      };
    },
    debugLadder: function () {
      var by = {};
      NODES.forEach(function (g) { (by[g.l + "|" + g.__grade] = by[g.l + "|" + g.__grade] || []).push(window.__KG3D.debugNodeColor(g.id)); });
      return by;
    }
  };
})();
