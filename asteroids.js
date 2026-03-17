// =============================================================================
// ASTEROIDS - Classic Arcade Remake
// =============================================================================

// --- CONSTANTS ---------------------------------------------------------------

const FPS = 60;
const SHIP_RADIUS       = 12;
const SHIP_THRUST       = 0.18;
const SHIP_ROTATE_SPEED = 0.065;
const SHIP_FRICTION     = 0.985;
const SHIP_INVINCIBLE_FRAMES = 180; // 3 seconds

const BULLET_SPEED  = 9;
const BULLET_LIFE   = 55;
const BULLET_MAX    = 4;
const BULLET_RADIUS = 2;

const ASTEROID_RADII  = { large: 55, medium: 27, small: 13 };
const ASTEROID_SPEEDS = { large: [0.5, 1.2], medium: [1.0, 2.2], small: [1.8, 3.5] };

const UFO_RADII    = { large: 22, small: 11 };
const UFO_SPEEDS   = { large: 1.8, small: 2.6 };
const UFO_SHOOT_INTERVAL  = { large: 120, small: 75 };
const UFO_CHANGE_INTERVAL = 120;

const SCORE_TABLE = { large: 20, medium: 50, small: 100, ufo_large: 200, ufo_small: 1000 };
const EXTRA_LIFE_AT = 10000;
const LIVES_START   = 3;
const LIVES_MAX     = 6;

// --- GAME STATE --------------------------------------------------------------

const game = {
  state: 'title',   // 'title' | 'playing' | 'gameover'
  score: 0,
  highScore: 0,
  lives: LIVES_START,
  level: 1,
  extraLifeThreshold: EXTRA_LIFE_AT,

  ship: null,
  asteroids: [],
  bullets: [],
  ufo: null,
  ufoBullets: [],
  particles: [],

  ufoTimer: 0,
  levelClearTimer: 0,
  gameOverTimer: 0,
  beatTimer: 0,
  beatInterval: 60,
  beatTone: 0,

  canvas: null,
  ctx: null,
  W: 0,
  H: 0,
  lastTime: 0,
  frame: 0,
};

// --- INPUT -------------------------------------------------------------------

const keys = {};
const input = { shootEdge: false, startEdge: false };

document.addEventListener('keydown', e => {
  if (!keys[e.code]) {
    if (e.code === 'Space' || e.code === 'KeyZ') input.shootEdge = true;
    if (e.code === 'Enter' || e.code === 'KeyP') input.startEdge = true;
  }
  keys[e.code] = true;

  // Resume AudioContext on first gesture
  if (audio.ctx && audio.ctx.state === 'suspended') audio.ctx.resume();
  if (!audio.ctx) audio.init();
});

document.addEventListener('keyup', e => { keys[e.code] = false; });

function isLeft()   { return keys['ArrowLeft']  || keys['KeyA']; }
function isRight()  { return keys['ArrowRight'] || keys['KeyD']; }
function isThrust() { return keys['ArrowUp']    || keys['KeyW']; }
function isShoot()  { const f = input.shootEdge; input.shootEdge = false; return f; }
function isStart()  { const f = input.startEdge; input.startEdge = false; return f; }

// --- AUDIO ENGINE ------------------------------------------------------------

