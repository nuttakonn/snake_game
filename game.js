(() => {
  'use strict';

  // ─── Configuration ───────────────────────────────────────────
  const GRID_SIZE = 20;
  const CELL_SIZE = 24;
  const CANVAS_SIZE = GRID_SIZE * CELL_SIZE; // 480px

  const BASE_SPEED = 130; // ms per tick at level 1
  const SPEED_DECREASE_PER_LEVEL = 12;
  const MIN_SPEED = 50;
  const POINTS_PER_FOOD = 10;
  const POINTS_PER_LEVEL = 50;
  const BONUS_SPAWN_CHANCE = 0.15;
  const BONUS_LIFETIME = 80;
  const BONUS_POINTS = 30;

  const DIRECTIONS = {
    UP:    { x: 0,  y: -1 },
    DOWN:  { x: 0,  y: 1  },
    LEFT:  { x: -1, y: 0  },
    RIGHT: { x: 1,  y: 0  },
  };

  // ─── State ───────────────────────────────────────────────────
  let snake = [];
  let direction = DIRECTIONS.RIGHT;
  let nextDirection = DIRECTIONS.RIGHT;
  let food = null;
  let bonusFood = null;
  let bonusTicks = 0;
  let score = 0;
  let level = 1;
  let highScore = parseInt(localStorage.getItem('snake_high_score') || '0', 10);
  let gameState = 'START'; // START | PLAYING | PAUSED | GAMEOVER
  let lastTick = 0;
  let animFrame = null;
  let inputQueue = [];

  // Smooth rendering: store previous + current positions, lerp between them
  let renderPositions = []; // { px, py } – pixel positions to draw at
  let prevGridPositions = [];
  let currGridPositions = [];
  let moveProgress = 1; // 0..1 how far between prev and curr

  // Particles
  let particles = [];

  // ─── DOM References ──────────────────────────────────────────
  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d');
  const pCanvas = document.getElementById('particles-canvas');
  const pCtx = pCanvas.getContext('2d');

  const scoreDisplay = document.getElementById('score-display');
  const levelDisplay = document.getElementById('level-display');
  const highScoreDisplay = document.getElementById('high-score-display');
  const scoreCard = document.getElementById('score-card');

  const startOverlay = document.getElementById('start-overlay');
  const gameoverOverlay = document.getElementById('gameover-overlay');
  const pauseIndicator = document.getElementById('pause-indicator');
  const levelUpNotif = document.getElementById('level-up-notification');
  const levelUpText = document.getElementById('level-up-text');

  const startBtn = document.getElementById('start-btn');
  const restartBtn = document.getElementById('restart-btn');
  const pauseBtn = document.getElementById('pause-btn');

  const finalScore = document.getElementById('final-score');
  const finalLevel = document.getElementById('final-level');
  const finalLength = document.getElementById('final-length');

  // ─── Canvas Setup ────────────────────────────────────────────
  let dpr = 1;
  function setupCanvas() {
    dpr = window.devicePixelRatio || 1;
    canvas.width = CANVAS_SIZE * dpr;
    canvas.height = CANVAS_SIZE * dpr;
    canvas.style.width = CANVAS_SIZE + 'px';
    canvas.style.height = CANVAS_SIZE + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    pCanvas.width = CANVAS_SIZE * dpr;
    pCanvas.height = CANVAS_SIZE * dpr;
    pCanvas.style.width = CANVAS_SIZE + 'px';
    pCanvas.style.height = CANVAS_SIZE + 'px';
    pCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ─── Utility ─────────────────────────────────────────────────
  function gridToPixel(gx, gy) {
    return { px: gx * CELL_SIZE + CELL_SIZE / 2, py: gy * CELL_SIZE + CELL_SIZE / 2 };
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  // Smooth ease-out for snappier feel
  function easeOut(t) {
    return 1 - (1 - t) * (1 - t);
  }

  // ─── Game Initialization ─────────────────────────────────────
  function initGame() {
    const midY = Math.floor(GRID_SIZE / 2);
    snake = [
      { x: 5, y: midY },
      { x: 4, y: midY },
      { x: 3, y: midY },
    ];
    direction = DIRECTIONS.RIGHT;
    nextDirection = DIRECTIONS.RIGHT;
    inputQueue = [];
    score = 0;
    level = 1;
    bonusFood = null;
    bonusTicks = 0;
    particles = [];

    // Initialise render positions to current grid positions
    prevGridPositions = snake.map(s => ({ x: s.x, y: s.y }));
    currGridPositions = snake.map(s => ({ x: s.x, y: s.y }));
    moveProgress = 1;

    spawnFood();
    updateUI();
  }

  // ─── Food Spawning ──────────────────────────────────────────
  function spawnFood() {
    const occupied = new Set(snake.map(s => `${s.x},${s.y}`));
    if (bonusFood) occupied.add(`${bonusFood.x},${bonusFood.y}`);

    let pos;
    do {
      pos = {
        x: Math.floor(Math.random() * GRID_SIZE),
        y: Math.floor(Math.random() * GRID_SIZE),
      };
    } while (occupied.has(`${pos.x},${pos.y}`));

    food = pos;
  }

  function trySpawnBonus() {
    if (bonusFood) return;
    if (Math.random() > BONUS_SPAWN_CHANCE) return;

    const occupied = new Set(snake.map(s => `${s.x},${s.y}`));
    occupied.add(`${food.x},${food.y}`);

    let pos;
    let attempts = 0;
    do {
      pos = {
        x: Math.floor(Math.random() * GRID_SIZE),
        y: Math.floor(Math.random() * GRID_SIZE),
      };
      attempts++;
    } while (occupied.has(`${pos.x},${pos.y}`) && attempts < 100);

    if (attempts < 100) {
      bonusFood = pos;
      bonusTicks = BONUS_LIFETIME;
    }
  }

  // ─── Speed ───────────────────────────────────────────────────
  function getTickInterval() {
    return Math.max(MIN_SPEED, BASE_SPEED - (level - 1) * SPEED_DECREASE_PER_LEVEL);
  }

  // ─── Game Tick ───────────────────────────────────────────────
  function tick() {
    // Process queued input
    if (inputQueue.length > 0) {
      const next = inputQueue.shift();
      if (next.x + direction.x !== 0 || next.y + direction.y !== 0) {
        direction = next;
      }
    }

    // Save current as previous for interpolation
    // After unshift, indices shift: new snake[0] = newHead, snake[1] = oldHead, etc.
    // We want prevGridPositions to have the same indexing as the NEW snake array
    // so that lerp(prev[i], curr[i], t) is correct for each segment i.

    const head = snake[0];
    const newHead = {
      x: head.x + direction.x,
      y: head.y + direction.y,
    };

    // Wall collision
    if (newHead.x < 0 || newHead.x >= GRID_SIZE || newHead.y < 0 || newHead.y >= GRID_SIZE) {
      gameOver();
      return;
    }

    // Self collision
    for (let i = 0; i < snake.length; i++) {
      if (snake[i].x === newHead.x && snake[i].y === newHead.y) {
        gameOver();
        return;
      }
    }

    snake.unshift(newHead);

    // Check food
    let ate = false;
    if (newHead.x === food.x && newHead.y === food.y) {
      score += POINTS_PER_FOOD * level;
      ate = true;
      spawnParticles(food.x, food.y, '#ec4899', 12);
      spawnFood();
      trySpawnBonus();

      const newLevel = Math.floor(score / POINTS_PER_LEVEL) + 1;
      if (newLevel > level) {
        level = newLevel;
        showLevelUp();
      }
    } else if (bonusFood && newHead.x === bonusFood.x && newHead.y === bonusFood.y) {
      score += BONUS_POINTS * level;
      ate = true;
      spawnParticles(bonusFood.x, bonusFood.y, '#f59e0b', 18);
      bonusFood = null;
      bonusTicks = 0;

      const newLevel = Math.floor(score / POINTS_PER_LEVEL) + 1;
      if (newLevel > level) {
        level = newLevel;
        showLevelUp();
      }
    } else {
      snake.pop();
    }

    // Build new prev/curr for interpolation.
    // prev[0] = where the head WAS (i.e. old head position, so it slides from there)
    // prev[i] = where segment i-1 was in the old snake (each segment follows the one ahead)
    // curr[i] = snake[i] (the new positions)

    prevGridPositions = [];
    // For the head: it was at the old head position
    prevGridPositions.push({ x: head.x, y: head.y });
    // For body segments: each was where the segment ahead of it was before
    // currGridPositions[i-1] gives where segment i-1 was last frame (its destination)
    for (let i = 1; i < snake.length; i++) {
      if (i - 1 < currGridPositions.length) {
        prevGridPositions.push({ x: currGridPositions[i - 1].x, y: currGridPositions[i - 1].y });
      } else {
        // New segment (just eaten) — appear at current position
        prevGridPositions.push({ x: snake[i].x, y: snake[i].y });
      }
    }

    currGridPositions = snake.map(s => ({ x: s.x, y: s.y }));
    moveProgress = 0;

    if (ate) {
      pulseScore();
    }

    // Bonus food timer
    if (bonusFood) {
      bonusTicks--;
      if (bonusTicks <= 0) {
        bonusFood = null;
      }
    }

    updateUI();
  }

  // ─── Game Over ───────────────────────────────────────────────
  function gameOver() {
    gameState = 'GAMEOVER';
    moveProgress = 1;

    snake.forEach(seg => spawnParticles(seg.x, seg.y, '#8b5cf6', 4));

    if (score > highScore) {
      highScore = score;
      localStorage.setItem('snake_high_score', String(highScore));
    }

    finalScore.textContent = score;
    finalLevel.textContent = level;
    finalLength.textContent = snake.length;
    highScoreDisplay.textContent = highScore;

    setTimeout(() => {
      gameoverOverlay.classList.add('active');
    }, 300);
  }

  // ─── UI Updates ──────────────────────────────────────────────
  function updateUI() {
    scoreDisplay.textContent = score;
    levelDisplay.textContent = level;
    highScoreDisplay.textContent = highScore;
  }

  function pulseScore() {
    scoreCard.classList.remove('pulse');
    void scoreCard.offsetWidth;
    scoreCard.classList.add('pulse');
  }

  function showLevelUp() {
    levelUpText.textContent = `Level ${level}!`;
    levelUpNotif.classList.add('active');
    setTimeout(() => levelUpNotif.classList.remove('active'), 1500);
  }

  // ─── Particles ───────────────────────────────────────────────
  function spawnParticles(gx, gy, color, count) {
    const cx = gx * CELL_SIZE + CELL_SIZE / 2;
    const cy = gy * CELL_SIZE + CELL_SIZE / 2;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const speed = 1.5 + Math.random() * 3;
      particles.push({
        x: cx, y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 1,
        decay: 0.02 + Math.random() * 0.03,
        size: 2 + Math.random() * 3,
        color,
      });
    }
  }

  function updateParticles() {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.96;
      p.vy *= 0.96;
      p.life -= p.decay;
      if (p.life <= 0) particles.splice(i, 1);
    }
  }

  function drawParticles() {
    pCtx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    for (const p of particles) {
      pCtx.globalAlpha = p.life;
      pCtx.fillStyle = p.color;
      pCtx.beginPath();
      pCtx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
      pCtx.fill();
    }
    pCtx.globalAlpha = 1;
  }

  // ─── Compute render positions ────────────────────────────────
  function computeRenderPositions(t) {
    const eased = easeOut(t);
    renderPositions = [];
    for (let i = 0; i < currGridPositions.length; i++) {
      const prev = prevGridPositions[i] || currGridPositions[i];
      const curr = currGridPositions[i];
      const px = lerp(prev.x * CELL_SIZE + CELL_SIZE / 2, curr.x * CELL_SIZE + CELL_SIZE / 2, eased);
      const py = lerp(prev.y * CELL_SIZE + CELL_SIZE / 2, curr.y * CELL_SIZE + CELL_SIZE / 2, eased);
      renderPositions.push({ px, py });
    }
  }

  // ─── Rendering ───────────────────────────────────────────────
  function drawGrid() {
    ctx.fillStyle = '#0e0e16';
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    // Very subtle dot grid instead of lines
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    for (let x = 0; x <= GRID_SIZE; x++) {
      for (let y = 0; y <= GRID_SIZE; y++) {
        ctx.beginPath();
        ctx.arc(x * CELL_SIZE, y * CELL_SIZE, 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawSnakeBody() {
    if (renderPositions.length === 0) return;

    const segR = CELL_SIZE / 2 - 2; // segment radius

    // ── Draw connected body using thick rounded line + circles ──
    // 1) Draw thick path connecting all segment centres
    if (renderPositions.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = segR * 2;

      // Gradient along the path by drawing overlapping segments back-to-front
      for (let i = renderPositions.length - 1; i >= 1; i--) {
        const ratio = i / Math.max(renderPositions.length - 1, 1);
        const hue = 263 + ratio * 20;
        const lightness = 58 - ratio * 16;
        const saturation = 82 - ratio * 12;
        ctx.strokeStyle = `hsl(${hue}, ${saturation}%, ${lightness}%)`;

        ctx.beginPath();
        ctx.moveTo(renderPositions[i].px, renderPositions[i].py);
        ctx.lineTo(renderPositions[i - 1].px, renderPositions[i - 1].py);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2) Draw circles at each joint for smooth corners
    for (let i = renderPositions.length - 1; i >= 1; i--) {
      const ratio = i / Math.max(renderPositions.length - 1, 1);
      const hue = 263 + ratio * 20;
      const lightness = 58 - ratio * 16;
      const saturation = 82 - ratio * 12;

      ctx.fillStyle = `hsl(${hue}, ${saturation}%, ${lightness}%)`;
      ctx.beginPath();
      ctx.arc(renderPositions[i].px, renderPositions[i].py, segR, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3) Head — draw on top with glow
    const hp = renderPositions[0];
    ctx.save();
    ctx.shadowColor = 'rgba(139, 92, 246, 0.55)';
    ctx.shadowBlur = 18;

    // Head circle (slightly larger)
    const headR = segR + 1;
    const headGrad = ctx.createRadialGradient(hp.px - 2, hp.py - 2, 0, hp.px, hp.py, headR);
    headGrad.addColorStop(0, '#a78bfa');
    headGrad.addColorStop(1, '#7c3aed');
    ctx.fillStyle = headGrad;
    ctx.beginPath();
    ctx.arc(hp.px, hp.py, headR, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Glossy highlight on head
    ctx.fillStyle = 'rgba(255,255,255,0.13)';
    ctx.beginPath();
    ctx.ellipse(hp.px - 1, hp.py - headR * 0.3, headR * 0.6, headR * 0.35, 0, 0, Math.PI * 2);
    ctx.fill();

    // Eyes
    const dir = direction;
    const eyeDist = headR * 0.42;
    const eyeR = 2.8;
    const pupilR = 1.4;

    let eye1x, eye1y, eye2x, eye2y;
    const fwd = headR * 0.25; // push eyes forward in movement direction

    if (dir.x === 1) { // right
      eye1x = hp.px + fwd; eye1y = hp.py - eyeDist;
      eye2x = hp.px + fwd; eye2y = hp.py + eyeDist;
    } else if (dir.x === -1) { // left
      eye1x = hp.px - fwd; eye1y = hp.py - eyeDist;
      eye2x = hp.px - fwd; eye2y = hp.py + eyeDist;
    } else if (dir.y === -1) { // up
      eye1x = hp.px - eyeDist; eye1y = hp.py - fwd;
      eye2x = hp.px + eyeDist; eye2y = hp.py - fwd;
    } else { // down
      eye1x = hp.px - eyeDist; eye1y = hp.py + fwd;
      eye2x = hp.px + eyeDist; eye2y = hp.py + fwd;
    }

    // Eye whites
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(eye1x, eye1y, eyeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(eye2x, eye2y, eyeR, 0, Math.PI * 2);
    ctx.fill();

    // Pupils (offset toward direction)
    const pOff = 1;
    ctx.fillStyle = '#1a1a2e';
    ctx.beginPath();
    ctx.arc(eye1x + dir.x * pOff, eye1y + dir.y * pOff, pupilR, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(eye2x + dir.x * pOff, eye2y + dir.y * pOff, pupilR, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawFood(timestamp) {
    if (!food) return;

    const pulse = Math.sin(timestamp / 200) * 0.12 + 1;
    const cx = food.x * CELL_SIZE + CELL_SIZE / 2;
    const cy = food.y * CELL_SIZE + CELL_SIZE / 2;
    const r = (CELL_SIZE / 2 - 3) * pulse;

    ctx.save();
    ctx.shadowColor = 'rgba(236, 72, 153, 0.6)';
    ctx.shadowBlur = 16;

    const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    gradient.addColorStop(0, '#f472b6');
    gradient.addColorStop(0.7, '#ec4899');
    gradient.addColorStop(1, '#db2777');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.beginPath();
    ctx.arc(cx - r * 0.2, cy - r * 0.2, r * 0.35, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawBonusFood(timestamp) {
    if (!bonusFood) return;

    const blink = bonusTicks < 20 ? (Math.sin(timestamp / 60) > 0 ? 1 : 0.3) : 1;
    const pulse = Math.sin(timestamp / 150) * 0.15 + 1;
    const cx = bonusFood.x * CELL_SIZE + CELL_SIZE / 2;
    const cy = bonusFood.y * CELL_SIZE + CELL_SIZE / 2;
    const r = (CELL_SIZE / 2 - 2) * pulse;

    ctx.save();
    ctx.globalAlpha = blink;
    ctx.shadowColor = 'rgba(245, 158, 11, 0.6)';
    ctx.shadowBlur = 20;

    const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    gradient.addColorStop(0, '#fbbf24');
    gradient.addColorStop(0.6, '#f59e0b');
    gradient.addColorStop(1, '#d97706');
    ctx.fillStyle = gradient;

    drawStar(cx, cy, 5, r, r * 0.5);

    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.beginPath();
    ctx.arc(cx - 1, cy - 2, r * 0.25, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawStar(cx, cy, spikes, outerR, innerR) {
    let rot = (Math.PI / 2) * 3;
    const step = Math.PI / spikes;
    ctx.beginPath();
    ctx.moveTo(cx, cy - outerR);
    for (let i = 0; i < spikes; i++) {
      ctx.lineTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
      rot += step;
      ctx.lineTo(cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR);
      rot += step;
    }
    ctx.lineTo(cx, cy - outerR);
    ctx.closePath();
    ctx.fill();
  }

  // ─── Main Loop ───────────────────────────────────────────────
  function gameLoop(timestamp) {
    animFrame = requestAnimationFrame(gameLoop);

    if (gameState === 'PLAYING') {
      const interval = getTickInterval();
      const elapsed = timestamp - lastTick;

      if (elapsed >= interval) {
        tick();
        lastTick = timestamp - (elapsed % interval); // keep remainder for consistent timing
      }

      // Smooth interpolation 0..1 between ticks
      const sinceLastTick = timestamp - lastTick;
      moveProgress = Math.min(sinceLastTick / interval, 1);
    }

    // Compute interpolated positions
    computeRenderPositions(moveProgress);

    // Draw
    drawGrid();

    if (gameState === 'PLAYING' || gameState === 'PAUSED' || gameState === 'GAMEOVER') {
      drawSnakeBody();
      drawFood(timestamp);
      drawBonusFood(timestamp);
    }

    updateParticles();
    drawParticles();
  }

  // ─── Input Handling ──────────────────────────────────────────
  function handleDirection(dir) {
    if (gameState !== 'PLAYING') return;

    if (inputQueue.length < 2) {
      const lastDir = inputQueue.length > 0 ? inputQueue[inputQueue.length - 1] : direction;
      if (dir.x + lastDir.x !== 0 || dir.y + lastDir.y !== 0) {
        inputQueue.push(dir);
      }
    }
  }

  document.addEventListener('keydown', (e) => {
    switch (e.key) {
      case 'ArrowUp': case 'w': case 'W':
        e.preventDefault(); handleDirection(DIRECTIONS.UP); break;
      case 'ArrowDown': case 's': case 'S':
        e.preventDefault(); handleDirection(DIRECTIONS.DOWN); break;
      case 'ArrowLeft': case 'a': case 'A':
        e.preventDefault(); handleDirection(DIRECTIONS.LEFT); break;
      case 'ArrowRight': case 'd': case 'D':
        e.preventDefault(); handleDirection(DIRECTIONS.RIGHT); break;
      case ' ':
        e.preventDefault();
        if (gameState === 'START') startGame();
        else if (gameState === 'GAMEOVER') restartGame();
        else if (gameState === 'PLAYING') pauseGame();
        else if (gameState === 'PAUSED') resumeGame();
        break;
      case 'Escape':
        e.preventDefault();
        if (gameState === 'PLAYING') pauseGame();
        else if (gameState === 'PAUSED') resumeGame();
        break;
    }
  });

  // Mobile d-pad
  ['btn-up', 'btn-down', 'btn-left', 'btn-right'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const dir = id === 'btn-up' ? DIRECTIONS.UP
      : id === 'btn-down' ? DIRECTIONS.DOWN
      : id === 'btn-left' ? DIRECTIONS.LEFT
      : DIRECTIONS.RIGHT;
    el.addEventListener('touchstart', (e) => { e.preventDefault(); handleDirection(dir); });
    el.addEventListener('click', () => handleDirection(dir));
  });

  // Swipe support on canvas
  let touchStartX = 0, touchStartY = 0;
  canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: false });

  canvas.addEventListener('touchend', (e) => {
    e.preventDefault();
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      handleDirection(dx > 0 ? DIRECTIONS.RIGHT : DIRECTIONS.LEFT);
    } else {
      handleDirection(dy > 0 ? DIRECTIONS.DOWN : DIRECTIONS.UP);
    }
  }, { passive: false });

  // ─── Game State Transitions ──────────────────────────────────
  function startGame() {
    initGame();
    gameState = 'PLAYING';
    startOverlay.classList.remove('active');
    gameoverOverlay.classList.remove('active');
    pauseBtn.textContent = '⏸';
    lastTick = performance.now();
  }

  function restartGame() {
    initGame();
    gameState = 'PLAYING';
    gameoverOverlay.classList.remove('active');
    pauseBtn.textContent = '⏸';
    lastTick = performance.now();
  }

  function pauseGame() {
    gameState = 'PAUSED';
    pauseIndicator.classList.add('active');
    pauseBtn.textContent = '▶';
  }

  function resumeGame() {
    gameState = 'PLAYING';
    pauseIndicator.classList.remove('active');
    pauseBtn.textContent = '⏸';
    lastTick = performance.now();
  }

  startBtn.addEventListener('click', startGame);
  restartBtn.addEventListener('click', restartGame);

  // Pause button (mobile)
  // Pause button (mobile)
  pauseBtn.addEventListener('click', () => {
    if (gameState === 'PLAYING') pauseGame();
    else if (gameState === 'PAUSED') resumeGame();
  });

  // ─── Initialize ──────────────────────────────────────────────
  setupCanvas();
  initGame();
  moveProgress = 1;
  drawGrid();
  animFrame = requestAnimationFrame(gameLoop);

  // Responsive scaling — measure actual available space
  function handleResize() {
    const isMobile = window.innerWidth <= 600;
    const viewW = window.innerWidth;
    const viewH = window.visualViewport ? window.visualViewport.height : window.innerHeight;

    // Measure actual heights of non-canvas elements
    const header = document.querySelector('.game-header');
    const controls = document.getElementById('mobile-controls');
    const container = document.querySelector('.game-container');

    const containerStyle = getComputedStyle(container);
    const containerPadY = parseFloat(containerStyle.paddingTop) + parseFloat(containerStyle.paddingBottom);
    const containerGap = parseFloat(containerStyle.gap) || 8;

    const headerH = header ? header.offsetHeight : 0;
    const controlsH = (isMobile && controls) ? controls.offsetHeight : 0;

    // Wrapper has padding (border glow) + inner has padding
    const wrapperPad = isMobile ? 2 * 2 : 3 * 2;  // padding both sides
    const innerPad = isMobile ? 6 * 2 : 12 * 2;
    const extraChrome = wrapperPad + innerPad;

    const usedH = headerH + controlsH + containerPadY + containerGap * (isMobile ? 2 : 1) + extraChrome;
    const availH = viewH - usedH - 10; // 10px safety margin
    const availW = viewW - (isMobile ? 20 : 50) - extraChrome;

    const scale = Math.min(1, availW / CANVAS_SIZE, availH / CANVAS_SIZE);

    const displaySize = Math.floor(CANVAS_SIZE * scale);
    canvas.style.width = displaySize + 'px';
    canvas.style.height = displaySize + 'px';
    pCanvas.style.width = displaySize + 'px';
    pCanvas.style.height = displaySize + 'px';
  }

  window.addEventListener('resize', handleResize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', handleResize);
  }
  // Run after fonts load so header height is correct
  handleResize();
  document.fonts?.ready?.then(handleResize);
})();

