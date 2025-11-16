// Simple Tetris implementation for the provided HTML skeleton
// - 10x20 playfield on #board canvas
// - Next and Hold previews, scoring, levels, pause, restart

(() => {
  const boardCanvas = document.getElementById('board');
  const nextCanvas = document.getElementById('next');
  const holdCanvas = document.getElementById('hold');
  const overlayEl = document.getElementById('overlay');
  const scoreEl = document.getElementById('score');
  const levelEl = document.getElementById('level');
  const linesEl = document.getElementById('lines');
  const bestEl = document.getElementById('best');
  const btnPause = document.getElementById('btn-pause');
  const btnRestart = document.getElementById('btn-restart');

  const ctx = boardCanvas.getContext('2d');
  const nextCtx = nextCanvas.getContext('2d');
  const holdCtx = holdCanvas.getContext('2d');

  // --- Sound System (WebAudio bleeps) ---
  class Sound {
    constructor() {
      this.enabled = false;
      this.ctx = null;
      this.master = null;
      this.volume = 0.07; // overall volume
      this.unlocked = false;
    }
    unlock() {
      if (this.unlocked) return;
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        this.ctx = new Ctx();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.ctx.destination);
        this.enabled = true;
        this.unlocked = true;
      } catch (e) {
        // ignore if AudioContext unsupported
        this.enabled = false;
      }
    }
    now() { return this.ctx ? this.ctx.currentTime : 0; }
    envGain(startTime, attack=0.005, decay=0.06, sustain=0.0, release=0.02, peak=1.0) {
      const g = this.ctx.createGain();
      const t = startTime;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + attack);
      g.gain.linearRampToValueAtTime(sustain, t + attack + decay);
      return g;
    }
    tone(freq=440, dur=0.1, type='square', opts={}) {
      if (!this.enabled) return;
      const t0 = this.now();
      const osc = this.ctx.createOscillator();
      const gain = this.envGain(t0, opts.attack||0.005, opts.decay||Math.max(0.03, dur*0.6), opts.sustain||0.0, opts.release||0.02, opts.peak||1.0);
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(t0);
      const t1 = t0 + dur;
      gain.gain.linearRampToValueAtTime(0.0001, t1);
      osc.stop(t1 + 0.02);
    }
    sweep(f0=400, f1=800, dur=0.15, type='sawtooth') {
      if (!this.enabled) return;
      const t0 = this.now();
      const osc = this.ctx.createOscillator();
      const gain = this.envGain(t0, 0.004, Math.max(0.02, dur*0.5), 0.0, 0.03, 1.0);
      osc.type = type;
      osc.frequency.setValueAtTime(f0, t0);
      osc.frequency.linearRampToValueAtTime(f1, t0 + dur);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(t0);
      gain.gain.linearRampToValueAtTime(0.0001, t0 + dur);
      osc.stop(t0 + dur + 0.02);
    }
    rotate() { this.tone(650, 0.06, 'triangle'); }
    dropHard() { this.sweep(350, 900, 0.09, 'square'); }
    lock() { this.tone(220, 0.05, 'square'); }
    hold() { this.tone(330, 0.05, 'triangle'); }
    pause() { this.tone(180, 0.05, 'sine'); }
    level() { this.tone(550, 0.05, 'triangle'); this.tone(720, 0.05, 'triangle', {peak:0.8}); this.tone(900, 0.06, 'triangle', {peak:0.7}); }
    over() { this.sweep(600, 140, 0.5, 'sawtooth'); }
    clear(n=1) {
      const base = 520;
      for (let i=0;i<n;i++) {
        setTimeout(()=> this.tone(base + i*120, 0.07, 'square'), i*55);
      }
    }
  }
  const sound = new Sound();

  // Unlock audio on first user gesture
  const unlockEvents = ['pointerdown','keydown','touchstart'];
  const unlockOnce = (e) => { sound.unlock(); unlockEvents.forEach(ev=>document.removeEventListener(ev, unlockOnce)); };
  unlockEvents.forEach(ev => document.addEventListener(ev, unlockOnce, { passive: true }));

  // Settings
  const COLS = 10;
  const ROWS = 20;
  const TILE = Math.floor(boardCanvas.width / COLS); // 24
  const DROP_SPEEDS = [
    1000, 900, 800, 700, 620, 540, 470, 410, 360, 320,
    285, 255, 230, 205, 185, 170, 155, 140, 130, 120
  ];

  // Colors by type
  const COLORS = {
    I: '#4dd7ff',
    J: '#4c6fff',
    L: '#ff9f3c',
    O: '#f7d64a',
    S: '#65d96e',
    T: '#c77dff',
    Z: '#ff6b6b',
    G: '#3b4356' // ghost
  };

  // Tetromino rotation states (SRS-like center)
  // Each shape is array of rotations; each rotation is array of [x,y]
  const SHAPES = {
    I: [
      [[-1,0],[0,0],[1,0],[2,0]],
      [[1,-1],[1,0],[1,1],[1,2]],
      [[-1,1],[0,1],[1,1],[2,1]],
      [[0,-1],[0,0],[0,1],[0,2]],
    ],
    J: [
      [[-1,-1],[-1,0],[0,0],[1,0]],
      [[0,-1],[1,-1],[0,0],[0,1]],
      [[-1,0],[0,0],[1,0],[1,1]],
      [[0,-1],[0,0],[-1,1],[0,1]],
    ],
    L: [
      [[1,-1],[-1,0],[0,0],[1,0]],
      [[0,-1],[0,0],[0,1],[1,1]],
      [[-1,0],[0,0],[1,0],[-1,1]],
      [[-1,-1],[0,-1],[0,0],[0,1]],
    ],
    O: [
      [[0,-1],[1,-1],[0,0],[1,0]],
      [[0,-1],[1,-1],[0,0],[1,0]],
      [[0,-1],[1,-1],[0,0],[1,0]],
      [[0,-1],[1,-1],[0,0],[1,0]],
    ],
    S: [
      [[0,-1],[1,-1],[-1,0],[0,0]],
      [[0,-1],[0,0],[1,0],[1,1]],
      [[0,0],[1,0],[-1,1],[0,1]],
      [[-1,-1],[-1,0],[0,0],[0,1]],
    ],
    T: [
      [[0,-1],[-1,0],[0,0],[1,0]],
      [[0,-1],[0,0],[1,0],[0,1]],
      [[-1,0],[0,0],[1,0],[0,1]],
      [[0,-1],[-1,0],[0,0],[0,1]],
    ],
    Z: [
      [[-1,-1],[0,-1],[0,0],[1,0]],
      [[1,-1],[0,0],[1,0],[0,1]],
      [[-1,0],[0,0],[0,1],[1,1]],
      [[0,-1],[-1,0],[0,0],[-1,1]],
    ],
  };

  // Wall kick tests (simple tries)
  const KICKS = [
    [0,0], [1,0], [-1,0], [0,-1], [0,1], [2,0], [-2,0]
  ];

  // Game state
  const state = {
    grid: createGrid(COLS, ROWS),
    curr: null, // {type, x, y, r}
    hold: null,
    canHold: true,
    bag: [],
    next: [],
    score: 0,
    lines: 0,
    level: 0,
    best: Number(localStorage.getItem('tetris_best') || 0),
    over: false,
    paused: false,
    lastTime: 0,
    acc: 0,
    timeElapsed: 0, // ms while actively playing
    lastEffectiveLevel: 0,
  };

  bestEl.textContent = state.best;

  function createGrid(w, h) {
    return Array.from({ length: h }, () => Array(w).fill(null));
  }

  function newPiece(type) {
    return { type, x: 5, y: 1, r: 0 };
  }

  function refillBag() {
    const bag = ['I','J','L','O','S','T','Z'];
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    state.bag.push(...bag);
  }

  function ensureNext(n=5) {
    while (state.next.length < n) {
      if (state.bag.length === 0) refillBag();
      state.next.push(state.bag.shift());
    }
  }

  function spawn() {
    ensureNext();
    const t = state.next.shift();
    state.curr = newPiece(t);
    state.canHold = true;
    // spawn y so piece is above visible a bit
    state.curr.y = 1;
    if (!valid(state.curr)) {
      state.over = true;
      showOverlay('Game Over');
      sound.over();
    }
  }

  function shapeBlocks(p = state.curr) {
    const rot = SHAPES[p.type][p.r % 4];
    return rot.map(([dx,dy]) => ({ x: p.x + dx, y: p.y + dy }));
  }

  function valid(p) {
    return shapeBlocks(p).every(({x,y}) =>
      x >= 0 && x < COLS && y >= 0 && y < ROWS && !state.grid[y][x]
    );
  }

  function move(dx, dy) {
    if (!state.curr || state.over || state.paused) return false;
    const p = { ...state.curr, x: state.curr.x + dx, y: state.curr.y + dy };
    if (valid(p)) { state.curr = p; return true; }
    return false;
  }

  function rotate(dir) {
    if (!state.curr || state.over || state.paused) return false;
    const nextR = (state.curr.r + (dir > 0 ? 1 : 3)) % 4;
    for (const [kx, ky] of KICKS) {
      const p = { ...state.curr, r: nextR, x: state.curr.x + kx, y: state.curr.y + ky };
      if (valid(p)) { state.curr = p; sound.rotate(); return true; }
    }
    return false;
  }

  function hardDrop() {
    if (!state.curr || state.over || state.paused) return;
    let d = 0;
    while (move(0, 1)) d++;
    state.score += d * 2;
    if (d > 0) sound.dropHard();
    lock();
  }

  function softDrop() {
    if (move(0,1)) {
      state.score += 1; // soft drop points
      return true;
    }
    return false;
  }

  function hold() {
    if (!state.canHold || state.over || state.paused) return;
    const currentType = state.curr.type;
    if (state.hold) {
      state.curr = newPiece(state.hold);
      state.curr.y = 1;
      state.hold = currentType;
    } else {
      state.hold = currentType;
      spawn();
    }
    state.canHold = false;
    sound.hold();
  }

  function lock() {
    // merge current into grid
    for (const {x,y} of shapeBlocks()) {
      if (y >= 0 && y < ROWS && x >= 0 && x < COLS) {
        state.grid[y][x] = state.curr.type;
      }
    }
    // clear lines
    const cleared = sweep();
    if (cleared > 0) {
      const base = [0, 100, 300, 500, 800][cleared] || 0;
      state.score += base * (state.level + 1);
      state.lines += cleared;
      state.level = Math.floor(state.lines / 10);
      sound.clear(cleared);
    }
    sound.lock();
    spawn();
  }

  function sweep() {
    let lines = 0;
    for (let y = ROWS - 1; y >= 0; y--) {
      if (state.grid[y].every(Boolean)) {
        state.grid.splice(y, 1);
        state.grid.unshift(Array(COLS).fill(null));
        lines++;
        y++; // re-check same row index
      }
    }
    return lines;
  }

  function getTimeLevel() {
    // Every 30s, increase difficulty by 1 level (time-based)
    return Math.floor(state.timeElapsed / 30000);
  }
  function getEffectiveLevel() {
    return Math.max(state.level, getTimeLevel());
  }
  function getDropInterval() {
    const eff = Math.min(getEffectiveLevel(), DROP_SPEEDS.length - 1);
    return DROP_SPEEDS[eff];
  }

  function togglePause() {
    if (state.over) return;
    state.paused = !state.paused;
    if (state.paused) {
      showOverlay('Paused');
      sound.pause();
    } else {
      hideOverlay();
    }
  }

  function restart() {
    Object.assign(state, {
      grid: createGrid(COLS, ROWS),
      curr: null,
      hold: null,
      canHold: true,
      bag: [],
      next: [],
      score: 0,
      lines: 0,
      level: 0,
      over: false,
      paused: false,
      lastTime: (typeof performance !== 'undefined' ? performance.now() : 0),
      acc: 0,
      timeElapsed: 0,
      lastEffectiveLevel: 0,
      best: state.best,
    });
    hideOverlay();
    spawn();
    // Immediate render so UI reflects cleared state without waiting a frame
    render();
  }

  function showOverlay(text) {
    overlayEl.textContent = text;
    overlayEl.classList.remove('hidden');
  }
  function hideOverlay() {
    overlayEl.textContent = '';
    overlayEl.classList.add('hidden');
  }

  // Rendering
  function clear(ctx, w, h) {
    ctx.clearRect(0, 0, w, h);
  }

  function drawTile(ctx, x, y, color, size=TILE) {
    const px = x * size;
    const py = y * size;
    // base
    ctx.fillStyle = color;
    ctx.fillRect(px+1, py+1, size-2, size-2);
    // bevel
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.strokeRect(px+0.5, py+0.5, size-1, size-1);
  }

  function drawBoard() {
    clear(ctx, boardCanvas.width, boardCanvas.height);
    // settled blocks
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const t = state.grid[y][x];
        if (t) drawTile(ctx, x, y, COLORS[t]);
      }
    }
    if (state.curr) {
      // ghost
      const ghost = { ...state.curr };
      while (valid({ ...ghost, y: ghost.y + 1 })) ghost.y++;
      for (const {x,y} of shapeBlocks(ghost)) {
        drawTile(ctx, x, y, COLORS.G);
      }
      // current
      for (const {x,y} of shapeBlocks()) {
        drawTile(ctx, x, y, COLORS[state.curr.type]);
      }
    }
  }

  function centerForPreview(type) {
    // 4x4 grid centering for next/hold 5x5-ish canvas
    return { ox: 2, oy: 2 };
  }

  function drawPreview(ctx, canvas, type) {
    clear(ctx, canvas.width, canvas.height);
    if (!type) return;
    const size = Math.floor(Math.min(canvas.width, canvas.height) / 5);
    const { ox, oy } = centerForPreview(type);
    const rot = SHAPES[type][0];
    const cx = Math.floor(canvas.width / 2) - size/2;
    const cy = Math.floor(canvas.height / 2) - size/2;
    // compute min/max to center better
    let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
    for (const [dx,dy] of rot) { minX=Math.min(minX,dx); maxX=Math.max(maxX,dx); minY=Math.min(minY,dy); maxY=Math.max(maxY,dy); }
    const w = (maxX-minX+1)*size; const h=(maxY-minY+1)*size;
    const offX = Math.floor((canvas.width - w)/2) - minX*size;
    const offY = Math.floor((canvas.height - h)/2) - minY*size;
    for (const [dx,dy] of rot) {
      const x = offX/size + dx;
      const y = offY/size + dy;
      drawTile(ctx, x, y, COLORS[type], size);
    }
  }

  function updateStats() {
    scoreEl.textContent = state.score;
    levelEl.textContent = getEffectiveLevel();
    linesEl.textContent = state.lines;
    if (state.score > state.best) {
      state.best = state.score;
      bestEl.textContent = state.best;
      localStorage.setItem('tetris_best', String(state.best));
    }
  }

  function render() {
    drawBoard();
    drawPreview(nextCtx, nextCanvas, state.next[0]);
    drawPreview(holdCtx, holdCanvas, state.hold);
    updateStats();
  }

  // Game loop
  function tick(time = 0) {
    const dt = time - state.lastTime;
    state.lastTime = time;
    if (!state.paused && !state.over) {
      state.timeElapsed += dt;
      state.acc += dt;
      const interval = getDropInterval();
      while (state.acc >= interval) {
        if (!move(0,1)) {
          lock();
        }
        state.acc -= interval;
      }
      // Detect level ups considering time-based ramp
      const eff = getEffectiveLevel();
      if (eff > state.lastEffectiveLevel) {
        sound.level();
        state.lastEffectiveLevel = eff;
      }
    }
    render();
    requestAnimationFrame(tick);
  }

  // Input
  function onKey(e) {
    const k = e.key;
    if (k === 'p' || k === 'P') { togglePause(); return; }
    if (k === 'r' || k === 'R') { restart(); return; }
    if (state.paused || state.over) return;
    if (k === 'ArrowLeft') { e.preventDefault(); move(-1,0); }
    else if (k === 'ArrowRight') { e.preventDefault(); move(1,0); }
    else if (k === 'ArrowDown') { e.preventDefault(); softDrop(); }
    else if (k === ' ' ) { e.preventDefault(); hardDrop(); }
    else if (k === 'ArrowUp' || k === 'x' || k === 'X') { e.preventDefault(); rotate(1); }
    else if (k === 'z' || k === 'Z') { e.preventDefault(); rotate(-1); }
    else if (k === 'Shift' || k === 'c' || k === 'C') { e.preventDefault(); hold(); }
  }

  // Buttons and mobile controls
  btnPause.addEventListener('click', togglePause);
  btnRestart.addEventListener('click', restart);

  function handleAction(act) {
    const map = {
      left: () => move(-1,0),
      right: () => move(1,0),
      down: () => softDrop(),
      'rotate-cw': () => rotate(1),
      'rotate-ccw': () => rotate(-1),
      hard: () => hardDrop(),
      hold: () => hold(),
    };
    if (state.paused || state.over) return;
    map[act] && map[act]();
  }

  document.addEventListener('keydown', onKey);

  document.querySelectorAll('[data-act]').forEach(btn => {
    const act = btn.getAttribute('data-act');
    const start = (e) => { e.preventDefault(); handleAction(act); };
    btn.addEventListener('pointerdown', start);
    btn.addEventListener('click', start);
  });

  // Init
  spawn();
  requestAnimationFrame(tick);
})();