const audio = {
  ctx: null,
  thrustNode: null,
  ufoNode: null,

  init() {
    try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch(e) {}
  },

  _gain(vol, when, duration) {
    if (!this.ctx) return null;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, when);
    g.gain.exponentialRampToValueAtTime(0.001, when + duration);
    g.connect(this.ctx.destination);
    return g;
  },

  playShoot() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this._gain(0.3, t, 0.15);
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(600, t);
    osc.frequency.exponentialRampToValueAtTime(80, t + 0.15);
    osc.connect(g);
    osc.start(t);
    osc.stop(t + 0.15);
  },

  playExplosion(size) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const durations = { large: 1.2, medium: 0.6, small: 0.3 };
    const vols      = { large: 0.8, medium: 0.5, small: 0.3 };
    const dur = durations[size] || 0.5;
    const vol = vols[size] || 0.4;

    const bufSize = this.ctx.sampleRate * dur;
    const buf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = (Math.random() * 2 - 1);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = size === 'large' ? 200 : size === 'medium' ? 400 : 800;
    filter.Q.value = 0.5;

    const g = this._gain(vol, t, dur);
    src.connect(filter);
    filter.connect(g);
    src.start(t);
  },

  startThrust() {
    if (!this.ctx || this.thrustNode) return;
    const t = this.ctx.currentTime;
    const bufSize = this.ctx.sampleRate * 0.5;
    const buf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = (Math.random() * 2 - 1) * 0.15;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 800;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.4, t);
    g.connect(this.ctx.destination);

    src.connect(filter);
    filter.connect(g);
    src.start(t);
    this.thrustNode = { src, g };
  },

  stopThrust() {
    if (!this.thrustNode || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.thrustNode.g.gain.setValueAtTime(0.4, t);
    this.thrustNode.g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    this.thrustNode.src.stop(t + 0.1);
    this.thrustNode = null;
  },

  startUFO(size) {
    if (!this.ctx || this.ufoNode) return;
    const freqs = size === 'large' ? [220, 165] : [440, 330];
    let toggle = 0;
    const interval = size === 'large' ? 300 : 180;

    const play = () => {
      if (!this.ufoNode) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = freqs[toggle % 2];
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      osc.connect(g);
      g.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.08);
      toggle++;
      this.ufoNode.timer = setTimeout(play, interval);
    };

    this.ufoNode = { timer: null };
    play();
  },

  stopUFO() {
    if (!this.ufoNode) return;
    clearTimeout(this.ufoNode.timer);
    this.ufoNode = null;
  },

  playBeat(tone) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const freq = tone === 0 ? 110 : 82;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0.4, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.06);
  },

  // --- MUSIC SEQUENCER ---
  // 16-step loop: bass (square) + melody (triangle) + arpeggio in A minor
  music: {
    playing: false,
    step: 0,
    nextNoteTime: 0,
    timerID: null,
    masterGain: null,
    BPM: 132,

    hz(midi) { return 440 * Math.pow(2, (midi - 69) / 12); },

    // null = rest, number = MIDI note (16 sixteenth-notes per loop)
    bassSeq: [45, 0, 0, 0,  52, 0, 45, 0,  50, 0, 0, 0,  52, 0, 43, 0],
    melSeq:  [69, 0, 72,71, 69, 0, 67, 0,  64, 0, 67,69, 64,62, 60, 0],
    arpSeq:  [81,76, 72,69, 81,76, 67,64,  81,76, 72,69, 67,64, 62,60],

    scheduleNote(ctx, midi, time, dur, type, vol) {
      const osc = ctx.createOscillator();
      const g   = ctx.createGain();
      osc.type = type;
      osc.frequency.value = this.hz(midi);
      g.gain.setValueAtTime(vol, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + dur * 0.88);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(time);
      osc.stop(time + dur);
    },

    schedule(ctx) {
      const stepDur   = (60 / this.BPM) / 4;
      const lookAhead = 0.12;
      while (this.nextNoteTime < ctx.currentTime + lookAhead) {
        const i = this.step % 16;
        const t = this.nextNoteTime;
        if (this.bassSeq[i]) this.scheduleNote(ctx, this.bassSeq[i], t, stepDur * 1.9, 'square',   0.28);
        if (this.melSeq[i])  this.scheduleNote(ctx, this.melSeq[i],  t, stepDur * 0.8, 'triangle', 0.22);
        if (this.arpSeq[i])  this.scheduleNote(ctx, this.arpSeq[i],  t, stepDur * 0.5, 'square',   0.07);
        this.nextNoteTime += stepDur;
        this.step++;
      }
      this.timerID = setTimeout(() => { if (this.playing) this.schedule(ctx); }, 20);
    },

    start(ctx) {
      if (this.playing) return;
      this.playing = true;
      this.step = 0;
      this.nextNoteTime = ctx.currentTime + 0.1;
      this.masterGain = ctx.createGain();
      this.masterGain.gain.setValueAtTime(0, ctx.currentTime);
      this.masterGain.gain.linearRampToValueAtTime(1, ctx.currentTime + 1.5);
      this.masterGain.connect(ctx.destination);
      this.schedule(ctx);
    },

    stop(ctx) {
      if (!this.playing) return;
      this.playing = false;
      clearTimeout(this.timerID);
      if (this.masterGain && ctx) {
        const t = ctx.currentTime;
        this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, t);
        this.masterGain.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
        setTimeout(() => { this.masterGain = null; }, 900);
      }
    },
  },

  startMusic() { if (this.ctx) this.music.start(this.ctx); },
  stopMusic()  { if (this.ctx) this.music.stop(this.ctx); },
};

