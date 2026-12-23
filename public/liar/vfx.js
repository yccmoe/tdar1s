// Full-screen Canvas Particle Engine:
// - Playing Card Confetti Cannon on Live Bullet Elimination (Spec 6)
// - Gold & Card Victory Celebration Burst

const CARD_FACES = [
  { rank: "K", suit: "♠", red: false },
  { rank: "Q", suit: "♥", red: true },
  { rank: "J", suit: "♦", red: true },
  { rank: "A", suit: "♣", red: false },
  { rank: "2", suit: "♥", red: true },
  { rank: "K", suit: "♦", red: true },
  { rank: "A", suit: "♠", red: false },
  { rank: "★", suit: "J", red: true },
];

export class VfxCanvas {
  constructor(canvasEl) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext("2d");
    this.particles = [];
    this.rafId = null;
    this.lastTs = 0;

    this.resize = this.resize.bind(this);
    this.tick = this.tick.bind(this);
    window.addEventListener("resize", this.resize);
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /**
   * Spec 6: Playing cards burst upward like confetti from the eliminated player's seat
   * and flutter down across the viewport.
   */
  burstCardConfetti(originX, originY, count = 52) {
    const x = Number.isFinite(originX) ? originX : this.width * 0.5;
    const y = Number.isFinite(originY) ? originY : this.height * 0.4;

    for (let i = 0; i < count; i++) {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.45;
      const speed = 260 + Math.random() * 520;
      const face = CARD_FACES[i % CARD_FACES.length];
      const isBack = Math.random() < 0.25;

      this.particles.push({
        type: "card",
        x: x + (Math.random() - 0.5) * 26,
        y: y + (Math.random() - 0.5) * 16,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 140,
        gravity: 480 + Math.random() * 200,
        drag: 0.985,
        w: 20 + Math.random() * 10,
        h: 28 + Math.random() * 14,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 9,
        flipPhase: Math.random() * Math.PI * 2,
        flipSpeed: 4 + Math.random() * 7,
        swayPhase: Math.random() * Math.PI * 2,
        swayAmp: 35 + Math.random() * 55,
        face,
        isBack,
        life: 0,
        maxLife: 2.6 + Math.random() * 1.4,
      });
    }

    // Add brass/gold sparks for gunshot confetti pop
    for (let i = 0; i < 24; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 120 + Math.random() * 380;
      this.particles.push({
        type: "spark",
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 80,
        gravity: 340,
        drag: 0.95,
        size: 3 + Math.random() * 4,
        color: i % 3 === 0 ? "#f4d37e" : i % 3 === 1 ? "#e64b5b" : "#f7efe0",
        life: 0,
        maxLife: 0.9 + Math.random() * 0.7,
      });
    }

    this._ensureRunning();
  }

  /** Victory fanfare shower from top of screen */
  burstVictory() {
    this.burstCardConfetti(this.width * 0.25, this.height * 0.32, 28);
    this.burstCardConfetti(this.width * 0.75, this.height * 0.32, 28);
  }

  _ensureRunning() {
    if (this.rafId === null) {
      this.lastTs = performance.now();
      this.rafId = requestAnimationFrame(this.tick);
    }
  }

  tick(ts) {
    const dt = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;

    this.ctx.clearRect(0, 0, this.width, this.height);

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife || p.y > this.height + 80) {
        this.particles.splice(i, 1);
        continue;
      }

      const dragFactor = Math.pow(p.drag, dt * 60);
      p.vx *= dragFactor;
      p.vy = p.vy * dragFactor + p.gravity * dt;

      if (p.type === "card") {
        p.swayPhase += dt * 3.5;
        p.x += (p.vx + Math.sin(p.swayPhase) * p.swayAmp) * dt;
        p.y += p.vy * dt;
        p.rot += p.vRot * dt;
        p.flipPhase += p.flipSpeed * dt;

        const alpha =
          p.life > p.maxLife - 0.6
            ? Math.max(0, (p.maxLife - p.life) / 0.6)
            : 1;
        this._drawMiniCard(p, alpha);
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const alpha = Math.max(0, 1 - p.life / p.maxLife);
        this.ctx.save();
        this.ctx.globalAlpha = alpha;
        this.ctx.fillStyle = p.color;
        this.ctx.translate(p.x, p.y);
        this.ctx.rotate(p.life * 8);
        this.ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.7);
        this.ctx.restore();
      }
    }

    if (this.particles.length > 0) {
      this.rafId = requestAnimationFrame(this.tick);
    } else {
      this.rafId = null;
      this.ctx.clearRect(0, 0, this.width, this.height);
    }
  }

  _drawMiniCard(p, alpha) {
    const ctx = this.ctx;
    const scaleX = Math.cos(p.flipPhase);
    const showBack = p.isBack ? scaleX >= 0 : scaleX < 0;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.scale(Math.max(0.14, Math.abs(scaleX)), 1);

    const hw = p.w / 2;
    const hh = p.h / 2;

    // Card body
    ctx.beginPath();
    ctx.roundRect(-hw, -hh, p.w, p.h, 3.5);
    if (showBack) {
      ctx.fillStyle = "#7a1b26";
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = "#f2e6cf";
      ctx.stroke();

      ctx.strokeStyle = "rgba(220, 180, 96, 0.7)";
      ctx.lineWidth = 0.9;
      ctx.strokeRect(-hw + 3, -hh + 3, p.w - 6, p.h - 6);
    } else {
      ctx.fillStyle = "#f7f1e3";
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = "#d5c7ab";
      ctx.stroke();

      ctx.fillStyle = p.face.red ? "#c82337" : "#181d26";
      ctx.font = `700 ${Math.round(p.w * 0.56)}px Georgia, serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(p.face.rank, 0, -p.h * 0.12);
      ctx.font = `${Math.round(p.w * 0.48)}px sans-serif`;
      ctx.fillText(p.face.suit, 0, p.h * 0.22);
    }

    ctx.restore();
  }
}
