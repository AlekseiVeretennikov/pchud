/* Тема «Приборная панель» — советский щит приборов 60–80-х:
 * стрелочные приборы (круглый термометр и щитовые), барабанные счётчики,
 * профильные шкалы для ядер, самописцы вместо графиков, сигнальные лампочки.
 *
 * Данные — те же снимки, что и у остальных тем (app.js вызывает render(snap) каждую
 * секунду). Обычная разметка HUD в этой теме скрыта, тема строит свою поверх той же
 * сетки (.hud: cpu / gpu / mini / foot). Стили — themes/soviet.css, шрифты — fonts/ (OFL).
 */
(() => {
  const NS = "http://www.w3.org/2000/svg";
  const FRAME_MS = 16;                       // ~60 кадров/с: плавные стрелки и движение ленты
  const reducedDigitMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const INKS = { violet: "#3b2a86", red: "#a3241c", green: "#1f6b34", blue: "#1d4f9a" };
  /* Осциллограф светится тем же, чем и цифры: при люминесцентных — бирюзой ИВ-11,
     при барабанах и газоразрядных лампах — оранжевым неоном, как шкалы накопителей.
     main — луч одиночного окна; violet/red/green — три луча окна ГП (по чернилам перьев). */
  const SCOPES = {
    neon: { main: "255,150,70", violet: "255,150,70", red: "255,222,130", green: "255,95,85",
            bg: ["#24140b", "#0a0604"], bgDim: "#180d07", grid: "235,170,120", gridDim: "190,130,90" },
    vfd:  { main: "111,240,210", violet: "111,240,210", red: "125,170,255", green: "215,235,255",
            bg: ["#0b2220", "#030a09"], bgDim: "#081816", grid: "150,225,210", gridDim: "110,180,165" },
  };
  const scopeKit = () => SCOPES[opts.digits === "vfd" ? "vfd" : "neon"];
  // пороги лампочек перегрева: [жёлтая, красная мигающая]
  const LAMP = { cpu: [80, 90], gpu: [80, 88], hotspot: [90, 100] };

  let opts = { overshoot: true, rec: "paper", paper: "bright", ink: "violet", lamps: true };
  let built = false, tick = 0, root = null;
  const S = {};                              // приборы и барабаны после build()
  const $ = (sel) => root.querySelector(sel);

  /* ── мелочи ───────────────────────────────────────────── */
  const num = (m) => (m && m.value != null && !Number.isNaN(Number(m.value)) ? Number(m.value) : null);
  const rad = (d) => (d * Math.PI) / 180;
  const pt = (cx, cy, r, a) => [cx + r * Math.sin(rad(a)), cy - r * Math.cos(rad(a))];
  const arc = (cx, cy, r, a0, a1) => {
    const [x0, y0] = pt(cx, cy, r, a0), [x1, y1] = pt(cx, cy, r, a1);
    return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  };
  const comma = (s) => String(s).replace(".", ",");
  const gb = (v) => (v >= 1000 ? `${comma((v / 1024).toFixed(1))} ТБ` : `${Math.round(v || 0)} ГБ`);
  const screws = '<i class="sv-screw sv-screw--tl"></i><i class="sv-screw sv-screw--tr"></i>' +
                 '<i class="sv-screw sv-screw--bl"></i><i class="sv-screw sv-screw--br"></i>';
  function setText(el, text) { if (el && el.textContent !== text) el.textContent = text; }

  /* ── анимация: один цикл на все стрелки и барабаны, спит, когда всё стоит ── */
  const movers = new Set();
  let frame = 0, last = 0;
  function wake(m) { movers.add(m); if (!frame) { last = performance.now(); frame = requestAnimationFrame(loop); } }
  function loop(now) {
    frame = 0;
    if (now - last < FRAME_MS - 2) { frame = requestAnimationFrame(loop); return; }
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    for (const m of movers) if (!m.step(dt, now)) movers.delete(m);
    if (movers.size) frame = requestAnimationFrame(loop);
  }

  /* Стрелка: пружина с затуханием. С «перелётом» — недодемпфированная (проскакивает
     и возвращается), без него — подходит к значению плавно, не перелетая. */
  function needle(g, cx, cy, toAngle) {
    const host = g.closest("[data-gauge]");
    const n = { angle: toAngle(0), vel: 0, target: toAngle(0), toAngle };
    const paint = () => g.setAttribute("transform", `rotate(${n.angle.toFixed(2)} ${cx} ${cy})`);
    n.step = (dt) => {
      // Мягкая пружина движется почти весь интервал между секундными снимками.
      // При перелёте колебание небольшое, без него стрелка подходит критически плавно.
      const k = 32, zeta = opts.overshoot ? 0.55 : 1;
      const c = 2 * zeta * Math.sqrt(k);
      // Три подшага сохраняют плавность при редком кадре или краткой нагрузке WebView.
      for (let i = 0; i < 3; i++) {
        const a = k * (n.target - n.angle) - c * n.vel;
        n.vel += a * dt / 3;
        n.angle += n.vel * dt / 3;
      }
      paint();
      const moving = Math.abs(n.target - n.angle) > 0.03 || Math.abs(n.vel) > 0.03;
      if (!moving) { n.angle = n.target; n.vel = 0; paint(); }
      return moving;
    };
    n.set = (v) => {
      const wasMissing = host.hasAttribute("data-missing");
      host.toggleAttribute("data-missing", v == null);
      if (v == null) { movers.delete(n); return; }
      const target = toAngle(v);
      if (wasMissing) { n.angle = n.target = target; n.vel = 0; paint(); }
      else if (target !== n.target) { n.target = target; wake(n); }
    };
    paint();
    return n;
  }

  /* Барабанный счётчик: каждая цифра — барабан 0…9, при смене значения доворачивается
     кратчайшим путём (9 → 0 — вперёд через нижний «0»). digits — целых разрядов,
     frac — после запятой. Нет данных — на всех барабанах прочерк. */
  function drum(digits, frac = 0, cls = "") {
    const el = document.createElement("span");
    el.className = `sv-drum sv-drum--off ${cls}`.trim();
    const cells = [];
    const col = () => {
      const c = document.createElement("span");
      c.className = "sv-drum__d";
      const strip = document.createElement("span");
      strip.className = "sv-drum__col";
      strip.innerHTML = "01234567890-".split("").map((x) => `<span>${x}</span>`).join("");
      c.append(strip);
      el.append(c);
      cells.push({ strip, p: 0, from: 0, to: 0, dash: true });
    };
    for (let i = 0; i < digits; i++) col();
    if (frac) { const s = document.createElement("span"); s.className = "sv-drum__sep"; s.textContent = ","; el.append(s); }
    for (let i = 0; i < frac; i++) col();
    [...el.querySelectorAll(".sv-drum__d")].pop().classList.add("sv-drum__d--last");
    const place = (c) => {
      const pos = c.dash ? 11 : ((c.p % 10) + 10) % 10;
      c.strip.style.transform = `translateY(${(-pos * 1.25).toFixed(3)}em)`;
    };
    cells.forEach(place);
    const d = { el, t0: 0 };
    d.step = (dt, now) => {
      const t = Math.min(1, (now - d.t0) / 900), e = 1 - (1 - t) * (1 - t);
      for (const c of cells) { c.p = c.from + (c.to - c.from) * e; place(c); }
      return t < 1;
    };
    let lastNumber;
    d.set = (v, decimals = frac) => {
      const off = v == null || Number.isNaN(v);
      const n = off ? null : Math.max(0, Math.min(Math.round(v * 10 ** decimals), 10 ** cells.length - 1));
      if (n === lastNumber) return;
      lastNumber = n;
      const target = off ? [] : String(n).padStart(cells.length, "0").split("").map(Number);
      let moved = false;
      cells.forEach((c, i) => {
        if (off || c.dash || reducedDigitMotion.matches) {
          c.dash = off;
          c.p = c.from = c.to = off ? 0 : target[i];
          place(c);
          return;
        }
        const diff = (((target[i] - c.p) % 10) + 10) % 10;
        const delta = diff > 5 ? diff - 10 : diff;
        c.from = c.p; c.to = c.p + delta;
        if (Math.abs(delta) > 1e-3) moved = true;
      });
      el.classList.toggle("sv-drum--off", off);
      if (moved) { d.t0 = performance.now(); wake(d); }
      else movers.delete(d);
    };
    return d;
  }

  /* Газоразрядные лампы (как ИН-14) и люминесцентный индикатор (как ИВ-11).
     Старая цифра коротко угасает поверх новой: у лампы это похоже на смену катодов,
     у VFD — на послесвечение сегментов. Ведущие нули VFD не горят, как в часах. */
  const SEG = { 0: "abcdef", 1: "bc", 2: "abged", 3: "abgcd", 4: "fgbc", 5: "afgcd", 6: "afgedc", 7: "abc", 8: "abcdefg", 9: "abcdfg", "-": "g", " ": "" };
  const SEG_RECT = { a: [3, 1, 14, 3.4], d: [3, 29.6, 14, 3.4], g: [3, 15.3, 14, 3.4], f: [1, 3, 3.4, 13],
                     b: [15.6, 3, 3.4, 13], e: [1, 18, 3.4, 13], c: [15.6, 18, 3.4, 13] };
  const vfdSvg = (cls) => `<svg class="${cls}" viewBox="0 0 24 34">${Object.entries(SEG_RECT).map(([k, [x, y, w, h]]) =>
    `<rect data-s="${k}" x="${x}" y="${y}" width="${w}" height="${h}" rx="1.4"/>`).join("")}` +
    `<circle cx="21.6" cy="31" r="1.8"/></svg>`;
  function glowInd(style, digits, frac, cls) {
    const el = document.createElement("span");
    el.className = `sv-ind sv-ind--${style} sv-ind--off ${cls}`.trim();
    const cells = [];
    for (let i = 0; i < digits + frac; i++) {
      if (style === "nixie" && frac && i === digits) {
        const sep = document.createElement("span"); sep.className = "sv-nix__sep"; sep.textContent = ","; el.append(sep);
      }
      const c = document.createElement("span");
      if (style === "nixie") {
        c.className = "sv-nix";
        c.innerHTML = '<b class="sv-nix__ghost" aria-hidden="true">-</b><b class="sv-nix__live">-</b>';
        cells.push({ ghost: c.firstChild, live: c.lastChild, cur: null });
      } else {
        c.className = "sv-vfd";
        c.innerHTML = vfdSvg("sv-vfd__base") + vfdSvg("sv-vfd__live");
        const live = c.lastChild;
        cells.push({ segments: live.querySelectorAll("rect"), cur: null });
        if (frac && i === digits - 1) live.querySelector("circle").classList.add("on");   // запятая
      }
      el.append(c);
    }
    const show = (c, ch) => {
      if (c.cur === ch) return;
      const old = c.cur;
      c.cur = ch;
      if (style === "nixie") {
        // Два катода меняются ролями. Яркость плавно переходит к новому состоянию.
        if (old !== null) {
          const outgoing = c.live;
          c.live = c.ghost;
          c.ghost = outgoing;
          c.ghost.className = "sv-nix__ghost";
          c.ghost.setAttribute("aria-hidden", "true");
          c.live.className = "sv-nix__live";
          c.live.removeAttribute("aria-hidden");
        }
        c.live.textContent = ch;
      } else {
        const lit = SEG[ch] || "";
        for (const segment of c.segments) {
          segment.classList.toggle("on", lit.includes(segment.dataset.s));
        }
      }
    };
    return {
      el,
      set(v, decimals = frac) {
        const off = v == null || Number.isNaN(v);
        el.classList.toggle("sv-ind--off", off);
        let chars;
        if (off) chars = cells.map(() => "-");
        else {
          const n = Math.max(0, Math.min(Math.round(v * 10 ** decimals), 10 ** cells.length - 1));
          chars = String(n).padStart(digits + frac, "0").split("");
          if (style === "vfd") {                     // ведущие нули гаснут, единицы — всегда
            for (let i = 0; i < cells.length - decimals - 1 && chars[i] === "0"; i++) chars[i] = " ";
          }
        }
        cells.forEach((c, i) => show(c, chars[i]));
      },
    };
  }
  function indicator(digits, frac = 0, cls = "") {
    const style = opts.digits || "drum";
    if (style === "nixie" || style === "vfd") return glowInd(style, digits, frac, cls);
    return drum(digits, frac, `${cls} ${style === "light" ? "sv-drum--light" : ""}`);
  }
  // все индикаторы HUD: слот в разметке → индикатор; при смене «Цифр» — пересоздаём
  const inds = new Map();
  function mount(slot) {
    const r = { slot, digits: +slot.dataset.digits, frac: +(slot.dataset.frac || 0), cls: slot.dataset.cls || "", v: null };
    r.obj = indicator(r.digits, r.frac, r.cls);
    slot.replaceChildren(r.obj.el);
    inds.set(slot.dataset.ind, r);
  }
  function setInd(id, v) {
    const r = inds.get(id);
    if (!r) return;
    r.v = v;
    let decimals = r.frac;
    if (r.slot.classList.contains("sv-slot--compact-temp")) {
      // Три позиции: 99,9 → 100. Место под разделитель остаётся на щите.
      const whole = v != null && Math.round(v * 10) >= 1000;
      r.slot.classList.toggle("sv-slot--whole", whole);
      if (whole) decimals = 0;
    }
    r.obj.set(v, decimals);
  }
  function remountAll() {
    for (const [id, r] of inds) {
      r.obj = indicator(r.digits, r.frac, r.cls);
      r.slot.replaceChildren(r.obj.el);
      setInd(id, r.v);
    }
  }
  const ind = (id, digits, frac = 0, cls = "") =>
    `<span class="sv-slot ${cls}" data-ind="${id}" data-digits="${digits}" data-frac="${frac}"></span>`;

  /* ── круглый прибор 270° со счётчиком в окошке (как одометр в спидометре) ── */
  function roundGauge(host, { id, size = 196, min = 20, max = 100, step = 10, minor = 2, red = 90, unit = "°C" }) {
    const c = size / 2, R = c - 6, A0 = -135, A1 = 135;
    const ang = (v) => A0 + ((Math.max(min - 3, Math.min(max + 3, v ?? min)) - min) / (max - min)) * (A1 - A0);
    let s = `<svg class="sv-round" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle cx="${c}" cy="${c}" r="${R + 4}" class="sv-face"/>
      <circle cx="${c}" cy="${c}" r="${R + 4}" fill="url(#sv-dial-well)"/>
      <path d="${arc(c, c, R - 12, ang(red), A1)}" class="sv-zone" stroke-width="9" fill="none"/>`;
    for (let v = min; v <= max + 1e-9; v += minor) {
      const a = ang(v), major = Math.abs((v - min) % step) < 1e-6;
      const [x0, y0] = pt(c, c, R - (major ? 21 : 13), a), [x1, y1] = pt(c, c, R - 6, a);
      s += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" class="sv-tick" stroke-width="${major ? 2.3 : 1.1}"/>`;
      if (major) {
        const [tx, ty] = pt(c, c, R - 36, a);
        s += `<text x="${tx}" y="${ty + 6}" class="sv-num" font-size="${(size * 0.085).toFixed(1)}">${v}</text>`;
      }
    }
    s += `<path d="${arc(c, c, R - 6, A0, A1)}" class="sv-tick" stroke-width="1.2" fill="none"/>
      <text x="${c}" y="${c + R * 0.36}" class="sv-num" font-size="${(size * 0.1).toFixed(1)}">${unit}</text>
      <foreignObject x="${c - 45}" y="${c + R * 0.43}" width="90" height="36"><div xmlns="http://www.w3.org/1999/xhtml" class="sv-dialwin">${ind(id, 3, 0, "sv-slot--dial")}</div></foreignObject>
      <g class="sv-pointer-shadow"><g class="sv-needle">
        <g transform="translate(${c} ${c})">
          <path d="M -3 16 Q 0 19 3 16 L 1.5 ${-R * 0.55} H -1.5 Z" fill="#24221d"/>
          <path d="M -1.5 ${-R * 0.55} H 1.5 L 0 ${-R + 7} Z" fill="var(--sv-red)"/>
        </g></g>
        <circle cx="${c}" cy="${c}" r="10" fill="#272621"/>
        <circle cx="${c}" cy="${c}" r="8.5" fill="url(#sv-pivot-cap)"/>
      </g>
      <circle cx="${c}" cy="${c}" r="${R + 4}" class="sv-glass"/>
      <circle cx="${c}" cy="${c}" r="${R + 4}" fill="none" stroke="url(#sv-glass-seat)" stroke-width="2.5"/></svg>`;
    host.innerHTML = `<div class="sv-bezel">${s}</div>`;
    const n = needle(host.querySelector(".sv-needle"), c, c, ang);
    return { set(v) { n.set(v); setInd(id, v == null ? null : Math.round(v)); } };
  }

  /* ── щитовой прибор: прямоугольный, дуга ±37°, зеркальная полоска, класс точности ── */
  const NICE = [100, 150, 200, 300, 400, 500, 600, 800, 1000];
  function stepFor(max) { return max <= 100 ? 20 : max <= 200 ? 50 : max <= 600 ? 100 : 200; }
  function panelMeter(host, { w = 180, h = 130, max = 100, unit = "%", red = null, grow = false }) {
    const cx = w / 2, cy = h + 30, R = h + 6, A = 37;
    const needleId = `sv-pointer-${host.dataset.gauge}`;
    const mirrorMask = `sv-mirror-${host.dataset.gauge}`;
    const mirrorArc = arc(cx, cy, R - 44, -A, A);
    const m = { max, needle: null, value: null };
    function build() {
      const step = stepFor(m.max), minor = step / 5;
      const ang = (v) => -A + (Math.max(-0.03, Math.min(1.03, (v ?? 0) / m.max))) * 2 * A;
      const redFrom = red != null ? red * m.max : null;
      let s = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
        <defs><mask id="${mirrorMask}" maskUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h - 32}">
          <path d="${mirrorArc}" stroke="white" stroke-width="5" fill="none"/></mask></defs>
        <rect width="${w}" height="${h}" class="sv-face"/>
        <rect width="${w}" height="${h - 32}" fill="url(#sv-recess-sides)"/>
        <rect width="${w}" height="${h - 32}" fill="url(#sv-recess-top)"/>
        <path d="${mirrorArc}" class="sv-mirror" stroke-width="5" fill="none"/>
        <g mask="url(#${mirrorMask})" opacity="0.43"><use href="#${needleId}" transform="translate(3.5 1)"/></g>`;
      if (redFrom != null) s += `<path d="${arc(cx, cy, R - 29, ang(redFrom), A)}" class="sv-zone" stroke-width="6" fill="none"/>`;
      for (let v = 0; v <= m.max + 1e-9; v += minor) {
        const a = ang(v), major = Math.abs(v % step) < 1e-6;
        const [x0, y0] = pt(cx, cy, R - (major ? 39 : 33), a), [x1, y1] = pt(cx, cy, R - 25, a);
        s += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" class="sv-tick" stroke-width="${major ? 2 : 1}"/>`;
        if (major) {
          const [tx, ty] = pt(cx, cy, R - 13, a);
          s += `<text x="${tx}" y="${ty + 5}" class="sv-num" font-size="13">${v}</text>`;
        }
      }
      s += `<svg x="0" y="0" width="${w}" height="${h - 32}" overflow="hidden">
          <g class="sv-pointer-shadow"><g class="sv-needle" id="${needleId}"><line x1="${cx}" y1="${cy - 30}" x2="${cx}" y2="${cy - R + 25}" class="sv-needle__body" stroke-width="2"/>
            <line x1="${cx}" y1="${cy - R + 37}" x2="${cx}" y2="${cy - R + 25}" class="sv-needle__tip" stroke-width="2"/></g></g></svg>
        <rect y="${h - 32}" width="${w}" height="32" fill="#1d1c1a"/>
        <text x="${cx}" y="${h - 10}" class="sv-num sv-num--light sv-gauge-unit" font-size="18">${unit}</text>
        <text x="${w - 8}" y="${h - 11}" text-anchor="end" class="sv-mark">кл. 1,5</text>
        <text x="8" y="${h - 11}" class="sv-mark">⊓ ∼</text>
        <rect width="${w}" height="${h - 32}" class="sv-glass" opacity="0.6"/></svg>`;
      host.innerHTML = `<div class="sv-rbezel">${s}</div>`;
      m.unitLabel = host.querySelector(".sv-gauge-unit");
      const prev = m.needle;
      m.needle = needle(host.querySelector(".sv-needle"), cx, cy, ang);
      if (prev) { m.needle.angle = prev.angle; }       // после смены шкалы стрелка едет с места
    }
    build();
    m.set = (v) => {
      if (grow && v != null && v > m.max * 0.97) {
        const next = NICE.find((x) => x > v * 1.05);
        if (next && next !== m.max) { m.max = next; build(); }
      }
      m.needle.set(v);
      setText(m.unitLabel, v == null ? "—" : unit);
    };
    return m;
  }

  /* ── самописец: бумага в сетку, чернильная линия, перо у правого края ──
     f — доля секунды с последнего снимка (0…1): лента сдвигается плавно, а не рывком
     раз в секунду. Новая точка появляется под кареткой и выезжает из-под неё,
     перо стоит ровно на краю бумаги между двумя последними значениями. */
  function drawRecorder(canvas, hist, cfg, f = 0, phase = tick) {
    const { len } = cfg;
    // одно перо (hist + шкала из cfg) или несколько — у каждого своя шкала и цвет чернил
    const series = cfg.series || [{ hist, lo: cfg.lo, hi: cfg.hi, minSpan: cfg.minSpan, smooth: cfg.smooth, ink: null }];
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W || !H) return;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dim = opts.paper === "dim";
    if (opts.rec === "scope") return drawScope(ctx, W, H, series, cfg.len, f, dim);
    ctx.fillStyle = dim ? "#9d977f" : "#f2ecd9";
    ctx.fillRect(0, 0, W, H);

    const PEN = 17;                                   // от кончика пера до крышки направляющей
    // пока запись короче окна (первые минуты после запуска), лента идёт крупнее:
    // окно растёт от минуты до полного (10 минут у плиток платы и ГП)
    const filled = Math.max(...series.map((sr) => (sr.hist || []).length));
    const n = Math.max(2, Math.min(len, Math.max(60, filled)));
    const plotW = W - PEN, step = plotW / (n - 1);
    const X = (i) => (i + 1 - f) * step;              // i — номер точки в окне из n
    // вертикальная сетка привязана ко времени — бумага «едет» вместе с записью
    const minorEvery = Math.max(1, Math.round(n / 30)), majorEvery = minorEvery * 5;
    const ink = dim ? "120,40,20" : "196,92,60";
    const perforations = new Path2D();
    ctx.lineWidth = 1;
    for (let i = -1; i <= n; i++) {
      const g = phase - (n - 1 - i);
      if (((g % minorEvery) + minorEvery) % minorEvery) continue;
      const x = X(i);
      if (x < 0 || x > W) continue;
      ctx.strokeStyle = `rgba(${ink},${g % majorEvery === 0 ? 0.45 : 0.2})`;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      // Отверстия протяжки движутся с лентой. В низком окне оставляем поля чистыми.
      if (H >= 56 && g % (minorEvery * 2) === 0) {
        perforations.roundRect(x - 1.6, 2, 3.2, 1.8, .65);
        perforations.roundRect(x - 1.6, H - 3.8, 3.2, 1.8, .65);
      }
    }
    ctx.strokeStyle = `rgba(${ink},0.2)`;
    for (let k = 1; k < 6; k++) {
      const y = Math.round((H * k) / 6) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    ctx.fillStyle = dim ? "#696553" : "#9e947f";
    ctx.fill(perforations);

    // Бумага уходит под направляющую. Наконечник выступает из неё до конца штриха.
    const pens = series.map((sr) => plotPen(ctx, sr, { n, H, X, dim, plotW, scope: false }));
    const guide = ctx.createLinearGradient(plotW, 0, W, 0);
    guide.addColorStop(0, "rgba(53,42,27,0)"); guide.addColorStop(.30, "rgba(53,42,27,.26)");
    guide.addColorStop(.31, "#272822"); guide.addColorStop(.52, "#34352f");
    guide.addColorStop(.57, "#aba89a"); guide.addColorStop(.69, "#797a6e");
    guide.addColorStop(.82, "#474940"); guide.addColorStop(.84, "#262822"); guide.addColorStop(1, "#34352e");
    ctx.fillStyle = guide; ctx.fillRect(plotW, 0, PEN, H);
    pens.forEach(({ py }) => {
      const y = py ?? H - 5;
      ctx.fillStyle = "#b52e24";
      ctx.beginPath(); ctx.moveTo(plotW, y); ctx.lineTo(plotW + 11, y - 4);
      ctx.lineTo(plotW + 11, y + 4); ctx.closePath(); ctx.fill();
    });
  }

  // одно перо: сглаживание, шкала, кривая; возвращает высоту пера у края бумаги
  function plotPen(ctx, { hist, lo, hi, minSpan = 10, smooth = 0, ink: inkName }, { n, H, X, dim, plotW, scope }) {
    const pad = 0.12;
    let data = (hist || []).slice(-n).map((v) => (v == null || Number.isNaN(v) ? null : v));
    const known = data.filter((v) => v != null);
    if (smooth && data.length > 2) {
      data = data.map((v, i) => {
        if (v == null) return null;
        let sum = 0, c = 0;
        for (let j = Math.max(0, i - smooth); j <= Math.min(data.length - 1, i + smooth); j++) {
          if (data[j] != null) { sum += data[j]; c++; }
        }
        return sum / c;
      });
    }
    // шкала: заданная или по данным, но не уже minSpan — иначе дрожь в 1 °C на всю высоту
    let a = lo, b = hi;
    if (known.length && (a == null || b == null)) {
      const mn = Math.min(...known), mx = Math.max(...known);
      const mid = (mn + mx) / 2, span = Math.max(minSpan, (mx - mn) * (1 + pad * 2));
      if (a == null) a = mid - span / 2;
      if (b == null) b = a + span;
    }
    if (a == null) a = 0;
    if (b == null || b <= a) b = a + minSpan;
    const Y = (v) => H - 4 - ((Math.max(a, Math.min(b, v)) - a) / (b - a)) * (H - 8);
    // кривая: через середины отрезков, сами точки — опорные (ломаная без углов)
    const off = n - data.length;
    const path = new Path2D();
    let previous = null, py = null;
    data.forEach((v, i) => {
      if (v == null) { previous = null; py = null; return; }
      const x = X(off + i), y = Y(v), last = i === data.length - 1;
      if (!previous) {
        path.moveTo(Math.min(x, plotW), y);
        if (last) py = y;
      } else {
        const [px, previousY] = previous;
        if (last) {
          // Перо и светящаяся точка касаются фактического конца следа между отсчётами.
          py = previousY + (y - previousY) * Math.min(1, (plotW - px) / (x - px));
          path.quadraticCurveTo(px, previousY, Math.min(x, plotW), py);
        } else {
          path.quadraticCurveTo(px, previousY, (px + x) / 2, (previousY + y) / 2);
          if (data[i + 1] == null) path.lineTo(x, y);
        }
      }
      previous = [x, y];
    });
    const ink = INKS[inkName || opts.ink] || INKS.violet;
    const kit = scopeKit();
    const beam = (inkName && kit[inkName]) || kit.main;
    if (scope && known.length > 1) {
      // послесвечение: левая (старая) часть следа тусклее, у точки луча — ярче всего
      const fade = (k) => {
        const g = ctx.createLinearGradient(0, 0, plotW, 0);
        g.addColorStop(0, `rgba(${beam},${0.25 * k})`);
        g.addColorStop(0.7, `rgba(${beam},${0.6 * k})`);
        g.addColorStop(1, `rgba(${beam},${k})`);
        return g;
      };
      const k = dim ? 0.6 : 1;
      ctx.lineJoin = "round"; ctx.lineCap = "round";
      ctx.shadowColor = `rgba(${beam},${0.9 * k})`;
      ctx.shadowBlur = 7;
      ctx.strokeStyle = fade(0.55 * k); ctx.lineWidth = 3; ctx.stroke(path);
      ctx.shadowBlur = 0;
      ctx.strokeStyle = fade(k); ctx.lineWidth = 1.3; ctx.stroke(path);
    } else if (known.length > 1) {
      ctx.strokeStyle = ink;
      ctx.globalAlpha = dim ? 0.8 : 0.9;
      ctx.lineWidth = 1.7; ctx.lineJoin = "round"; ctx.lineCap = "round";
      ctx.stroke(path);
      ctx.globalAlpha = 1;
    }
    return { py, beam };
  }

  /* ── осциллограф: экран с зелёным люминофором, неподвижная сетка-градуировка
     (10 делений по горизонтали, 6 по вертикали, с рисками на центральных осях),
     след луча едет справа налево, яркая точка луча — у правого края экрана ── */
  function drawScope(ctx, W, H, series, len, f, dim) {
    const kit = scopeKit();
    ctx.save();
    ctx.scale(W, H);
    const bg = ctx.createRadialGradient(.5, .48, .08, .5, .5, .72);
    bg.addColorStop(0, dim ? kit.bgDim : kit.bg[0]);
    bg.addColorStop(1, kit.bg[1]);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1, 1);
    ctx.restore();

    const BEAM = 5;                                   // за точкой луча остаётся узкое поле
    const filled = Math.max(...series.map((sr) => (sr.hist || []).length));
    const n = Math.max(2, Math.min(len, Math.max(60, filled)));
    const plotW = W - BEAM, step = plotW / (n - 1);
    const X = (i) => (i + 1 - f) * step;

    // градуировка нанесена на стекло — не едет
    const gr = dim ? kit.gridDim : kit.grid;
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${gr},0.14)`;
    for (let k = 1; k < 10; k++) {
      const x = Math.round((W * k) / 10) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let k = 1; k < 6; k++) {
      const y = Math.round((H * k) / 6) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    // центральные оси — с мелкими рисками через 1/5 деления
    ctx.strokeStyle = `rgba(${gr},0.3)`;
    const cx = Math.round(W / 2) + 0.5, cy = Math.round(H / 2) + 0.5;
    for (let k = 1; k < 50; k++) {
      const x = Math.round((W * k) / 50) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, cy - 2); ctx.lineTo(x, cy + 2); ctx.stroke();
    }
    for (let k = 1; k < 30; k++) {
      const y = Math.round((H * k) / 30) + 0.5;
      ctx.beginPath(); ctx.moveTo(cx - 2, y); ctx.lineTo(cx + 2, y); ctx.stroke();
    }

    const beams = series.map((sr) => plotPen(ctx, sr, { n, H, X, dim, plotW, scope: true }));
    // точка луча: белёсое ядро в ореоле цвета луча
    beams.forEach(({ py, beam }) => {
      if (py == null) return;
      ctx.shadowColor = `rgba(${beam},${dim ? .55 : .95})`;
      ctx.shadowBlur = dim ? 4 : 7;
      ctx.fillStyle = `rgb(${beam})`;
      ctx.beginPath(); ctx.arc(plotW, py, 1.8, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = dim ? "rgba(255,251,237,.48)" : "#fffae9";
      ctx.beginPath(); ctx.arc(plotW, py, .85, 0, Math.PI * 2); ctx.fill();
    });
  }

  /* Самописцы с окном в минуту (сеть, кадры) перерисовываются каждый кадр — лента
     едет плавно. У 10-минутных шаг меньше пикселя, им хватает перерисовки раз в секунду. */
  const recs = new Map();
  let lastSnap = performance.now();
  const recMover = {
    step(dt, now) {
      const f = Math.min(1, (now - lastSnap) / 1000);
      for (const [canvas, r] of recs) if (r.live) drawRecorder(canvas, r.hist, r.cfg, f, r.phase);
      return [...recs.values()].some((r) => r.live) && !document.hidden;
    },
  };
  function record(canvas, hist, cfg, animate = true) {
    if (!canvas) return;
    const live = animate && cfg.len <= 120;
    const prev = recs.get(canvas);
    // После остановки запоминаем положение бумажной сетки. Последующие снимки системы
    // не должны протягивать пустую ленту FPS ещё на одно деление каждую секунду.
    const phase = live || !prev || prev.live ? tick : prev.phase;
    recs.set(canvas, { hist, cfg, live, phase });
    drawRecorder(canvas, hist, cfg,
      live ? Math.min(1, (performance.now() - lastSnap) / 1000) : 0, phase);
    if (live) wake(recMover);
  }

  /* ── сигнальная лампочка: хромированный ободок, гранёная линза своего цвета
     (видна и погашенной), подпись рядом ── */
  const lampHtml = (id, color, label, title) =>
    `<span class="sv-lampbox" title="${title}"><i class="sv-lamp sv-lamp--${color}" data-lamp="${id}"><b></b></i><span class="sv-lampbox__t">${label}</span></span>`;
  const lampPair = (id, what) =>
    `<span class="sv-lamps">${lampHtml(`${id}-warn`, "amber", "Внимание", `${what}: тепло`)}${lampHtml(`${id}-crit`, "red", "Перегрев", `${what}: перегрев`)}</span>`;

  /* ── разметка ──────────────────────────────────────────── */
  function recHtml(id, title, unit, digits) {
    const value = ind(id, digits);
    return `<div class="sv-rec" data-rec="${id}">
      <div class="sv-rec__head"><span class="sv-rec__t">${title}</span>${value}<span class="sv-unit">${unit}</span></div>
      <div class="sv-rec__win"><canvas></canvas></div>
      <div class="sv-rec__sub" data-sub="${id}">&nbsp;</div></div>`;
  }
  function readout(id, label, unit, digits, frac = 0) {
    return `<div class="sv-readout"><span class="sv-cap">${label}</span>
      <div>${ind(id, digits, frac, "sv-slot--lg")}<span class="sv-unit sv-unit--lg">${unit}</span></div></div>`;
  }
  function meterRow(p) {
    return `<div class="sv-meters">
      <div class="sv-mcol"><div data-gauge="${p}_temp"></div><span class="sv-cap">Температура</span></div>
      <div class="sv-meter-pair">
        <div class="sv-mcol"><div data-gauge="${p}_load"></div><span class="sv-cap">Нагрузка</span></div>
        <div class="sv-mcol"><div data-gauge="${p}_power"></div><span class="sv-cap">Мощность</span></div>
      </div>
      <div class="sv-readouts">${p === "cpu"
        ? readout("cpu_clock", "Частота", "МГц", 4) + readout("vrm_temp", "Температура VRM", "°C", 3, 1)
        : readout("gpu_clock", "Частота", "МГц", 4) + readout("gpu_hotspot", "Горячая точка", "°C", 3, 1)}</div>
    </div>`;
  }
  const mbItem = (id, label, unit, digits, frac = 0) =>
    `<div class="sv-mbi" data-mbi="${id}"><span class="sv-cap">${label}</span><span class="sv-mbi__value">${ind(`mb_${id}`, digits, frac)}<span class="sv-unit">${unit}</span></span></div>`;


  function build() {
    const hud = document.querySelector(".hud");
    root = document.createElement("div");
    root.className = "sv";
    root.innerHTML = `
    <svg width="0" height="0" style="position:absolute"><defs><linearGradient id="sv-glass" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity="0.32"/><stop offset="0.45" stop-color="#fff" stop-opacity="0.04"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
      <radialGradient id="sv-dial-well" cx=".5" cy=".5" r=".5" fx=".59" fy=".64">
        <stop offset=".86" stop-color="#443725" stop-opacity="0"/>
        <stop offset=".95" stop-color="#443725" stop-opacity=".17"/>
        <stop offset="1" stop-color="#30291f" stop-opacity=".62"/></radialGradient>
      <linearGradient id="sv-glass-seat" x2=".6" y2="1">
        <stop stop-color="#23221e"/><stop offset=".5" stop-color="#46443d"/><stop offset="1" stop-color="#8b8779"/></linearGradient>
      <radialGradient id="sv-pivot-cap" cx=".34" cy=".27" r=".77">
        <stop stop-color="#aaa69a"/><stop offset=".28" stop-color="#8b887e"/>
        <stop offset=".72" stop-color="#5a5851"/><stop offset="1" stop-color="#302f2b"/></radialGradient>
      <linearGradient id="sv-recess-top" gradientUnits="userSpaceOnUse" x2="0" y2="9">
        <stop stop-color="#302a20" stop-opacity=".55"/><stop offset=".35" stop-color="#302a20" stop-opacity=".20"/>
        <stop offset="1" stop-color="#302a20" stop-opacity="0"/></linearGradient>
      <linearGradient id="sv-recess-sides">
        <stop stop-color="#302a20" stop-opacity=".42"/><stop offset=".035" stop-color="#302a20" stop-opacity="0"/>
        <stop offset=".975" stop-color="#302a20" stop-opacity="0"/><stop offset="1" stop-color="#302a20" stop-opacity=".20"/></linearGradient>
      <linearGradient id="sv-mirror-metal" x2="0" y2="1">
        <stop stop-color="#a0a39a"/><stop offset=".5" stop-color="#c6c8bd"/><stop offset="1" stop-color="#b0b2a9"/></linearGradient>
    </defs></svg>
    <section class="sv-card sv-card--cpu">${screws}
      <div class="sv-head"><span class="sv-plate">ЦП</span><span class="sv-name" data-name="cpu">—</span>${lampPair("cpu", "ЦП")}</div>
      ${meterRow("cpu")}
      <div class="sv-cores" data-cores></div>
    </section>
    <section class="sv-card sv-card--gpu">${screws}
      <div class="sv-head"><span class="sv-plate">ГП</span><span class="sv-name" data-name="gpu">—</span>${lampPair("gpu", "ГП")}</div>
      ${meterRow("gpu")}
      <div class="sv-memblock">
        <div class="sv-sect"><b>ОЗУ</b> память
          <span class="sv-edge__v sv-ram-speed" title="Скорость передачи данных DDR. За такт память выполняет две передачи.">
            <span class="sv-cap">Скорость ОЗУ</span>${ind("ram_speed", 5, 0, "sv-slot--sm")}<span class="sv-unit">МТ/с</span>
          </span></div>
        <div class="sv-mems" data-mems></div>
        <div class="sv-dimms" data-dimms></div>
      </div>
      <div class="sv-sect"><b>МП</b> плата и охлаждение</div>
      <div class="sv-board">
        <div class="sv-board__module">
          <div class="sv-mbrow"><span class="sv-plate">Плата</span>${mbItem("chipset", "Чипсет", "°C", 3)}${mbItem("sys", "Плата", "°C", 3)}${mbItem("soc", "Напряжение SoC", "В", 1, 3)}</div>
          <div class="sv-mbrow"><span class="sv-plate">Охлаждение</span>${mbItem("pump", "Помпа", "об/мин", 4)}${mbItem("fans", "Вент. корпуса", "об/мин", 4)}${mbItem("fan", "Вент. ГП", "об/мин", 4)}</div>
          <div class="sv-mbrow"><span class="sv-plate">Шина PCIe</span>${mbItem("bus", "Загрузка", "%", 3)}${mbItem("pcie", "Скорость", "ГТ/с", 2, 1)}</div>
        </div>
      </div>
    </section>
    <div class="sv-mini">
      <section class="sv-card sv-card--drives">${screws}
        <div class="sv-head"><span class="sv-plate">Накопители</span>${lampPair("drives", "Накопитель")}</div>
        <div class="sv-drives" data-drives></div>
      </section>
      <section class="sv-card sv-card--net">${screws}
        <div class="sv-head"><span class="sv-plate">Сеть</span><span class="sv-name" data-name="net">—</span></div>
        <div class="sv-recs sv-recs--2">${recHtml("dl", "▼ Приём", "Мбит/с", 4, true)}${recHtml("up", "▲ Передача", "Мбит/с", 4, true)}</div>
      </section>
      <section class="sv-card sv-card--fps">${screws}
        <div class="sv-head"><span class="sv-plate">Кадры</span><span class="sv-name" data-name="fps">—</span><span class="sv-lamps">${lampHtml("fps", "green", "Игра", "Игра идёт: RTSS отдаёт кадры")}</span></div>
        <div class="sv-fps">
          <div class="sv-readout"><span class="sv-cap">кадр/с</span>${ind("fps", 3, 0, "sv-slot--xl")}</div>
          <div class="sv-fps__info">
            <div><span class="sv-cap">время кадра</span>${ind("ft", 2, 1)}<span class="sv-unit">мс</span></div>
            <div><span class="sv-cap">1% худших</span>${ind("low", 3)}<span class="sv-unit">к/с</span></div>
          </div>
        </div>
        <div class="sv-rec__win sv-rec__win--fps"><canvas data-canvas="fps"></canvas></div>
      </section>
    </div>`;
    hud.insertBefore(root, hud.querySelector(".hud__foot"));
    // .sv — обёртка без своей коробки: карточки встают прямо в сетку .hud

    S.g = {
      cpu_temp: roundGauge($('[data-gauge="cpu_temp"]'), { id: "cpu_temp", red: 90 }),
      gpu_temp: roundGauge($('[data-gauge="gpu_temp"]'), { id: "gpu_temp", red: 85 }),
      cpu_load: panelMeter($('[data-gauge="cpu_load"]'), { unit: "%" }),
      gpu_load: panelMeter($('[data-gauge="gpu_load"]'), { unit: "%" }),
      cpu_power: panelMeter($('[data-gauge="cpu_power"]'), { unit: "Вт", max: 200, red: 0.85, grow: true }),
      gpu_power: panelMeter($('[data-gauge="gpu_power"]'), { unit: "Вт", max: 400, red: 0.85, grow: true }),
    };
    root.querySelectorAll("[data-ind]").forEach(mount);
    built = true;
  }

  /* ── ядра: профильные приборы по группам (ККД) ─────────── */
  const CORE_HOT = 80;
  const TEMP_RED_SHARE = 0.125;
  // цифры шкалы нагрузки — слева от каждой шкалы, на щите
  const EDGE_NUMS = [100, 50, 0].map((v) => `<b style="bottom:calc(4px + ${v / 100} * (100% - 8px))">${v}</b>`).join("");

  // Разделяем диапазоны по целым штрихам. На самом пороге зажигается первый красный.
  const SEG_PITCH = 4;
  function segFill(bar, value, min = 0, max = 100, red = 90, redShare = 0.10) {
    const vertical = bar.classList.contains("sv-vbar");
    const length = vertical ? bar.clientHeight - 6 : bar.clientWidth;
    const count = Math.floor(length / SEG_PITCH);
    if (count < 1) return;
    const reading = Math.max(min, Math.min(max, value ?? min));
    const redCount = Math.max(1, Math.round(count * redShare));
    const normalCount = count - redCount;
    const lit = reading < red
      ? Math.round(normalCount * (reading - min) / (red - min))
      : normalCount + 1 + Math.round((redCount - 1) * (reading - red) / (max - red));
    const ink = bar.firstElementChild;
    ink.style.setProperty("--red-start", `${normalCount * SEG_PITCH}px`);
    ink.style[vertical ? "height" : "width"] = `${lit * SEG_PITCH}px`;
  }
  function renderCores(cores, groups, m) {
    const host = $("[data-cores]");
    if (!cores || !cores.length) { host.hidden = true; return; }
    host.hidden = false;
    if (!groups || !groups.length) groups = [{ name: "Ядра", tag: null, cores: cores.map((c) => c.id) }];
    // группа больше 12 ядер (один общий кристалл) — на две строки
    groups = groups.flatMap((g) => {
      if (g.cores.length <= 12) return [g];
      const half = Math.ceil(g.cores.length / 2);
      return [{ ...g, cores: g.cores.slice(0, half) }, { ...g, name: "", tag: null, vcache: false, temp_key: null, cores: g.cores.slice(half) }];
    });
    const layout = groups.map((g) => `${g.name}:${g.temp_key || ""}:${!!g.vcache}:${g.cores.join(",")}`).join("|");
    if (host.dataset.layout !== layout) {
      host.dataset.layout = layout;
      host.innerHTML = `<div class="sv-cores__row">` + groups.map((g) => {
        const name = String(g.name).replace(/^CCD/, "ККД");
        const tag = g.vcache ? '<span class="sv-plate sv-plate--sm">3D-кэш</span>' : "";
        const temp = g.temp_key ? `<span class="sv-ccd__t sv-edge__v" title="Температура чиплета">${ind(`core_group_${g.temp_key}`, 3, 0, "sv-slot--core")}<span class="sv-unit">°C</span></span>` : "";
        const ids = g.cores;
        return `<div class="sv-ccd"><div class="sv-sect">${name ? `<b>${name}</b>` : ""}${tag}<span>ядра ${ids[0] + 1}–${ids[ids.length - 1] + 1}</span>
            <span class="sv-cores__legend">Нагрузка, %</span>${temp}</div>
          <div class="sv-strip">${ids.map((id) => `<div class="sv-edge" data-core="${id}">
            <span class="sv-edge__n">Я${id + 1}</span>
            <div class="sv-edge__body">
              <div class="sv-edge__pair"><div class="sv-edge__face"><div class="sv-edge__nums">${EDGE_NUMS}</div><i class="sv-edge__ptr"></i></div><div class="sv-vbar"><i></i></div></div>
              <span class="sv-edge__v">${ind(`core_f_${id}`, 1, 2, "sv-slot--core")}<span class="sv-unit">ГГц</span></span>
              <span class="sv-edge__v">${ind(`core_t_${id}`, 2, 1, "sv-slot--core sv-slot--compact-temp")}<span class="sv-unit">°C</span></span></div></div>`).join("")}</div></div>`;
      }).join("") + `</div>`;
      host.title = "Шкала с красной стрелкой — нагрузка ядра, %; светящийся столбик — температура 30–100 °C";
      host.classList.toggle("sv-cores--one", groups.length === 1);
      [...inds.keys()].filter((k) => k.startsWith("core_")).forEach((k) => inds.delete(k));
      host.querySelectorAll("[data-ind]").forEach(mount);
    }
    for (const c of cores) {
      const el = host.querySelector(`[data-core="${c.id}"]`);
      if (!el) continue;
      el.classList.toggle("sv-edge--sleep", !!c.sleep);
      const load = c.sleep ? 0 : c.load;
      const pointer = el.querySelector(".sv-edge__ptr");
      pointer.hidden = load == null;
      if (load != null) pointer.style.bottom = `calc(4px + ${(Math.max(0, Math.min(100, load)) / 100).toFixed(3)} * (100% - 8px))`;
      setInd(`core_f_${c.id}`, c.sleep || c.clock == null ? null : c.clock / 1000);
      const t = c.temp != null ? Number(c.temp) : null;
      setInd(`core_t_${c.id}`, t);                   // с десятыми: окошко той же ширины, что у частоты
      const tslot = el.querySelector(`[data-ind="core_t_${c.id}"]`);
      if (tslot) tslot.classList.toggle("sv-slot--hot", t != null && t >= CORE_HOT);
      segFill(el.querySelector(".sv-vbar"), t, 30, 100, CORE_HOT, TEMP_RED_SHARE);
      const loadText = load == null ? "нет данных о нагрузке" : `нагрузка ${Math.round(load)} %`;
      el.title = `Ядро ${c.id + 1}: ${c.sleep ? "спит" : loadText}${c.temp != null ? `, ${Math.round(c.temp)} °C` : ""}`;
    }
    for (const g of groups) {
      if (g.temp_key) setInd(`core_group_${g.temp_key}`, num(m[g.temp_key]));
    }
  }

  /* Память — как накопители: плоская газоразрядная шкала с рисками 0…100, справа
     процент, сколько занято (объём — выбит на щите) и одно дополнительное значение:
     у видеопамяти — нагрузка контроллера, у ОЗУ — сколько свободно. Строки собираются
     по данным: у ОЗУ от 100 ГБ окошку «занято» нужен третий разряд. */
  const memTotals = new Map();
  function renderMem(rows) {
    const host = $("[data-mems]");
    // used + available приходит из двух округлённых показаний и может плавать на 0,1 ГБ.
    // Это не изменение установленной памяти: запоминаем первый корректный итог до перезапуска.
    for (const r of rows) if (r.total != null && !memTotals.has(r.id)) memTotals.set(r.id, r.total);
    // В ключе только форма строки. Текущие показания не должны пересоздавать весь блок памяти.
    const layout = rows.map((r) =>
      `${r.id}:${r.digits}:${r.extraDigits}:${r.extraFrac}:${r.extraLabel}:${r.extraUnit}`).join("|");
    if (host.dataset.layout !== layout) {
      host.dataset.layout = layout;
      [...inds.keys()].filter((k) => k.startsWith("mem_")).forEach((k) => inds.delete(k));
      host.innerHTML = rows.map((r) => `<div class="sv-memrow">
          <span class="sv-plate sv-plate--sm">${r.plate}</span>
          <div class="sv-memrow__bar"><div class="sv-bar2"><div class="sv-seg sv-seg--mem"><i></i></div></div>
            <div class="sv-ticks"></div><div class="sv-ticknums"><span>0</span><span>25</span><span>50</span><span>75</span><span>100</span></div></div>
          <span class="sv-edge__v">${ind(`mem_p_${r.id}`, 3)}<span class="sv-unit">%</span></span>
          <span class="sv-edge__v">${ind(`mem_u_${r.id}`, r.digits, 1)}<span class="sv-unit" data-mem-total="${r.id}"></span></span>
          <span class="sv-edge__v"><span class="sv-cap">${r.extraLabel}</span>${ind(`mem_x_${r.id}`, r.extraDigits, r.extraFrac)}<span class="sv-unit">${r.extraUnit}</span></span>
        </div>`).join("");
      host.querySelectorAll("[data-ind]").forEach(mount);
    }
    for (const r of rows) {
      const row = host.querySelector(`[data-ind="mem_p_${r.id}"]`)?.closest(".sv-memrow");
      if (row) segFill(row.querySelector(".sv-seg"), r.pct);
      const total = memTotals.get(r.id);
      setText(host.querySelector(`[data-mem-total="${r.id}"]`),
        `из ${total != null ? comma(total.toFixed(1)) : "--"} ГБ`);
      setInd(`mem_p_${r.id}`, r.pct != null ? Math.round(r.pct) : null);
      setInd(`mem_u_${r.id}`, r.used);
      setInd(`mem_x_${r.id}`, r.extra);
    }
  }

  /* У каждой планки своё табло справа от шкалы. Максимум в заголовке общий для всех слотов. */
  const DIMM_LO = 20, DIMM_HOT = 65, DIMM_HI = 80;
  const dimmTicks = [];
  for (let t = DIMM_LO; t <= DIMM_HI; t += 5) {
    const pos = t <= DIMM_HOT
      ? (1 - TEMP_RED_SHARE) * (t - DIMM_LO) / (DIMM_HOT - DIMM_LO)
      : 1 - TEMP_RED_SHARE + TEMP_RED_SHARE * (t - DIMM_HOT) / (DIMM_HI - DIMM_HOT);
    const label = (t - DIMM_LO) % 15 === 0 ? t : "";
    dimmTicks.push(`<span style="left:${pos * 100}%">${label}</span>`);
  }
  let dimmMax = null;
  function renderDimms(dimms) {
    const host = $("[data-dimms]");
    const list = dimms.filter((d) => d.temp != null);
    const layout = list.map((d) => d.slot).join(",");
    if (host.dataset.layout !== layout) {
      host.dataset.layout = layout;
      [...inds.keys()].filter((k) => k.startsWith("dimm")).forEach((k) => inds.delete(k));
      const line = (d) => `<div class="sv-dimmline"><span class="sv-cap">DIMM${d.slot}</span>
          <div class="sv-bar2"><div class="sv-seg sv-seg--dimm" data-dimmbar="${d.slot}"><i></i></div></div>
          <span class="sv-edge__v">${ind(`dimm${d.slot}`, 2, 1, "sv-slot--sm sv-slot--compact-temp")}<span class="sv-unit">°C</span></span></div>`;
      host.innerHTML = list.length ? `<div class="sv-dimmhead">
          <span class="sv-plate sv-plate--sm">Планки</span>
          <span class="sv-edge__v"><span class="sv-cap">Макс. с запуска</span>${ind("dimm_max", 2, 1, "sv-slot--sm sv-slot--compact-temp")}<span class="sv-unit">°C</span></span>
        </div>${list.map(line).join("")}
        <div class="sv-dimmscale"><div>${dimmTicks.join("")}</div></div>` : "";
      host.querySelectorAll("[data-ind]").forEach(mount);
    }
    for (const d of list) {
      setInd(`dimm${d.slot}`, Number(d.temp));
      segFill(host.querySelector(`[data-dimmbar="${d.slot}"]`), d.temp, DIMM_LO, DIMM_HI, DIMM_HOT, TEMP_RED_SHARE);
      dimmMax = dimmMax == null ? Number(d.temp) : Math.max(dimmMax, Number(d.temp));
    }
    setInd("dimm_max", list.length ? dimmMax : null);
  }


  /* Накопители. Шкала — плоский газоразрядный индикатор (как ИН-26): заполненность диска.
     Свечение — отдельными штрихами, погашенные штрихи видны тускло. Меняющиеся числа —
     индикаторами (как «Цифры»), объём диска не меняется — он выбит на щите. */
  function renderDrives(drives) {
    const host = $("[data-drives]");
    const list = drives || [];
    const big = (d) => (d.total_gb || 0) >= 10000;          // от 10 ТБ — в терабайтах
    const layout = list.map((d) => `${d.kind} ${d.letter} ${d.name} ${big(d)} ${Math.round(d.total_gb || 0)}`).join("|");
    if (host.dataset.layout !== layout) {
      host.dataset.layout = layout;
      [...inds.keys()].filter((k) => k.startsWith("drv_")).forEach((k) => inds.delete(k));
      host.innerHTML = list.length ? list.map((d) => {
        const total = d.total_gb ? (big(d) ? `${comma((d.total_gb / 1024).toFixed(1))} ТБ` : `${Math.round(d.total_gb)} ГБ`) : "";
        return `<div class="sv-drive" data-letter="${d.letter}">
            <span class="sv-drive__plate"><span class="sv-drive__l">${d.letter}</span><span class="sv-drive__k">${d.kind === "HDD" ? "ЖМД" : d.kind === "NVMe" ? "NVMe" : "ТТН"}</span><span class="sv-drive__model"></span></span>
          <div class="sv-bar2" title="Заполненность диска"><div class="sv-seg"><i></i></div></div>
          <span class="sv-drive__v">${ind(`drv_p_${d.letter}`, 3, 0, "sv-slot--xs")}<span class="sv-unit">%</span></span>
          <span class="sv-drive__v">${ind(`drv_u_${d.letter}`, big(d) ? 2 : 4, big(d) ? 1 : 0, "sv-slot--xs")}<span class="sv-drive__tot">из ${total}</span></span>
          <span class="sv-drive__v">${ind(`drv_t_${d.letter}`, 3, 0, "sv-slot--xs")}<span class="sv-unit">°C</span></span></div>`;
      }).join("") +
        `<div class="sv-drive sv-drive--rw"><span class="sv-cap">Чтение</span>${ind("rw_r", 4, 0, "sv-slot--xs")}
          <span class="sv-cap">Запись</span>${ind("rw_w", 4, 0, "sv-slot--xs")}<span class="sv-unit">МБ/с</span></div>`
        : '<div class="sv-cap">нет данных</div>';
        host.querySelectorAll(".sv-drive__plate").forEach((plate, i) => {
          const d = list[i];
          plate.querySelector(".sv-drive__model").textContent = d.name || "";
          plate.title = [d.letter, d.kind, d.name].filter(Boolean).join(" · ");
        });
      host.classList.toggle("sv-drives--dense", list.length > 3);
      host.querySelectorAll("[data-ind]").forEach(mount);
    }
    let hot = 0, r = 0, w = 0;
    for (const d of list) {
      const row = host.querySelector(`[data-letter="${d.letter}"]`);
      if (!row) continue;
      const p = d.used_pct != null ? Math.max(0, Math.min(100, d.used_pct)) : null;
      segFill(row.querySelector(".sv-seg"), p);
      const t = d.temp != null ? Math.round(d.temp) : null;
      const [amber, red] = d.kind === "HDD" ? [45, 55] : [60, 75];
      const severity = level(d.temp, [amber, red]);
      hot = Math.max(hot, severity);
      markCritical(`drv_t_${d.letter}`, severity);
      setInd(`drv_p_${d.letter}`, p != null ? Math.round(p) : null);
      setInd(`drv_u_${d.letter}`, d.used_gb == null ? null : big(d) ? d.used_gb / 1024 : Math.round(d.used_gb));
      setInd(`drv_t_${d.letter}`, t);
      r += d.read_mbs || 0; w += d.write_mbs || 0;
    }
    setInd("rw_r", list.length ? Math.round(r) : null);
    setInd("rw_w", list.length ? Math.round(w) : null);
    lamp("drives", hot);
  }


  /* пара лампочек: level 0 — обе погашены, 1 — горит жёлтая «Внимание»,
     2 — горит и жёлтая, и мигает красная «Перегрев» */
  function lamp(id, level) {
    const lv = opts.lamps ? level : 0;
    const warn = $(`[data-lamp="${id}-warn"]`), crit = $(`[data-lamp="${id}-crit"]`);
    if (warn) warn.dataset.on = lv >= 1 ? "1" : "0";
    if (crit) crit.dataset.on = lv >= 2 ? "2" : "0";
  }

  const level = (v, [a, r]) => (v == null ? 0 : v >= r ? 2 : v >= a ? 1 : 0);
  function markCritical(id, severity) {
    inds.get(id)?.slot.classList.toggle("sv-slot--critical", severity === 2);
  }

  function setRec(id, hist, cfg, value, sub) {
    const box = $(`[data-rec="${id}"]`);
    if (!box) return;
    record(box.querySelector("canvas"), hist, cfg);
    setInd(id, value);
    if (sub !== undefined) setText($(`[data-sub="${id}"]`), sub || " ");
  }


  /* ── главный рендер ────────────────────────────────────── */
  function render(snap) {
    if (!built) build();
    tick++;
    lastSnap = performance.now();
    const m = snap.metrics || {};
    const clean = (s) => (s || "").replace(/^.*?\[#\d+\]:\s*/, "").split(":")[0].trim();
    setText($('[data-name="cpu"]'), clean(m.cpu_temp?.sensor || m.cpu_load?.sensor) || "—");
    setText($('[data-name="gpu"]'), clean(m.gpu_temp?.sensor || m.gpu_load?.sensor) || "—");

    const cpuT = num(m.cpu_temp), gpuT = num(m.gpu_temp);
    S.g.cpu_temp.set(cpuT); S.g.gpu_temp.set(gpuT);
    S.g.cpu_load.set(num(m.cpu_load)); S.g.gpu_load.set(num(m.gpu_load));
    S.g.cpu_power.set(num(m.cpu_power)); S.g.gpu_power.set(num(m.gpu_power));
    const round = (v) => (v == null ? null : Math.round(v));
    setInd("cpu_clock", round(num(m.cpu_clock)));
    setInd("vrm_temp", num(m.vrm_temp));
    setInd("gpu_clock", round(num(m.gpu_clock)));
    const hs = num(m.gpu_hotspot);
    setInd("gpu_hotspot", hs);
    $('[data-ind="gpu_hotspot"]').closest(".sv-readout").title = hs != null && gpuT != null ? `на ${Math.round(hs - gpuT)} °C горячее ГП` : "Горячая точка ГП (Hot Spot)";
    const cpuLevel = level(cpuT, LAMP.cpu), gpuLevel = level(gpuT, LAMP.gpu), hsLevel = level(hs, LAMP.hotspot);
    markCritical("cpu_temp", cpuLevel);
    markCritical("gpu_temp", gpuLevel);
    markCritical("gpu_hotspot", hsLevel);
    lamp("cpu", cpuLevel);
    lamp("gpu", Math.max(gpuLevel, hsLevel));

    renderCores(snap.cores || [], snap.core_groups, m);

    // Плата, охлаждение и шина. Отсутствующий датчик даёт прочерк, остановленный вентилятор — ноль.
    setInd("mb_chipset", round(num(m.chipset_temp)));
    setInd("mb_sys", round(num(m.mobo_temp)));
    setInd("mb_soc", num(m.soc_volt));
    const fans = [m.fan_sys1, m.fan_sys2, m.fan_sys3].map(num).filter((v) => v != null);
    const gfans = snap.gpu_fans || [];
    setInd("mb_pump", round(num(m.pump_rpm)));
    setInd("mb_fans", fans.length ? Math.round(Math.max(...fans)) : null);
    setInd("mb_fan", gfans.length ? Math.max(...gfans) : round(num(m.gpu_fan)));
    setInd("mb_bus", round(num(m.bus_load)));
    setInd("mb_pcie", num(m.pcie_speed));
    $('[data-mbi="fans"]').title = fans.length ? `вентиляторы корпуса: ${fans.map(Math.round).join(", ")} об/мин` : "";
    $('[data-mbi="fan"]').title = gfans.length ? `вентиляторы видеокарты: ${gfans.join(", ")} об/мин` : "";

    // память
    setInd("ram_speed", num(m.ram_speed));
    const vramUsed = num(m.vram_used), vramTotal = Number(snap.vram_total_gb) || null;
    const vramPct = vramUsed != null && vramTotal ? (vramUsed / vramTotal) * 100 : num(m.vram_load);
    const ramUsed = num(m.ram_used), ramAvail = num(m.ram_avail);
    const ramTotal = ramUsed != null && ramAvail != null ? ramUsed + ramAvail : null;
    const ramPct = num(m.ram_load) ?? (ramTotal ? (ramUsed / ramTotal) * 100 : null);
    const ctrl = num(m.vram_ctrl_load);
    const dig = (total) => (total != null && total >= 99.95 ? 3 : 2);
    renderMem([
      { id: "vram", plate: "Видео", pct: vramPct, used: vramUsed, total: vramTotal, digits: dig(vramTotal),
        extraLabel: "контр.", extra: ctrl != null ? Math.round(ctrl) : null, extraDigits: 3, extraFrac: 0, extraUnit: "%" },
      { id: "ram", plate: "ОЗУ", pct: ramPct, used: ramUsed, total: ramTotal != null ? Math.round(ramTotal * 10) / 10 : null, digits: dig(ramTotal),
        extraLabel: "своб.", extra: ramAvail, extraDigits: dig(ramTotal), extraFrac: 1, extraUnit: "ГБ" },
    ]);
    renderDimms(snap.dimms || []);

    // сеть
    const net = snap.network;
    const parts = ((net && net.name) || "").split(" - ");
    setText($('[data-name="net"]'), net ? parts[parts.length - 1] || net.name : "нет активного адаптера");
    const dl = (net && net.dl_history) || [], up = (net && net.up_history) || [];
    const top = Math.max(10, ...dl, ...up);
    const mx = (h) => (h.length ? `макс ${Math.round(Math.max(...h))}` : "");
    setRec("dl", dl, { len: 60, lo: 0, hi: top }, net ? Math.round(net.dl_mbps) : null, mx(dl));
    setRec("up", up, { len: 60, lo: 0, hi: top }, net ? Math.round(net.up_mbps) : null, mx(up));

    // кадры
    const f = snap.fps;
    const card = $(".sv-card--fps");
    const live = f && f.fps;
    const fallback = !live && num(m.fps) > 0 ? num(m.fps) : null;
    card.classList.toggle("sv-card--idle", !live && fallback == null);
    setInd("fps", live ? Math.round(f.fps) : fallback != null ? Math.round(fallback) : null);
    setInd("ft", live && f.frametime_ms != null ? Number(f.frametime_ms) : null);
    setInd("low", live && f.low1_fps != null ? Math.round(f.low1_fps) : null);
    setText($('[data-name="fps"]'), live ? f.app_name : fallback != null ? "" : snap.rtss_running ? "нет активной игры" : "RTSS не запущен");
    $('[data-lamp="fps"]').dataset.on = live || fallback != null ? "1" : "0";
    const fpsHist = live && f.history ? f.history.map((ft) => (ft > 0 ? 1000 / ft : null)) : [];
    // Без активной игры бумага и луч стоят: пустой FPS-самописец ничего не записывает.
    record($('[data-canvas="fps"]'), fpsHist, { len: 60, minSpan: 30, smooth: 1 }, !!live);

    renderDrives(snap.drives);
  }

  const frameOptions = [["recessed", "Утопленное окно"], ["metal", "Накладная рамка"]];
  window.HudThemes.register({
    id: "soviet",
    exclusiveRender: true,
    name: "Приборная панель",
    description: "Щит со стрелочными приборами, цифровыми табло и лампами перегрева. Графики на ленте самописца или экране осциллографа.",
    preview: "themes/previews/soviet.jpg",
    defaults: { case: "modules", digits: "drum", large_frame: "metal", small_frame: "recessed", segment_color: "amber",
      segment_custom: "#a6bccb", segment_glass: "smoked",
      core_layout: "cassette", overshoot: true, rec: "paper", rec_frame: true, paper: "bright", ink: "violet", lamps: true },
    sections: [
      { title: "Корпус", items: [
        { key: "case", type: "choice", options: [
          ["modules", "Светлый", "#b8b4a9"],
          ["black-gloss", "Гладкая чёрная эмаль", "#0e0e0e"],
          ["black", "Порошковая сталь", "#171715"]],
          hint: "Светлые модули в графитовой раме, гладкая чёрная поверхность или сталь с мелкозернистым покрытием." },
      ] },
      { title: "Цифры", items: [
        { key: "digits", type: "choice", options: [
          ["drum", "Барабан"], ["light", "Светлый барабан"], ["nixie", "Газоразрядные лампы"], ["vfd", "Люминесцентные"]],
          hint: "барабан — как у счётчиков, лампы — как ИН-14, люминесцентные — как в часах «Электроника»" },
        { key: "large_frame", type: "choice", label: "Крупные табло", options: frameOptions },
        { key: "small_frame", type: "choice", label: "Малые табло", options: frameOptions },
      ] },
      { title: "Приборы", items: [
        { key: "segment_color", type: "choice", label: "Цвет сегментных шкал", vertical: true, options: [
          ["amber", "Янтарный", "#ff9a38"], ["turquoise", "Бирюзовый", "#4fe6c6"],
          ["white", "Белый", "#e9e7df"], ["blue", "Голубой", "#79c5ff"], ["custom", "Свой цвет", "var(--sv-segment-custom)"]],
          hint: "шкалы ядер, памяти и накопителей. При высоких значениях загораются красные сегменты" },
        { key: "segment_custom", type: "color", inline: true, showIf: ["segment_color", "custom"] },
        { key: "segment_glass", type: "choice", label: "Стекло сегментных шкал",
          options: [["smoked", "Дымчатое"], ["clear", "Прозрачное"]] },
        { key: "core_layout", type: "choice", label: "Блок ядер", options: [
          ["cassette", "Кассета"], ["separate", "Отдельные приборы"]] },
        { key: "overshoot", type: "toggle", label: "Стрелки с перелётом",
          hint: "стрелка проскакивает значение и возвращается, как у настоящего прибора" },
        { key: "lamps", type: "toggle", label: "Лампочки перегрева",
          hint: "жёлтая «Внимание» с 80 °C, красная «Перегрев» мигает с 90 °C (у ГП — с 88 °C или горячая точка с 100 °C)" },
      ] },
      { title: "Самописцы", items: [
        { key: "rec", type: "choice", label: "Вид", options: [["paper", "Ленточный самописец"], ["scope", "Осциллограф"]],
          hint: "самописец пишет чернилами по бумажной ленте, осциллограф рисует светящимся лучом по экрану трубки" },
        { key: "rec_frame", type: "toggle", label: "Накладная рамка" },
        { key: "paper", type: "choice", label: "Яркость", options: [["bright", "Светлая"], ["dim", "Тусклая"]],
          hint: "тусклая лента или приглушённый луч не так бросаются в глаза в темноте" },
        { key: "ink", type: "choice", label: "Чернила", vertical: false, hint: "только у самописца: осциллограф светится в цвет цифр — бирюзой у люминесцентных, оранжевым у остальных", options: [
          ["violet", "", INKS.violet], ["red", "", INKS.red], ["green", "", INKS.green], ["blue", "", INKS.blue]] },
      ] },
    ],

    start() {
      window.HudBoot.skip();          // заставки-«взлома» здесь нет
    },

    apply(settings) {
      const restyle = built && settings.digits !== opts.digits;
      opts = { ...opts, ...settings };
      if (restyle) remountAll();
      const html = document.documentElement;
      html.dataset.svCase = settings.case;
      html.dataset.svDigits = settings.digits;
      html.toggleAttribute("data-sv-alarms", settings.lamps);
      html.dataset.svSegmentColor = settings.segment_color;
      html.style.setProperty("--sv-segment-custom", settings.segment_custom);
      html.dataset.svLargeFrame = settings.large_frame;
      html.dataset.svSmallFrame = settings.small_frame;
      html.dataset.svSegmentGlass = settings.segment_glass;
      html.dataset.svCores = settings.core_layout;
      html.dataset.svRec = settings.rec;
      html.dataset.svRecFrame = settings.rec_frame;
      if (settings.overshoot) delete html.dataset.svStill; else html.dataset.svStill = "";
      if (built) {
        // лампочки и самописцы перерисуются на следующем снимке, стрелки — сразу
        // самописцы — сразу в новом виде, не дожидаясь снимка
        for (const [canvas, r] of recs) drawRecorder(canvas, r.hist, r.cfg, 0, r.phase);
        if (!opts.lamps) root.querySelectorAll("[data-lamp]").forEach((el) => { if (el.dataset.lamp !== "fps") el.dataset.on = "0"; });
      }
    },

    render,
  });
})();