// --- ENTITY FACTORIES --------------------------------------------------------

function createShip(x, y) {
  return {
    x, y, vx: 0, vy: 0,
    angle: -Math.PI / 2,
    radius: SHIP_RADIUS,
    active: true,
    thrusting: false,
    invincible: true,
    invincibleTimer: SHIP_INVINCIBLE_FRAMES,
  };
}

function generateAsteroidPoints(radius) {
  const count = 8 + Math.floor(Math.random() * 5);
  const pts = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const r = radius * (0.65 + Math.random() * 0.5);
    pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  return pts;
}

function createAsteroid(x, y, size, vx, vy) {
  const r = ASTEROID_RADII[size];
  if (vx === undefined) {
    const [minS, maxS] = ASTEROID_SPEEDS[size];
    const speed = minS + Math.random() * (maxS - minS);
    const angle = Math.random() * Math.PI * 2;
    vx = Math.cos(angle) * speed;
    vy = Math.sin(angle) * speed;
  }
  return {
    x, y, vx, vy,
    angle: Math.random() * Math.PI * 2,
    rotationSpeed: (Math.random() - 0.5) * 0.04,
    radius: r,
    size,
    points: generateAsteroidPoints(r),
    active: true,
  };
}

function createBullet(x, y, angle) {
  return {
    x: x + Math.cos(angle) * SHIP_RADIUS * 1.5,
    y: y + Math.sin(angle) * SHIP_RADIUS * 1.5,
    vx: Math.cos(angle) * BULLET_SPEED,
    vy: Math.sin(angle) * BULLET_SPEED,
    radius: BULLET_RADIUS,
    lifetime: BULLET_LIFE,
    active: true,
  };
}

function createUFO(size, fromLeft) {
  const r = UFO_RADII[size];
  const x = fromLeft ? -r : game.W + r;
  const y = game.H * (0.1 + Math.random() * 0.8);
  const speed = UFO_SPEEDS[size];
  return {
    x, y,
    vx: fromLeft ? speed : -speed,
    vy: 0,
    radius: r,
    size,
    active: true,
    shootTimer: UFO_SHOOT_INTERVAL[size],
    directionTimer: UFO_CHANGE_INTERVAL,
    points: makeUFOPoints(r),
  };
}

function makeUFOPoints(r) {
  return [
    { x: -r,    y:  r * 0.2 },
    { x: -r*0.5, y: -r * 0.35 },
    { x:  r*0.5, y: -r * 0.35 },
    { x:  r,    y:  r * 0.2 },
    { x: -r,    y:  r * 0.2 },
    { x: -r*0.5, y:  r * 0.55 },
    { x:  r*0.5, y:  r * 0.55 },
    { x:  r,    y:  r * 0.2 },
  ];
}

function createParticles(x, y, count, speed) {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const s = speed * (0.3 + Math.random() * 0.7);
    game.particles.push({
      x, y,
      vx: Math.cos(angle) * s,
      vy: Math.sin(angle) * s,
      life: 40 + Math.floor(Math.random() * 30),
      maxLife: 0,
      active: true,
    });
    game.particles[game.particles.length - 1].maxLife = game.particles[game.particles.length - 1].life;
  }
}

// --- WRAP --------------------------------------------------------------------

function wrap(e) {
  const r = e.radius;
  const { W, H } = game;
  if (e.x < -r)  e.x = W + r;
  if (e.x > W+r) e.x = -r;
  if (e.y < -r)  e.y = H + r;
  if (e.y > H+r) e.y = -r;
}

// --- COLLISION ---------------------------------------------------------------

function circlesOverlap(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y;
  return (dx*dx + dy*dy) < (a.radius + b.radius) ** 2;
}

// --- LEVEL / SPAWN -----------------------------------------------------------

function startGame() {
  game.score = 0;
  game.lives = LIVES_START;
  game.level = 1;
  game.extraLifeThreshold = EXTRA_LIFE_AT;
  game.state = 'playing';
  audio.startMusic();
  initLevel();
}

function initLevel() {
  game.asteroids = [];
  game.bullets = [];
  game.ufoBullets = [];
  game.particles = [];
  game.ufoTimer = ufoSpawnTime();
  game.levelClearTimer = 0;
  game.beatInterval = 60;
  game.beatTimer = 0;
  game.beatTone = 0;

  if (!game.ship) {
    game.ship = createShip(game.W / 2, game.H / 2);
  } else {
    game.ship.invincible = true;
    game.ship.invincibleTimer = SHIP_INVINCIBLE_FRAMES;
  }

  const count = Math.min(2 + game.level, 11);
  for (let i = 0; i < count; i++) {
    spawnAsteroidAwayFromShip();
  }

  if (game.ufo) { audio.stopUFO(); game.ufo = null; }
}

function ufoSpawnTime() {
  return Math.max(FPS * 10, FPS * (25 - game.level * 2));
}

function spawnAsteroidAwayFromShip() {
  let x, y;
  const minDist = 150;
  let tries = 0;
  do {
    x = Math.random() * game.W;
    y = Math.random() * game.H;
    tries++;
  } while (tries < 20 && game.ship && Math.hypot(x - game.ship.x, y - game.ship.y) < minDist);
  game.asteroids.push(createAsteroid(x, y, 'large'));
}

function addScore(pts) {
  game.score += pts;
  if (game.score >= game.extraLifeThreshold) {
    game.lives = Math.min(game.lives + 1, LIVES_MAX);
    game.extraLifeThreshold += EXTRA_LIFE_AT;
  }
  if (game.score > game.highScore) {
    game.highScore = game.score;
    localStorage.setItem('asteroidsHigh', game.highScore);
  }
}

// --- UPDATE FUNCTIONS --------------------------------------------------------

function handleInput() {
  const ship = game.ship;
  if (!ship) return;

  if (isLeft())   ship.angle -= SHIP_ROTATE_SPEED;
  if (isRight())  ship.angle += SHIP_ROTATE_SPEED;

  if (isThrust()) {
    ship.vx += Math.cos(ship.angle) * SHIP_THRUST;
    ship.vy += Math.sin(ship.angle) * SHIP_THRUST;
    ship.thrusting = true;
    if (!audio.thrustNode) audio.startThrust();
  } else {
    ship.thrusting = false;
    if (audio.thrustNode) audio.stopThrust();
  }

  if (isShoot() && game.bullets.length < BULLET_MAX) {
    game.bullets.push(createBullet(ship.x, ship.y, ship.angle));
    audio.playShoot();
  }
}

function updateShip(dt) {
  const ship = game.ship;
  if (!ship) return;

  ship.vx *= SHIP_FRICTION;
  ship.vy *= SHIP_FRICTION;
  ship.x += ship.vx * dt;
  ship.y += ship.vy * dt;
  wrap(ship);

  if (ship.invincible) {
    ship.invincibleTimer -= dt;
    if (ship.invincibleTimer <= 0) ship.invincible = false;
  }
}

function updateAsteroids(dt) {
  for (const a of game.asteroids) {
    a.x += a.vx * dt;
    a.y += a.vy * dt;
    a.angle += a.rotationSpeed * dt;
    wrap(a);
  }
}

function updateBullets(dt) {
  for (const b of game.bullets) {
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.lifetime -= dt;
    if (b.lifetime <= 0) b.active = false;
    // bullets don't wrap — they die at edges
    if (b.x < 0 || b.x > game.W || b.y < 0 || b.y > game.H) b.active = false;
  }

  for (const b of game.ufoBullets) {
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.lifetime -= dt;
    if (b.lifetime <= 0 || b.x < 0 || b.x > game.W || b.y < 0 || b.y > game.H) b.active = false;
  }
}

function updateUFO(dt) {
  game.ufoTimer -= dt;

  if (!game.ufo && game.ufoTimer <= 0) {
    const size = Math.random() < 0.3 + game.level * 0.07 ? 'small' : 'large';
    game.ufo = createUFO(size, Math.random() < 0.5);
    audio.startUFO(size);
  }

  const ufo = game.ufo;
  if (!ufo) return;

  // Movement
  ufo.x += ufo.vx * dt;
  ufo.y += ufo.vy * dt;
  ufo.directionTimer -= dt;
  if (ufo.directionTimer <= 0) {
    ufo.vy = (Math.random() - 0.5) * UFO_SPEEDS[ufo.size] * 2;
    ufo.directionTimer = UFO_CHANGE_INTERVAL;
  }
  // Wrap vertically only; remove when exits left/right
  if (ufo.y < -ufo.radius)       ufo.y = game.H + ufo.radius;
  if (ufo.y > game.H + ufo.radius) ufo.y = -ufo.radius;
  if (ufo.x < -ufo.radius * 2 || ufo.x > game.W + ufo.radius * 2) {
    ufo.active = false;
    audio.stopUFO();
    game.ufo = null;
    game.ufoTimer = ufoSpawnTime();
    return;
  }

  // Shooting
  ufo.shootTimer -= dt;
  if (ufo.shootTimer <= 0 && game.ufoBullets.length < 2) {
    ufo.shootTimer = UFO_SHOOT_INTERVAL[ufo.size];
    let angle;
    if (ufo.size === 'small' && game.ship) {
      angle = Math.atan2(game.ship.y - ufo.y, game.ship.x - ufo.x) + (Math.random() - 0.5) * 0.4;
    } else {
      angle = Math.random() * Math.PI * 2;
    }
    game.ufoBullets.push(createBullet(ufo.x, ufo.y, angle));
  }
}

function updateParticles(dt) {
  for (const p of game.particles) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;
    if (p.life <= 0) p.active = false;
  }
}

function updateBeat(dt) {
  game.beatTimer -= dt;
  if (game.beatTimer <= 0) {
    const remaining = game.asteroids.length + (game.ufo ? 3 : 0);
    game.beatInterval = Math.max(15, 60 - remaining * 3);
    game.beatTimer = game.beatInterval;
    audio.playBeat(game.beatTone);
    game.beatTone = 1 - game.beatTone;
  }
}

function checkCollisions() {
  const ship = game.ship;

  // Player bullets vs asteroids
  for (const b of game.bullets) {
    if (!b.active) continue;
    for (const a of game.asteroids) {
      if (!a.active) continue;
      if (circlesOverlap(b, a)) {
        b.active = false;
        splitAsteroid(a);
        addScore(SCORE_TABLE[a.size]);
        break;
      }
    }
  }

  // Player bullets vs UFO
  if (game.ufo) {
    for (const b of game.bullets) {
      if (!b.active) continue;
      if (circlesOverlap(b, game.ufo)) {
        b.active = false;
        addScore(SCORE_TABLE['ufo_' + game.ufo.size]);
        createParticles(game.ufo.x, game.ufo.y, 10, 3);
        audio.playExplosion('medium');
        audio.stopUFO();
        game.ufo = null;
        game.ufoTimer = ufoSpawnTime();
        break;
      }
    }
  }

  if (!ship || ship.invincible) return;

  // Ship vs asteroids
  for (const a of game.asteroids) {
    if (!a.active) continue;
    if (circlesOverlap(ship, a)) {
      killShip();
      splitAsteroid(a);
      return;
    }
  }

  // Ship vs UFO
  if (game.ufo && circlesOverlap(ship, game.ufo)) {
    addScore(SCORE_TABLE['ufo_' + game.ufo.size]);
    audio.stopUFO();
    game.ufo = null;
    game.ufoTimer = ufoSpawnTime();
    killShip();
    return;
  }

  // UFO bullets vs ship
  for (const b of game.ufoBullets) {
    if (!b.active) continue;
    if (circlesOverlap(b, ship)) {
      b.active = false;
      killShip();
      return;
    }
  }
}

function splitAsteroid(a) {
  a.active = false;
  createParticles(a.x, a.y, a.size === 'large' ? 10 : 6, a.size === 'large' ? 4 : 2.5);
  audio.playExplosion(a.size);

  if (a.size === 'small') return;

  const childSize = a.size === 'large' ? 'medium' : 'small';
  const [minS, maxS] = ASTEROID_SPEEDS[childSize];
  for (let i = 0; i < 2; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = minS + Math.random() * (maxS - minS);
    game.asteroids.push(createAsteroid(a.x, a.y, childSize, Math.cos(angle) * speed, Math.sin(angle) * speed));
  }
}

function killShip() {
  if (!game.ship) return;
  createParticles(game.ship.x, game.ship.y, 16, 3.5);
  audio.playExplosion('large');
  if (audio.thrustNode) audio.stopThrust();
  game.ship = null;
  game.lives--;

  if (game.lives <= 0) {
    game.state = 'gameover';
    game.gameOverTimer = FPS * 3;
    audio.stopMusic();
  } else {
    // Respawn after 2 seconds
    game.levelClearTimer = -FPS * 2; // reuse timer as respawn delay
  }
}

function checkLevelClear() {
  if (game.asteroids.every(a => !a.active) && !game.ufo && game.asteroids.length === 0) {
    if (game.levelClearTimer === 0) {
      game.levelClearTimer = FPS * 2.5;
    }
  }

  if (game.levelClearTimer > 0) {
    game.levelClearTimer--;
    if (game.levelClearTimer <= 0) {
      game.level++;
      initLevel();
    }
  } else if (game.levelClearTimer < 0) {
    // Respawn delay
    game.levelClearTimer++;
    if (game.levelClearTimer === 0) {
      game.ship = createShip(game.W / 2, game.H / 2);
    }
  }
}

function pruneInactive() {
  game.asteroids  = game.asteroids.filter(a => a.active);
  game.bullets    = game.bullets.filter(b => b.active);
  game.ufoBullets = game.ufoBullets.filter(b => b.active);
  game.particles  = game.particles.filter(p => p.active);
}

// --- DRAW FUNCTIONS ----------------------------------------------------------

function setGlow(ctx, col) {
  ctx.strokeStyle = col;
  ctx.shadowColor = col;
  ctx.shadowBlur  = 8;
}

function drawShip() {
  const { ctx, frame } = game;
  const ship = game.ship;
  if (ship.invincible && Math.floor(frame / 4) % 2 === 0) return;

  ctx.save();
  ctx.translate(ship.x, ship.y);
  ctx.rotate(ship.angle);
  setGlow(ctx, '#fff');
  ctx.lineWidth = 1.5;

  ctx.beginPath();
  ctx.moveTo(16,  0);
  ctx.lineTo(-10,  10);
  ctx.lineTo(-6,   0);
  ctx.lineTo(-10, -10);
  ctx.closePath();
  ctx.stroke();

  // Thrust flame
  if (ship.thrusting && frame % 6 < 4) {
    ctx.beginPath();
    ctx.moveTo(-6,  4);
    ctx.lineTo(-18 - Math.random() * 6, 0);
    ctx.lineTo(-6, -4);
    setGlow(ctx, '#fa0');
    ctx.stroke();
  }

  ctx.restore();
}

function drawAsteroids() {
  const { ctx } = game;
  for (const a of game.asteroids) {
    if (!a.active) continue;
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(a.angle);
    setGlow(ctx, '#adf');
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const pts = a.points;
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }
}

function drawBullets() {
  const { ctx } = game;
  ctx.save();
  setGlow(ctx, '#ff8');
  ctx.fillStyle = '#ff8';
  for (const b of [...game.bullets, ...game.ufoBullets]) {
    if (!b.active) continue;
    ctx.beginPath();
    ctx.arc(b.x, b.y, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawUFO() {
  const ufo = game.ufo;
  if (!ufo) return;
  const { ctx } = game;
  ctx.save();
  ctx.translate(ufo.x, ufo.y);
  setGlow(ctx, '#f8f');
  ctx.lineWidth = 1.5;

  const r = ufo.radius;
  // Body
  ctx.beginPath();
  ctx.ellipse(0, r * 0.1, r, r * 0.35, 0, 0, Math.PI * 2);
  ctx.stroke();
  // Dome
  ctx.beginPath();
  ctx.ellipse(0, -r * 0.15, r * 0.5, r * 0.4, 0, Math.PI, 0);
  ctx.stroke();
  // Bottom line
  ctx.beginPath();
  ctx.moveTo(-r, r * 0.1);
  ctx.lineTo(r, r * 0.1);
  ctx.stroke();

  ctx.restore();
}

function drawParticles() {
  const { ctx } = game;
  ctx.save();
  for (const p of game.particles) {
    if (!p.active) continue;
    const alpha = p.life / p.maxLife;
    ctx.globalAlpha = alpha;
    setGlow(ctx, '#fa8');
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x - p.vx * 3, p.y - p.vy * 3);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

function drawHUD() {
  const { ctx, W } = game;
  ctx.save();
  ctx.shadowBlur = 0;
  ctx.font = '20px monospace';
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'left';
  ctx.fillText(String(game.score).padStart(6, '0'), 20, 30);

  ctx.textAlign = 'right';
  ctx.fillText('HI ' + String(game.highScore).padStart(6, '0'), W - 20, 30);

  // Lives as small ship icons
  for (let i = 0; i < game.lives; i++) {
    const lx = 20 + i * 22;
    const ly = 50;
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(-Math.PI / 2);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(8, 0); ctx.lineTo(-5, 5); ctx.lineTo(-3, 0); ctx.lineTo(-5, -5);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  // Level
  ctx.textAlign = 'center';
  ctx.font = '14px monospace';
  ctx.fillStyle = '#888';
  ctx.fillText('LEVEL ' + game.level, W / 2, 30);

  ctx.restore();
}

function drawTitle() {
  const { ctx, W, H } = game;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.shadowColor = '#fff';
  ctx.shadowBlur = 20;

  ctx.font = 'bold 72px monospace';
  ctx.fillStyle = '#fff';
  ctx.fillText('ASTEROIDS', W / 2, H / 2 - 60);

  ctx.shadowBlur = 0;
  ctx.font = '22px monospace';
  ctx.fillStyle = '#aaa';
  ctx.fillText('ARROW KEYS / WASD  ·  SPACE to shoot', W / 2, H / 2 + 10);

  ctx.font = '18px monospace';
  ctx.fillStyle = '#666';
  ctx.fillText('PRESS ENTER TO START', W / 2, H / 2 + 55);

  if (game.highScore > 0) {
    ctx.font = '18px monospace';
    ctx.fillStyle = '#888';
    ctx.fillText('HI SCORE  ' + game.highScore, W / 2, H / 2 + 100);
  }

  ctx.restore();
}

function drawGameOver() {
  const { ctx, W, H } = game;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.shadowColor = '#f44';
  ctx.shadowBlur = 20;
  ctx.font = 'bold 60px monospace';
  ctx.fillStyle = '#f44';
  ctx.fillText('GAME OVER', W / 2, H / 2 - 40);

  ctx.shadowBlur = 0;
  ctx.font = '24px monospace';
  ctx.fillStyle = '#fff';
  ctx.fillText('SCORE  ' + game.score, W / 2, H / 2 + 20);

  ctx.font = '18px monospace';
  ctx.fillStyle = '#888';
  ctx.fillText('PRESS ENTER TO PLAY AGAIN', W / 2, H / 2 + 70);

  ctx.restore();
}

// --- GAME LOOP ---------------------------------------------------------------

function update(dt) {
  if (game.state === 'title') {
    if (isStart()) startGame();
    return;
  }

  if (game.state === 'gameover') {
    game.gameOverTimer -= dt;
    if (game.gameOverTimer <= 0 && isStart()) {
      game.state = 'title';
      audio.stopMusic();
    }
    return;
  }

  // Playing
  if (isStart()) {
    // Pause could go here — skip for now
  }

  handleInput();
  updateShip(dt);
  updateAsteroids(dt);
  updateBullets(dt);
  updateUFO(dt);
  updateParticles(dt);
  updateBeat(dt);
  checkCollisions();
  checkLevelClear();
  pruneInactive();
}

function draw() {
  const { ctx, W, H } = game;

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);

  if (game.state === 'title') {
    drawTitle();
    return;
  }

  drawAsteroids();
  drawParticles();
  drawBullets();
  drawUFO();
  if (game.ship) drawShip();
  drawHUD();

  if (game.state === 'gameover') drawGameOver();
}

function gameLoop(timestamp) {
  const dt = Math.min((timestamp - game.lastTime) / (1000 / FPS), 3);
  game.lastTime = timestamp;
  game.frame++;

  update(dt);
  draw();

  requestAnimationFrame(gameLoop);
}

// --- INIT --------------------------------------------------------------------

function init() {
  const canvas = document.getElementById('gameCanvas');
  game.canvas = canvas;
  game.ctx = canvas.getContext('2d');

  function resize() {
    canvas.width  = window.innerWidth;
    canvas.height = window.innerHeight;
    game.W = canvas.width;
    game.H = canvas.height;
  }
  resize();
  window.addEventListener('resize', resize);

  game.highScore = parseInt(localStorage.getItem('asteroidsHigh') || '0', 10) || 0;

  requestAnimationFrame(ts => {
    game.lastTime = ts;
    requestAnimationFrame(gameLoop);
  });
}

window.addEventListener('load', init);
