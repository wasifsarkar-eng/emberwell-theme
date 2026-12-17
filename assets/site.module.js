
/* ==================================================================
   BLOCK 1 — SPRING ENGINE
   Inline critically-damped-capable integrator. Everything on the page
   that moves is driven by these, off one shared rAF loop.
   ================================================================== */
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if (REDUCED) document.documentElement.classList.add('no-motion');

/* ------------------------------------------------------------------
   FAILSAFE
   Everything below is spring-driven, and the page holds its "out" state
   from first paint. If any script error breaks that chain the visitor
   would be left staring at the preloader, so: always release the
   overlay, and on a hard error force every held element visible.
   ------------------------------------------------------------------ */
let released = false;
function clearIntroOverlay() {
  document.body.classList.remove('is-loading');
  document.body.style.overflow = '';
  const overlay = document.getElementById('intro');
  if (overlay) overlay.remove();
}
function forceEverythingVisible() {
  if (released) return;
  released = true;
  clearIntroOverlay();
  const held = document.querySelectorAll(
    '[data-reveal], .letter, .word, .nav, .hero__eyebrow, .hero__cta, .hero__scrollcue, .stats, .enquiry, .rule'
  );
  held.forEach((el) => {
    el.style.opacity = '1';
    el.style.transform = 'none';
    el.style.filter = 'none';
  });
}
window.addEventListener('error', forceEverythingVisible);
window.addEventListener('unhandledrejection', forceEverythingVisible);
// belt and braces: never leave the overlay up for more than 9 seconds
setTimeout(clearIntroOverlay, 9000);

const activeSprings = new Set();

class Spring {
  constructor(value = 0, config) {
    this.value = value; this.target = value; this.velocity = 0;
    this.config = { tension: 100, friction: 20, mass: 1, precision: 0.01 };
    if (config) Object.assign(this.config, config);
    this.done = true; this.onUpdate = null; this._onRest = null;
  }
  set(v) {
    this.value = v; this.target = v; this.velocity = 0; this.done = true;
    this._onRest = null; activeSprings.delete(this);
    if (this.onUpdate) this.onUpdate(v);
  }
  animate(target, config, onRest) {
    if (config) Object.assign(this.config, config);
    this.target = target; this._onRest = onRest || null;
    if (REDUCED) {
      this.value = target; this.velocity = 0; this.done = true;
      activeSprings.delete(this);
      if (this.onUpdate) this.onUpdate(this.value);
      const cb = this._onRest; this._onRest = null;
      if (cb) cb();
      return;
    }
    this.done = false; activeSprings.add(this);
  }
  tick(dt) {
    const { tension, friction, mass, precision } = this.config;
    let remaining = Math.min(dt, 0.064);
    const h = 1 / 1000;
    while (remaining > 0) {
      const s = Math.min(h, remaining);
      remaining -= s;
      const a = (-tension * (this.value - this.target) - friction * this.velocity) / mass;
      this.velocity += a * s;
      this.value += this.velocity * s;
    }
    if (Math.abs(this.value - this.target) < precision &&
        Math.abs(this.velocity) < precision * 10) {
      this.value = this.target; this.velocity = 0; this.done = true;
    }
  }
}

function tickSprings(dt) {
  activeSprings.forEach((s) => {
    s.tick(dt);
    if (s.onUpdate) s.onUpdate(s.value);
    if (s.done) {
      activeSprings.delete(s);
      const cb = s._onRest; s._onRest = null;
      if (cb) cb();
    }
  });
}

function later(ms, fn) { if (REDUCED || ms <= 0) fn(); else setTimeout(fn, ms); }

function springTo({ from = 0, to = 1, config, delay = 0, onUpdate, onRest }) {
  const s = new Spring(from, config);
  s.onUpdate = onUpdate;
  if (onUpdate) onUpdate(from);
  later(delay, () => s.animate(to, config, onRest));
  return s;
}

/* ==================================================================
   BLOCK 2 — COPY & TEXT SPLITTING
   ================================================================== */
/* Hero headline + lead are read from the DOM (the [data-copy] slots) so the
   content pipeline can personalise them — see the host section below. */

/* Letters are grouped inside per-word wrappers so a line can only break
   between words — splitting into bare inline-blocks removes every soft
   wrap opportunity and lets long headlines overflow on narrow screens. */
function splitLetters(host, text) {
  const letters = [];
  const words = text.split(' ');
  words.forEach((word, wi) => {
    const wrap = document.createElement('span');
    wrap.className = 'lwrap';
    for (const ch of word) {
      const span = document.createElement('span');
      span.className = 'letter';
      span.textContent = ch;
      wrap.appendChild(span);
      letters.push(span);
    }
    host.appendChild(wrap);
    if (wi < words.length - 1) host.appendChild(document.createTextNode(' '));
  });
  return letters;
}

function splitWords(host, text) {
  const words = [];
  const parts = text.split(/\s+/).filter(Boolean);
  parts.forEach((w, i) => {
    const span = document.createElement('span');
    span.className = 'word';
    span.textContent = w;
    host.appendChild(span);
    if (i < parts.length - 1) host.appendChild(document.createTextNode(' '));
    words.push(span);
  });
  return words;
}

const heroLineHosts = document.querySelectorAll('.hero__line');
/* Read the slot text straight off the DOM, then clear the host so the
   letter-splitter rebuilds it — works for the default copy and for any
   content the pipeline substitutes into these [data-copy] slots. */
const HERO_LINES = Array.prototype.map.call(heroLineHosts, (el) => (el.textContent || '').trim());
Array.prototype.forEach.call(heroLineHosts, (el, i) => { el.setAttribute('aria-label', HERO_LINES[i]); el.textContent = ''; });
const heroLettersA = splitLetters(heroLineHosts[0], HERO_LINES[0]);
const heroLettersB = splitLetters(heroLineHosts[1], HERO_LINES[1]);

const heroLeadEl = document.getElementById('heroLead');
const HERO_LEAD = (heroLeadEl.textContent || '').trim();
heroLeadEl.setAttribute('aria-label', HERO_LEAD);
heroLeadEl.textContent = '';
const heroLeadWords = splitWords(heroLeadEl, HERO_LEAD);

/* ==================================================================
   BLOCK 3 — WEBGL2 FLUID (hearth smoke)
   Pavel Dobryakov's WebGL-Fluid-Simulation (MIT), trimmed: no bloom,
   no dithering, no internal rAF. The caller drives frames; ink enters
   only through splat(). One custom composite shader warps the video
   by the velocity field and grades it toward ember.
   ================================================================== */
const FLUID_CONFIG = {
  simResolution: 200, dyeResolution: 512, densityDissipation: 0.93,
  velocityDissipation: 0.96, pressureDissipation: 0.8, pressureIterations: 20,
  curl: 42, splatRadius: 0.16
};

const VERTEX_SHADER = `#version 300 es
precision highp float;
in vec2 aPosition;
out vec2 vUv; out vec2 vL; out vec2 vR; out vec2 vT; out vec2 vB;
uniform vec2 texelSize;
void main () {
  vUv = aPosition * 0.5 + 0.5;
  vL = vUv - vec2(texelSize.x, 0.0);
  vR = vUv + vec2(texelSize.x, 0.0);
  vT = vUv + vec2(0.0, texelSize.y);
  vB = vUv - vec2(0.0, texelSize.y);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const FRAG_HEADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv; in vec2 vL; in vec2 vR; in vec2 vT; in vec2 vB;
out vec4 fragColor;
`;

const S = {
  clear: `
uniform sampler2D uTexture; uniform float value;
void main () { fragColor = value * texture(uTexture, vUv); }`,

  splat: `
uniform sampler2D uTarget; uniform float aspectRatio;
uniform vec3 color; uniform vec2 point; uniform float radius;
void main () {
  vec2 p = vUv - point.xy;
  p.x *= aspectRatio;
  vec3 splat = exp(-dot(p, p) / radius) * color;
  vec3 base = texture(uTarget, vUv).xyz;
  fragColor = vec4(base + splat, 1.0);
}`,

  advection: `
uniform sampler2D uVelocity; uniform sampler2D uSource;
uniform vec2 texelSize; uniform float dt; uniform float dissipation;
void main () {
  vec2 coord = vUv - dt * texture(uVelocity, vUv).xy * texelSize;
  fragColor = dissipation * texture(uSource, coord);
  fragColor.a = 1.0;
}`,

  advectionManual: `
uniform sampler2D uVelocity; uniform sampler2D uSource;
uniform vec2 texelSize; uniform vec2 dyeTexelSize;
uniform float dt; uniform float dissipation;
vec4 bilerp (sampler2D sam, vec2 uv, vec2 tsize) {
  vec2 st = uv / tsize - 0.5;
  vec2 iuv = floor(st); vec2 fuv = fract(st);
  vec4 a = texture(sam, (iuv + vec2(0.5, 0.5)) * tsize);
  vec4 b = texture(sam, (iuv + vec2(1.5, 0.5)) * tsize);
  vec4 c = texture(sam, (iuv + vec2(0.5, 1.5)) * tsize);
  vec4 d = texture(sam, (iuv + vec2(1.5, 1.5)) * tsize);
  return mix(mix(a, b, fuv.x), mix(c, d, fuv.x), fuv.y);
}
void main () {
  vec2 coord = vUv - dt * bilerp(uVelocity, vUv, texelSize).xy * texelSize;
  fragColor = dissipation * bilerp(uSource, coord, dyeTexelSize);
  fragColor.a = 1.0;
}`,

  divergence: `
uniform sampler2D uVelocity;
void main () {
  float L = texture(uVelocity, vL).x; float R = texture(uVelocity, vR).x;
  float T = texture(uVelocity, vT).y; float B = texture(uVelocity, vB).y;
  vec2 C = texture(uVelocity, vUv).xy;
  if (vL.x < 0.0) { L = -C.x; }
  if (vR.x > 1.0) { R = -C.x; }
  if (vT.y > 1.0) { T = -C.y; }
  if (vB.y < 0.0) { B = -C.y; }
  fragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
}`,

  curl: `
uniform sampler2D uVelocity;
void main () {
  float L = texture(uVelocity, vL).y; float R = texture(uVelocity, vR).y;
  float T = texture(uVelocity, vT).x; float B = texture(uVelocity, vB).x;
  fragColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
}`,

  vorticity: `
uniform sampler2D uVelocity; uniform sampler2D uCurl;
uniform float curl; uniform float dt;
void main () {
  float L = texture(uCurl, vL).x; float R = texture(uCurl, vR).x;
  float T = texture(uCurl, vT).x; float B = texture(uCurl, vB).x;
  float C = texture(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 0.0001;
  force *= curl * C;
  force.y *= -1.0;
  vec2 vel = texture(uVelocity, vUv).xy;
  fragColor = vec4(vel + force * dt, 0.0, 1.0);
}`,

  pressure: `
uniform sampler2D uPressure; uniform sampler2D uDivergence;
void main () {
  float L = texture(uPressure, vL).x; float R = texture(uPressure, vR).x;
  float T = texture(uPressure, vT).x; float B = texture(uPressure, vB).x;
  float divergence = texture(uDivergence, vUv).x;
  fragColor = vec4((L + R + B + T - divergence) * 0.25, 0.0, 0.0, 1.0);
}`,

  gradientSubtract: `
uniform sampler2D uPressure; uniform sampler2D uVelocity;
void main () {
  float L = texture(uPressure, vL).x; float R = texture(uPressure, vR).x;
  float T = texture(uPressure, vT).x; float B = texture(uPressure, vB).x;
  vec2 velocity = texture(uVelocity, vUv).xy;
  velocity.xy -= vec2(R - L, T - B);
  fragColor = vec4(velocity, 0.0, 1.0);
}`,

  coals: `
uniform float uTime;
uniform vec2 uRes;

float hash21 (vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise (vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm (vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; }
  return s;
}

void main () {
  vec2 uv = vUv;                       // y up: 0 at the hearth floor
  float t = uTime;
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 p = vec2(uv.x * aspect, uv.y);

  // ---- coal bed, squashed with depth so it reads as receding ----
  float bedTop = 0.40;
  float bed = 1.0 - smoothstep(0.0, bedTop, uv.y);
  float persp = 1.0 / (0.12 + uv.y * 2.4);
  vec2 cp = vec2(p.x * persp * 0.85, uv.y * persp * 0.5);

  float lumps  = fbm(cp * 3.0);           // individual coals
  float crust  = fbm(cp * 9.0 + 31.7);    // ash crust and cracks between them
  float breath = fbm(cp * 1.15 + vec2(t * 0.06, t * 0.035));  // heat migrating

  float ember = smoothstep(0.30, 0.88, lumps * 0.48 + breath * 0.72);
  ember *= 1.0 - smoothstep(0.44, 0.80, crust);
  ember *= bed;

  // ---- flame licking off the bed ----
  vec2 fp = vec2(p.x * 2.6, uv.y * 1.6 - t * 0.62);
  float flame = fbm(fp + fbm(fp * 0.55) * 1.0);
  flame = smoothstep(0.44, 0.96, flame);
  float fall = 1.0 - smoothstep(0.0, 0.66, uv.y);
  flame *= fall * fall;
  flame *= 0.5 + 0.5 * fbm(vec2(p.x * 1.3, t * 0.3));

  // ---- smoke drawn up the flue ----
  vec2 sp = vec2(p.x * 1.05 + t * 0.015, uv.y * 0.85 - t * 0.16);
  float smoke = fbm(sp * 1.7 + fbm(sp) * 1.1) * smoothstep(0.10, 0.95, uv.y);

  vec3 c = vec3(0.050, 0.040, 0.035);                        // soot
  c += vec3(0.84, 0.22, 0.05) * ember * 1.22;                // deep red body
  c += vec3(0.97, 0.60, 0.19) * pow(ember, 2.3) * 1.25;      // orange core
  c += vec3(1.00, 0.93, 0.74) * pow(ember, 7.0) * 0.70;      // white-hot centres
  c += vec3(0.95, 0.44, 0.11) * flame * 0.58;
  c += vec3(0.30, 0.29, 0.29) * smoke * 0.14;
  c += vec3(0.52, 0.19, 0.05) * pow(bed, 2.0) * 0.28;        // glow lifting off

  vec2 d = uv - 0.5;
  c *= 1.0 - dot(d, d) * 0.80;

  fragColor = vec4(c, 1.0);
}`,

  composite: `
uniform sampler2D uDye; uniform sampler2D uVideo; uniform sampler2D uVelocity;
uniform vec2 texelSize; uniform vec2 uSimTexel;
uniform vec2 uVideoScale; uniform vec2 uVideoOffset;
uniform float uWarp; uniform float uAberration;
uniform vec3 uShadow; uniform vec3 uHighlight; uniform float uGrade;

vec2 cover (vec2 uv) { return uv * uVideoScale + uVideoOffset; }

const float MAX_DISPLACEMENT = 0.035;

void main () {
  vec3 dye = texture(uDye, vUv).rgb;
  float mask = smoothstep(0.015, 0.32, max(dye.r, max(dye.g, dye.b)));

  vec2 flow = texture(uVelocity, vUv).xy * uSimTexel * uWarp;
  float distance = length(flow);
  if (distance > MAX_DISPLACEMENT) flow *= MAX_DISPLACEMENT / distance;

  vec2 displacement = flow * mask;
  float strength = clamp(length(displacement) / MAX_DISPLACEMENT, 0.0, 1.0);
  vec2 shift = displacement * uAberration;

  vec3 media;
  media.r = texture(uVideo, cover(vUv + displacement + shift)).r;
  media.g = texture(uVideo, cover(vUv + displacement)).g;
  media.b = texture(uVideo, cover(vUv + displacement - shift)).b;

  // duotone grade — the night sky becomes an ember field
  float lum = dot(media, vec3(0.299, 0.587, 0.114));
  vec3 graded = mix(uShadow, uHighlight, pow(clamp(lum, 0.0, 1.0), 0.78));
  media = mix(media, graded, uGrade);

  media += (media - vec3(dot(media, vec3(0.299, 0.587, 0.114)))) * strength * 0.55;

  vec3 L = texture(uDye, vL).rgb;
  vec3 R = texture(uDye, vR).rgb;
  vec3 T = texture(uDye, vT).rgb;
  vec3 B = texture(uDye, vB).rgb;
  vec3 C = dye;
  float dx = length(R) - length(L);
  float dy = length(T) - length(B);
  vec3 n = normalize(vec3(dx, dy, length(texelSize)));
  float diffuse = clamp(dot(n, vec3(0.0, 0.0, 1.0)) + 0.7, 0.7, 1.0);
  C *= diffuse;

  fragColor = vec4(media + C, 1.0);
}`
};

function createFluid(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: true, depth: false, stencil: false,
    antialias: false, preserveDrawingBuffer: false
  });
  if (!gl) return null;
  if (!gl.getExtension('EXT_color_buffer_float')) return null;
  const linear = !!gl.getExtension('OES_texture_float_linear');

  gl.clearColor(0, 0, 0, 0);
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);

  const texType = gl.HALF_FLOAT;
  const filtering = linear ? gl.LINEAR : gl.NEAREST;

  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(sh));
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER);

  const programFrom = (src) => {
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_HEADER + src);
    const program = gl.createProgram();
    gl.attachShader(program, vs); gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, 'aPosition');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) console.warn(gl.getProgramInfoLog(program));
    const uniforms = {};
    const n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(program, i).name;
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, uniforms, bind() { gl.useProgram(program); } };
  };

  const P = {
    clear: programFrom(S.clear),
    splat: programFrom(S.splat),
    advection: programFrom(linear ? S.advection : S.advectionManual),
    divergence: programFrom(S.divergence),
    curl: programFrom(S.curl),
    vorticity: programFrom(S.vorticity),
    pressure: programFrom(S.pressure),
    gradientSubtract: programFrom(S.gradientSubtract),
    coals: programFrom(S.coals),
    composite: programFrom(S.composite)
  };

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);

  const blit = (target) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
  };

  function createFBO(w, h, internalFormat, format, type, param) {
    gl.activeTexture(gl.TEXTURE0);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, param);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, param);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, type, null);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return {
      texture, fbo, width: w, height: h, texelSizeX: 1 / w, texelSizeY: 1 / h,
      attach(id) { gl.activeTexture(gl.TEXTURE0 + id); gl.bindTexture(gl.TEXTURE_2D, texture); return id; }
    };
  }

  function createDoubleFBO(w, h, iF, f, t, p) {
    let a = createFBO(w, h, iF, f, t, p);
    let b = createFBO(w, h, iF, f, t, p);
    return {
      width: w, height: h, texelSizeX: 1 / w, texelSizeY: 1 / h,
      get read() { return a; }, set read(v) { a = v; },
      get write() { return b; }, set write(v) { b = v; },
      swap() { const t2 = a; a = b; b = t2; }
    };
  }

  function getResolution(res) {
    let aspect = gl.drawingBufferWidth / gl.drawingBufferHeight;
    if (aspect < 1) aspect = 1 / aspect;
    const min = Math.round(res);
    const max = Math.round(res * aspect);
    return gl.drawingBufferWidth > gl.drawingBufferHeight
      ? { width: max, height: min } : { width: min, height: max };
  }

  let dye, velocity, divergenceFBO, curlFBO, pressure, sceneFBO;
  function initFramebuffers() {
    const sim = getResolution(FLUID_CONFIG.simResolution);
    const dyeRes = getResolution(FLUID_CONFIG.dyeResolution);
    dye = createDoubleFBO(dyeRes.width, dyeRes.height, gl.RGBA16F, gl.RGBA, texType, filtering);
    velocity = createDoubleFBO(sim.width, sim.height, gl.RG16F, gl.RG, texType, filtering);
    divergenceFBO = createFBO(sim.width, sim.height, gl.R16F, gl.RED, texType, gl.NEAREST);
    curlFBO = createFBO(sim.width, sim.height, gl.R16F, gl.RED, texType, gl.NEAREST);
    pressure = createDoubleFBO(sim.width, sim.height, gl.R16F, gl.RED, texType, gl.NEAREST);

    // the hearth is drawn here, then warped by the composite pass
    const sw = Math.max(320, Math.min(1280, Math.round(gl.drawingBufferWidth * 0.6)));
    const sh = Math.max(200, Math.round(sw * gl.drawingBufferHeight / gl.drawingBufferWidth));
    sceneFBO = createFBO(sw, sh, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
  }

  let videoTexture = null, videoBlocked = false, cachedStill = null;
  function uploadSource(video, isStill) {
    if (videoBlocked) return false;
    // a photo only needs uploading once — re-sending it every frame would
    // push a multi-megapixel texture 60 times a second for no reason
    if (isStill && cachedStill === video && videoTexture) {
      gl.activeTexture(gl.TEXTURE0 + 2);
      gl.bindTexture(gl.TEXTURE_2D, videoTexture);
      return true;
    }
    try {
      if (!videoTexture) {
        videoTexture = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + 2);
        gl.bindTexture(gl.TEXTURE_2D, videoTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
      gl.activeTexture(gl.TEXTURE0 + 2);
      gl.bindTexture(gl.TEXTURE_2D, videoTexture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      if (isStill) cachedStill = video;
      return true;
    } catch (err) {
      videoBlocked = true;
      return false;
    }
  }

  let cssW = 1, cssH = 1;

  function splat(x, y, dx, dy, color) {
    const p = P.splat;
    gl.viewport(0, 0, velocity.width, velocity.height);
    p.bind();
    gl.uniform1i(p.uniforms.uTarget, velocity.read.attach(0));
    gl.uniform1f(p.uniforms.aspectRatio, cssW / cssH);
    gl.uniform2f(p.uniforms.point, x / cssW, 1 - y / cssH);
    gl.uniform3f(p.uniforms.color, dx, -dy, 1);
    gl.uniform1f(p.uniforms.radius, FLUID_CONFIG.splatRadius / 100);
    blit(velocity.write); velocity.swap();

    gl.viewport(0, 0, dye.width, dye.height);
    gl.uniform1i(p.uniforms.uTarget, dye.read.attach(0));
    gl.uniform3f(p.uniforms.color, color.r, color.g, color.b);
    blit(dye.write); dye.swap();
  }

  function step(dt) {
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, velocity.width, velocity.height);

    P.curl.bind();
    gl.uniform2f(P.curl.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(P.curl.uniforms.uVelocity, velocity.read.attach(0));
    blit(curlFBO);

    P.vorticity.bind();
    gl.uniform2f(P.vorticity.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(P.vorticity.uniforms.uVelocity, velocity.read.attach(0));
    gl.uniform1i(P.vorticity.uniforms.uCurl, curlFBO.attach(1));
    gl.uniform1f(P.vorticity.uniforms.curl, FLUID_CONFIG.curl);
    gl.uniform1f(P.vorticity.uniforms.dt, dt);
    blit(velocity.write); velocity.swap();

    P.divergence.bind();
    gl.uniform2f(P.divergence.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(P.divergence.uniforms.uVelocity, velocity.read.attach(0));
    blit(divergenceFBO);

    P.clear.bind();
    gl.uniform1i(P.clear.uniforms.uTexture, pressure.read.attach(0));
    gl.uniform1f(P.clear.uniforms.value, FLUID_CONFIG.pressureDissipation);
    blit(pressure.write); pressure.swap();

    P.pressure.bind();
    gl.uniform2f(P.pressure.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(P.pressure.uniforms.uDivergence, divergenceFBO.attach(0));
    for (let i = 0; i < FLUID_CONFIG.pressureIterations; i++) {
      gl.uniform1i(P.pressure.uniforms.uPressure, pressure.read.attach(1));
      blit(pressure.write); pressure.swap();
    }

    P.gradientSubtract.bind();
    gl.uniform2f(P.gradientSubtract.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(P.gradientSubtract.uniforms.uPressure, pressure.read.attach(0));
    gl.uniform1i(P.gradientSubtract.uniforms.uVelocity, velocity.read.attach(1));
    blit(velocity.write); velocity.swap();

    const adv = P.advection;
    adv.bind();
    gl.uniform2f(adv.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    if (!linear) gl.uniform2f(adv.uniforms.dyeTexelSize, velocity.texelSizeX, velocity.texelSizeY);
    const vId = velocity.read.attach(0);
    gl.uniform1i(adv.uniforms.uVelocity, vId);
    gl.uniform1i(adv.uniforms.uSource, vId);
    gl.uniform1f(adv.uniforms.dt, dt);
    gl.uniform1f(adv.uniforms.dissipation, FLUID_CONFIG.velocityDissipation);
    blit(velocity.write); velocity.swap();

    gl.viewport(0, 0, dye.width, dye.height);
    if (!linear) gl.uniform2f(adv.uniforms.dyeTexelSize, dye.texelSizeX, dye.texelSizeY);
    gl.uniform1i(adv.uniforms.uVelocity, velocity.read.attach(0));
    gl.uniform1i(adv.uniforms.uSource, dye.read.attach(1));
    gl.uniform1f(adv.uniforms.dissipation, FLUID_CONFIG.densityDissipation);
    blit(dye.write); dye.swap();
  }

  function render({ videoSource, sourceAspect, sourceIsStill, warp, aberration, time }) {
    let unit, scaleX = 1, scaleY = 1, grade = 0;

    if (videoSource && uploadSource(videoSource, sourceIsStill)) {
      // real photo/footage: object-fit cover. Only a light warm grade so the
      // actual image reads in its own colours (this is a general food/beverage
      // template — a heavy ember duotone only suited the live-fire original).
      unit = 2;
      const canvasAspect = gl.drawingBufferWidth / gl.drawingBufferHeight;
      if (sourceAspect > canvasAspect) scaleX = canvasAspect / sourceAspect;
      else scaleY = sourceAspect / canvasAspect;
      grade = 0.5;
    } else {
      // generated hearth: already full-frame and already the right colour
      gl.viewport(0, 0, sceneFBO.width, sceneFBO.height);
      P.coals.bind();
      gl.uniform1f(P.coals.uniforms.uTime, time);
      gl.uniform2f(P.coals.uniforms.uRes, sceneFBO.width, sceneFBO.height);
      blit(sceneFBO);
      unit = sceneFBO.attach(2);
    }

    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    const p = P.composite;
    p.bind();
    gl.uniform2f(p.uniforms.texelSize, dye.texelSizeX, dye.texelSizeY);
    gl.uniform2f(p.uniforms.uSimTexel, 1 / velocity.width, 1 / velocity.height);
    gl.uniform2f(p.uniforms.uVideoScale, scaleX, scaleY);
    gl.uniform2f(p.uniforms.uVideoOffset, (1 - scaleX) / 2, (1 - scaleY) / 2);
    gl.uniform1f(p.uniforms.uWarp, warp);
    gl.uniform1f(p.uniforms.uAberration, aberration);
    // #14100E → #F7A24B : soot shadows lifting to a coal glow
    gl.uniform3f(p.uniforms.uShadow, 0.078, 0.063, 0.055);
    gl.uniform3f(p.uniforms.uHighlight, 0.969, 0.635, 0.294);
    gl.uniform1f(p.uniforms.uGrade, grade);
    gl.uniform1i(p.uniforms.uDye, dye.read.attach(0));
    gl.uniform1i(p.uniforms.uVelocity, velocity.read.attach(1));
    gl.uniform1i(p.uniforms.uVideo, unit);
    blit(null);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    cssW = Math.max(1, rect.width);
    cssH = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(cssW * dpr));
    const h = Math.max(1, Math.floor(cssH * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w; canvas.height = h;
      initFramebuffers();
      return true;
    }
    return false;
  }

  resize();
  return {
    resize, step, render, splat,
    get width() { return cssW; },
    get height() { return cssH; }
  };
}

/* ==================================================================
   BLOCK 4 — DRIVING THE SMOKE
   ================================================================== */
const FOLLOW_CONFIG  = { tension: 90, friction: 24, mass: 1.3 };
const FADE_CONFIG    = { tension: 24, friction: 22, mass: 1.2 };
const ORBIT_SPEED    = 0.026;
const ORBIT_RADIUS   = 150;
const STIR_STRENGTH  = 9;
const INK_GAIN       = 0.3;
const COLOR_INTERVAL = 120;
const IDLE_TIMEOUT   = 180;
const WARP_STRENGTH  = 0.2;
const ABERRATION     = 0.09;

const WARM_INK = [1.0, 0.604, 0.235];  // #ff9a3c — a live coal
const COOL_INK = [0.475, 0.663, 0.741]; // #79a9bd — smoke leaving the flue

function pickInk() {
  const t = Math.random() < 0.55 ? Math.random() * 0.2 : 0.8 + Math.random() * 0.2;
  return {
    r: (WARM_INK[0] + (COOL_INK[0] - WARM_INK[0]) * t) * INK_GAIN,
    g: (WARM_INK[1] + (COOL_INK[1] - WARM_INK[1]) * t) * INK_GAIN,
    b: (WARM_INK[2] + (COOL_INK[2] - WARM_INK[2]) * t) * INK_GAIN
  };
}

const heroSection = document.getElementById('top');
const heroVideo = document.getElementById('heroVideo');
const fluidCanvas = document.getElementById('fluidCanvas');

// Live-fire hero: the WebGL fluid samples the hero photo as a texture, warps it
// around the cursor and grades it toward ember (see render() grade + composite
// shader). Needs a CORS-enabled/same-origin hero image (crossorigin on the img).
// If the photo can't be sampled it falls back to the generated coal bed.
const HERO_FLUID = true;
const smallOrTouch = window.innerWidth < 768 || !window.matchMedia('(pointer: fine)').matches;
let fluid = null;
if (HERO_FLUID && !smallOrTouch && !REDUCED) fluid = createFluid(fluidCanvas);
if (!fluid) fluidCanvas.style.display = 'none';

const vortex = {
  x: new Spring(0, FOLLOW_CONFIG),
  y: new Spring(0, FOLLOW_CONFIG),
  intensity: new Spring(0, FADE_CONFIG)
};

let hasPointer = false, idle = true, lastMove = 0;
let orbitAngle = 0, orbitStarted = false;
let prevStirX = 0, prevStirY = 0, lastColorAt = 0;
let currentInk = { r: 0, g: 0, b: 0 };
let heroVisible = true;

if (fluid) {
  window.addEventListener('pointermove', (e) => {
    const rect = fluidCanvas.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (!hasPointer) { hasPointer = true; vortex.x.set(x); vortex.y.set(y); }
    lastMove = performance.now();
    if (idle) { idle = false; vortex.intensity.animate(1, FADE_CONFIG); }
    vortex.x.animate(x, FOLLOW_CONFIG);
    vortex.y.animate(y, FOLLOW_CONFIG);
  }, { passive: true });

  const goIdle = () => { idle = true; vortex.intensity.animate(0, FADE_CONFIG); };
  document.addEventListener('pointerleave', goIdle);
  window.addEventListener('blur', goIdle);

  new IntersectionObserver((entries) => {
    heroVisible = entries[0].isIntersecting;
  }, { threshold: 0 }).observe(heroSection);
}

/* ------------------------------------------------------------------
   HERO SOURCE
   null  → the hearth is generated in-shader (no external asset, and the
           cursor stirs real coals).
   "url" → your own footage takes over as the warped source instead.
           A same-origin file or a CORS-enabled host is required, since
           WebGL cannot sample a tainted frame.
   ------------------------------------------------------------------ */
const HERO_VIDEO = null;

let videoReady = false;
if (HERO_VIDEO) {
  heroVideo.hidden = false;
  heroVideo.src = HERO_VIDEO;
  const markReady = () => { videoReady = true; };
  heroVideo.addEventListener('loadeddata', markReady);
  heroVideo.addEventListener('canplay', markReady);
  const tryPlay = () => { const p = heroVideo.play(); if (p && p.catch) p.catch(() => {}); };
  heroVideo.addEventListener('loadedmetadata', tryPlay);
  tryPlay();

  // If the CORS-qualified request is rejected the fluid can't sample the frame,
  // so fall back to the generated hearth and let the plain video sit underneath.
  let corsRetried = false;
  heroVideo.addEventListener('error', () => {
    if (corsRetried) return;
    corsRetried = true;
    heroVideo.removeAttribute('crossorigin');
    heroVideo.src = HERO_VIDEO;
    heroVideo.load();
    tryPlay();
  });
}

/* The hero photo doubles as the WebGL texture, so the fluid warps the
   picture itself. crossorigin is required — WebGL cannot sample a
   tainted image. If it fails to load we fall back to the shader hearth. */
const heroImage = document.getElementById('heroImage');
let heroImageReady = false;
if (heroImage) {
  const ready = () => { heroImageReady = true; };
  if (heroImage.complete && heroImage.naturalWidth) ready();
  heroImage.addEventListener('load', ready);
  // Keep the <img loading="lazy" decoding="async"> in place even on error — removing it used to expose the
  // ember gradient behind it (so a failed photo looked like a fire hero).
  heroImage.addEventListener('error', () => { heroImageReady = false; });
}

/* priority: real footage → hero photo → generated hearth */
function activeSource() {
  if (HERO_VIDEO && videoReady && heroVideo.videoWidth) {
    return { el: heroVideo, aspect: heroVideo.videoWidth / heroVideo.videoHeight, still: false };
  }
  if (heroImageReady && heroImage.naturalWidth) {
    return { el: heroImage, aspect: heroImage.naturalWidth / heroImage.naturalHeight, still: true };
  }
  return null;
}

let lastSimAt = 0;
function driveSmoke(now) {
  if (!fluid || !heroVisible) return;
  fluid.resize();
  if (now - lastSimAt < 15.5) return;
  lastSimAt = now;

  if (!idle && now - lastMove > IDLE_TIMEOUT) {
    idle = true;
    vortex.intensity.animate(0, FADE_CONFIG);
  }

  const intensity = vortex.intensity.value;

  if (intensity > 0.01) {
    orbitAngle += ORBIT_SPEED;
    const radius = Math.min(ORBIT_RADIUS, fluid.width * 0.22, fluid.height * 0.28)
      * (0.72 + 0.28 * Math.sin(orbitAngle * 0.37));
    const stirX = vortex.x.value + Math.cos(orbitAngle) * radius;
    const stirY = vortex.y.value + Math.sin(orbitAngle) * radius;

    if (!orbitStarted) {
      orbitStarted = true;
      prevStirX = stirX; prevStirY = stirY;
      lastColorAt = now; currentInk = pickInk();
    } else {
      if (now - lastColorAt >= COLOR_INTERVAL) { lastColorAt = now; currentInk = pickInk(); }
      fluid.splat(
        stirX, stirY,
        (stirX - prevStirX) * STIR_STRENGTH,
        (stirY - prevStirY) * STIR_STRENGTH,
        { r: currentInk.r * intensity, g: currentInk.g * intensity, b: currentInk.b * intensity }
      );
      prevStirX = stirX; prevStirY = stirY;
    }
  } else {
    orbitStarted = false;
  }

  fluid.step(0.016);
  // Feed the hero photo into the fluid so the shader warps the picture itself
  // (the image ripples/moves around the cursor) and grades it toward ember.
  const source = activeSource();
  fluid.render({
    videoSource: source ? source.el : null,
    sourceAspect: source ? source.aspect : 16 / 9,
    sourceIsStill: source ? source.still : false,
    warp: WARP_STRENGTH * intensity,
    aberration: ABERRATION,
    time: now / 1000
  });
}

/* ==================================================================
   BLOCK 5 — PROCEDURAL PLATES
   Every .plate paints a duotone smoke/ember field with domain-warped
   fBm value noise. Drop a real photo into the sibling <img loading="lazy" decoding="async"> and it
   fades in over the top — the generated plate becomes the fallback.
   ================================================================== */
const PLATE_RAMPS = {
  ember: [[0,[18,12,10]],[.32,[52,20,10]],[.55,[142,48,16]],[.76,[240,78,27]],[.9,[247,162,75]],[1,[248,232,206]]],
  coal:  [[0,[10,8,7]],[.45,[28,22,19]],[.72,[86,40,20]],[.9,[200,63,20]],[1,[247,186,110]]],
  smoke: [[0,[16,13,11]],[.38,[46,40,36]],[.66,[112,102,94]],[.86,[186,176,163]],[1,[242,238,230]]],
  brine: [[0,[10,16,18]],[.4,[26,48,54]],[.68,[64,104,116]],[.88,[150,178,186]],[1,[236,238,232]]]
};

function hash2(x, y, seed) {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (seed | 0) * 1442695041;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function valueNoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
function fbm(x, y, seed, octaves) {
  let amp = 0.5, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, y * freq, seed + i * 137);
    norm += amp; amp *= 0.5; freq *= 2.03;
  }
  return sum / norm;
}
function sampleRamp(ramp, t) {
  t = Math.max(0, Math.min(1, t));
  for (let i = 1; i < ramp.length; i++) {
    if (t <= ramp[i][0]) {
      const [p0, c0] = ramp[i - 1], [p1, c1] = ramp[i];
      const k = (t - p0) / (p1 - p0 || 1);
      return [c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k];
    }
  }
  return ramp[ramp.length - 1][1];
}

function loadPlatePhoto(plate) {
  const photo = plate.querySelector('.plate__img');
  // Supports both the legacy lazy form (data-src) and a plain src set by the
  // content pipeline (data-img fills the src attribute directly).
  const deferred = photo && photo.dataset.src;
  const eager = photo && photo.getAttribute('src');
  if (!photo || photo.dataset.wired || (!deferred && !eager)) return;
  photo.dataset.wired = '1';
  const reveal = () => photo.classList.add('is-loaded');
  photo.addEventListener('load', reveal);
  photo.addEventListener('error', () => photo.remove());
  if (deferred) photo.src = photo.dataset.src;
  else if (photo.complete && photo.naturalWidth) reveal();
}

function paintPlate(plate) {
  // The photo is wired up first and unconditionally — the generated
  // texture is only a placeholder, and a measuring problem here must
  // never be able to stop the real image from loading.
  loadPlatePhoto(plate);

  const canvas = plate.querySelector('.plate__canvas');
  if (!canvas || canvas.dataset.painted) return;
  const rect = plate.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const ramp = PLATE_RAMPS[plate.dataset.plate] || PLATE_RAMPS.ember;
  const seed = parseInt(plate.dataset.seed || '1', 10);

  // Painted small and scaled up by CSS — the interpolation is what makes it
  // read as soft photography rather than as noise.
  const W = 190;
  const H = Math.max(64, Math.round(W * (rect.height / rect.width)));
  canvas.width = W; canvas.height = H;

  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const data = img.data;
  const scale = 3.2;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const nx = (x / W) * scale, ny = (y / H) * scale;
      // domain warp — turns smooth fBm into smoke that curls
      const wx = fbm(nx + 1.7, ny + 4.3, seed, 4);
      const wy = fbm(nx + 8.2, ny + 2.1, seed + 41, 4);
      let v = fbm(nx + wx * 2.3, ny + wy * 2.3, seed + 91, 5);

      // heat rises: bias brightness toward the lower third
      const rise = 1 - (y / H);
      v = v * 0.78 + Math.pow(1 - rise, 2.1) * 0.34;

      // vignette
      const dx = (x / W - 0.5), dy = (y / H - 0.5);
      v *= 1 - Math.min(1, (dx * dx + dy * dy) * 1.55);

      const [r, g, b] = sampleRamp(ramp, v);
      const grain = (Math.random() - 0.5) * 11;
      const i = (y * W + x) * 4;
      data[i] = Math.max(0, Math.min(255, r + grain));
      data[i + 1] = Math.max(0, Math.min(255, g + grain));
      data[i + 2] = Math.max(0, Math.min(255, b + grain));
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  canvas.dataset.painted = '1';
}

const plateObserver = new IntersectionObserver((entries, obs) => {
  entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    paintPlate(entry.target);
    obs.unobserve(entry.target);
  });
}, { rootMargin: '250px' });
document.querySelectorAll('.plate').forEach((p) => plateObserver.observe(p));

/* ==================================================================
   BLOCK 6 — SCROLL REVEALS
   ================================================================== */
const revealObserver = new IntersectionObserver((entries, obs) => {
  entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    const el = entry.target;
    obs.unobserve(el);
    const delay = parseInt(el.dataset.revealDelay || '0', 10);
    springTo({
      from: 0, to: 1, delay,
      config: { tension: 62, friction: 26 },
      onUpdate: (p) => {
        el.style.opacity = Math.min(1, Math.max(0, p));
        el.style.transform = `translateY(${(26 * (1 - p)).toFixed(2)}px)`;
      },
      onRest: () => { el.style.transform = 'none'; el.style.opacity = '1'; }
    });
  });
}, { rootMargin: '0px 0px -12% 0px', threshold: 0.05 });

// stagger siblings inside a shared container so groups read as one gesture
const revealNodes = Array.from(document.querySelectorAll('[data-reveal]'));
const byParent = new Map();
revealNodes.forEach((el) => {
  const key = el.parentElement;
  if (!byParent.has(key)) byParent.set(key, []);
  byParent.get(key).push(el);
});
byParent.forEach((group) => {
  group.forEach((el, i) => {
    if (!el.dataset.revealDelay) el.dataset.revealDelay = String(Math.min(i, 6) * 70);
    revealObserver.observe(el);
  });
});

/* ==================================================================
   BLOCK 7 — HERO ENTRANCE (gated on the preloader clearing)
   ================================================================== */
const navEl = document.getElementById('nav');
const heroEyebrow = document.querySelector('.hero__eyebrow');
const heroCta = document.querySelector('.hero__cta');
const scrollCue = document.querySelector('.hero__scrollcue');

[navEl, heroEyebrow, heroCta, scrollCue].forEach((el) => {
  if (el) { el.style.opacity = '0'; el.style.transform = 'translateY(-10px)'; }
});
if (heroCta) heroCta.style.transform = 'translateY(18px)';
if (scrollCue) scrollCue.style.transform = 'translateY(18px)';

let heroStarted = false;
function startHeroEntrance() {
  if (heroStarted) return;
  heroStarted = true;

  const fadeIn = (el, fromY, config, delay) => {
    if (!el) return;
    springTo({
      from: 0, to: 1, delay, config,
      onUpdate: (p) => {
        el.style.opacity = Math.min(1, Math.max(0, p));
        el.style.transform = `translateY(${(fromY * (1 - p)).toFixed(2)}px)`;
      },
      onRest: () => { el.style.transform = 'none'; el.style.opacity = '1'; }
    });
  };

  fadeIn(navEl, -10, { tension: 60, friction: 24 }, 0);
  fadeIn(heroEyebrow, -10, { tension: 60, friction: 24 }, 120);

  // headline, letter by letter — line 2 continues line 1's sweep
  const LETTER_STAGGER = 26, LETTER_BASE = 220;
  const revealLetter = (el, delay) => springTo({
    from: 0, to: 1, delay,
    config: { tension: 90, friction: 24, mass: 1.1 },
    onUpdate: (p) => {
      const blur = Math.max(0, 12 * (1 - p));
      el.style.opacity = Math.min(1, Math.max(0, p));
      el.style.transform = `translateY(${(0.32 * (1 - p)).toFixed(4)}em)`;
      el.style.filter = blur < 0.03 ? 'none' : `blur(${blur.toFixed(2)}px)`;
    },
    onRest: () => { el.style.willChange = 'auto'; }
  });
  heroLettersA.forEach((el, i) => revealLetter(el, LETTER_BASE + i * LETTER_STAGGER));
  const lineTwoBase = LETTER_BASE + heroLettersA.length * LETTER_STAGGER;
  heroLettersB.forEach((el, i) => revealLetter(el, lineTwoBase + i * LETTER_STAGGER));

  // lead paragraph, word by word
  const WORD_BASE = lineTwoBase + heroLettersB.length * LETTER_STAGGER - 120;
  heroLeadWords.forEach((el, i) => springTo({
    from: 0, to: 1, delay: WORD_BASE + i * 18,
    config: { tension: 80, friction: 24 },
    onUpdate: (p) => {
      const blur = Math.max(0, 8 * (1 - p));
      el.style.opacity = Math.min(1, Math.max(0, p));
      el.style.transform = `translateY(${(0.6 * (1 - p)).toFixed(4)}em)`;
      el.style.filter = blur < 0.03 ? 'none' : `blur(${blur.toFixed(2)}px)`;
    },
    onRest: () => { el.style.willChange = 'auto'; }
  }));

  fadeIn(heroCta, 18, { tension: 60, friction: 26 }, WORD_BASE + 260);
  fadeIn(scrollCue, 18, { tension: 55, friction: 26 }, WORD_BASE + 420);
}

/* ==================================================================
   BLOCK 8 — PRELOADER: EMBER FIELD + COUNTER + APERTURE
   ================================================================== */
const EMBER_COUNT = 90;
const EMBER_ANGLE = Math.PI * 0.42;          // rising, drifting right
const EMBER_DIR_X = Math.cos(EMBER_ANGLE) * 0.55;
const EMBER_DIR_Y = -Math.sin(EMBER_ANGLE);

const emberCanvas = document.getElementById('emberCanvas');
const emberCtx = emberCanvas.getContext('2d');
let embW = 0, embH = 0;
const embers = [];

// pre-rendered ember sprite — far cheaper than a gradient per particle per frame
const sprite = document.createElement('canvas');
sprite.width = sprite.height = 32;
{
  const sctx = sprite.getContext('2d');
  const g = sctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,236,200,1)');
  g.addColorStop(.28, 'rgba(247,162,75,.85)');
  g.addColorStop(.6, 'rgba(240,78,27,.32)');
  g.addColorStop(1, 'rgba(240,78,27,0)');
  sctx.fillStyle = g;
  sctx.fillRect(0, 0, 32, 32);
}

function seedEmber(e, initial) {
  e.size = 1.4 + Math.random() * 4.6;
  e.speed = 34 + Math.random() * 130;
  e.drift = (Math.random() - 0.5) * 26;
  e.alpha = 0.22 + Math.random() * 0.7;
  e.flicker = Math.random() * Math.PI * 2;
  e.flickerRate = 1.8 + Math.random() * 3.6;
  e.x = Math.random() * embW;
  e.y = initial ? Math.random() * embH : embH + 20 + Math.random() * 90;
}

function resizeEmbers() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  embW = emberCanvas.clientWidth || window.innerWidth;
  embH = emberCanvas.clientHeight || window.innerHeight;
  emberCanvas.width = Math.floor(embW * dpr);
  emberCanvas.height = Math.floor(embH * dpr);
  emberCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
resizeEmbers();
for (let i = 0; i < EMBER_COUNT; i++) { const e = {}; seedEmber(e, true); embers.push(e); }
window.addEventListener('resize', resizeEmbers);

function drawEmbers(dt, t) {
  emberCtx.clearRect(0, 0, embW, embH);
  emberCtx.globalCompositeOperation = 'lighter';
  for (const e of embers) {
    e.y += (EMBER_DIR_Y * e.speed) * dt;
    e.x += (EMBER_DIR_X * e.speed + e.drift * Math.sin(t * 0.0006 + e.flicker)) * dt;
    if (e.y < -30 || e.x < -40 || e.x > embW + 40) { seedEmber(e, false); continue; }
    const flick = 0.65 + 0.35 * Math.sin(t * 0.001 * e.flickerRate + e.flicker);
    const s = e.size * (2.6 + flick);
    emberCtx.globalAlpha = e.alpha * flick * Math.min(1, e.y / embH + 0.15);
    emberCtx.drawImage(sprite, e.x - s / 2, e.y - s / 2, s, s);
  }
  emberCtx.globalAlpha = 1;
  emberCtx.globalCompositeOperation = 'source-over';
}

const HOLD_AT = 90, MIN_VISIBLE_MS = 1300, REVEAL_END = 145, REVEAL_FEATHER = 14;
const RING_R = 48, RING_C = 2 * Math.PI * RING_R;

const intro = document.getElementById('intro');
const ringArc = document.getElementById('ringArc');
const countValue = document.getElementById('countValue');
const introStatus = document.getElementById('introStatus');

ringArc.style.strokeDasharray = String(RING_C);
ringArc.style.strokeDashoffset = String(RING_C);

let introMounted = true;
const mountedAt = performance.now();

const counter = new Spring(0, { tension: 18, friction: 26, mass: 1.4 });
counter.onUpdate = (v) => {
  const c = Math.max(0, Math.min(100, v));
  countValue.textContent = String(Math.round(c));
  ringArc.style.strokeDashoffset = String(RING_C * (1 - c / 100));
  if (c > 62 && introStatus.textContent !== 'Raking the coals') introStatus.textContent = 'Raking the coals';
  if (c > 93 && introStatus.textContent !== 'Opening the room') introStatus.textContent = 'Opening the room';
};

const aperture = (r) => {
  const inner = Math.max(0, r - REVEAL_FEATHER);
  return `radial-gradient(circle at 50% 50%, transparent ${inner}%, black ${r}%)`;
};

function beginReveal() {
  document.body.classList.remove('is-loading');
  startHeroEntrance();
  springTo({
    from: 0, to: REVEAL_END,
    config: { tension: 90, friction: 32, mass: 1, precision: 0.5 },
    onUpdate: (r) => {
      const mask = aperture(Math.max(0, r));
      intro.style.maskImage = mask;
      intro.style.webkitMaskImage = mask;
    },
    onRest: () => { introMounted = false; intro.remove(); }
  });
}

counter.animate(HOLD_AT, { tension: 18, friction: 26, mass: 1.4 });

let loadFired = false, finished = false;
function finishCount() {
  if (finished) return;
  finished = true;
  counter.animate(100, { tension: 130, friction: 26 }, beginReveal);
}
function maybeFinish() {
  if (!loadFired) return;
  const elapsed = performance.now() - mountedAt;
  if (elapsed >= MIN_VISIBLE_MS) finishCount();
  else setTimeout(finishCount, MIN_VISIBLE_MS - elapsed);
}
if (document.readyState === 'complete') { loadFired = true; maybeFinish(); }
else window.addEventListener('load', () => { loadFired = true; maybeFinish(); });
setTimeout(() => { loadFired = true; maybeFinish(); }, 5000);

if (REDUCED) { counter.set(100); loadFired = true; finishCount(); }

/* ==================================================================
   BLOCK 9 — NAVIGATION BEHAVIOUR
   ================================================================== */
const burger = document.getElementById('burger');
const drawer = document.getElementById('drawer');
const stickyCta = document.getElementById('stickyCta');

function setDrawer(open) {
  burger.setAttribute('aria-expanded', String(open));
  burger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  drawer.classList.toggle('is-open', open);
  drawer.setAttribute('aria-hidden', String(!open));
  document.body.style.overflow = open ? 'hidden' : '';
}
burger.addEventListener('click', () => setDrawer(burger.getAttribute('aria-expanded') !== 'true'));
drawer.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => setDrawer(false)));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && drawer.classList.contains('is-open')) setDrawer(false);
});

const sections = Array.from(document.querySelectorAll('main section[id]'));
const navLinks = Array.from(document.querySelectorAll('[data-navlink]'));

let scrollTicking = false;
function onScroll() {
  const y = window.scrollY;
  navEl.classList.toggle('is-stuck', y > window.innerHeight * 0.6);
  stickyCta.classList.toggle('is-shown', y > window.innerHeight * 0.9);

  // active section
  const probe = y + window.innerHeight * 0.35;
  let current = null;
  for (const section of sections) {
    if (section.offsetTop <= probe) current = section.id;
  }
  navLinks.forEach((link) => {
    link.classList.toggle('is-active', link.getAttribute('href') === `#${current}`);
  });
  updateStripe();
  scrollTicking = false;
}
window.addEventListener('scroll', () => {
  if (scrollTicking) return;
  scrollTicking = true;
  requestAnimationFrame(onScroll);
}, { passive: true });
onScroll();

/* ==================================================================
   BLOCK 10 — MENU TABS
   ================================================================== */
const tabsHost = document.getElementById('menuTabs');
const tabs = Array.from(tabsHost.querySelectorAll('[role="tab"]'));

function selectTab(tab, focus = true) {
  tabs.forEach((t) => {
    const selected = t === tab;
    t.setAttribute('aria-selected', String(selected));
    t.tabIndex = selected ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = !selected;
  });
  if (focus) tab.focus();

  // stagger the new panel's dishes in
  const panel = document.getElementById(tab.getAttribute('aria-controls'));
  panel.querySelectorAll('.dish').forEach((dish, i) => {
    springTo({
      from: 0, to: 1, delay: Math.min(i, 8) * 34,
      config: { tension: 90, friction: 26 },
      onUpdate: (p) => {
        dish.style.opacity = Math.min(1, Math.max(0, p));
        dish.style.transform = `translateY(${(14 * (1 - p)).toFixed(2)}px)`;
      },
      onRest: () => { dish.style.transform = 'none'; dish.style.opacity = '1'; }
    });
  });
}

tabs.forEach((tab) => {
  tab.addEventListener('click', () => selectTab(tab, false));
  tab.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(tab);
    if (e.key === 'ArrowRight') { e.preventDefault(); selectTab(tabs[(i + 1) % tabs.length]); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); selectTab(tabs[(i - 1 + tabs.length) % tabs.length]); }
    if (e.key === 'Home') { e.preventDefault(); selectTab(tabs[0]); }
    if (e.key === 'End') { e.preventDefault(); selectTab(tabs[tabs.length - 1]); }
  });
});

/* ==================================================================
   BLOCK 11 — FAQ ACCORDION
   ================================================================== */
document.querySelectorAll('.faq__trigger').forEach((trigger) => {
  const panel = trigger.nextElementSibling;
  trigger.addEventListener('click', () => {
    const open = trigger.getAttribute('aria-expanded') === 'true';
    // one open at a time keeps the list scannable
    document.querySelectorAll('.faq__trigger').forEach((other) => {
      other.setAttribute('aria-expanded', 'false');
      other.nextElementSibling.classList.remove('is-open');
    });
    if (!open) {
      trigger.setAttribute('aria-expanded', 'true');
      panel.classList.add('is-open');
    }
  });
});

/* ==================================================================
   BLOCK 12 — RESERVATION FORM
   ================================================================== */
const reserveForm = document.getElementById('reserveForm');
const reserveSuccess = document.getElementById('reserveSuccess');
const successDetail = document.getElementById('successDetail');
const dateInput = document.getElementById('r-date');

// no bookings in the past, none beyond the 30-day release window
const today = new Date();
const iso = (d) => d.toISOString().slice(0, 10);
dateInput.min = iso(today);
const horizon = new Date(today.getTime() + 30 * 864e5);
dateInput.max = iso(horizon);

function setError(id, message) {
  const field = document.getElementById(id);
  const slot = document.querySelector(`[data-error-for="${id}"]`);
  if (slot) slot.textContent = message || '';
  if (field) field.setAttribute('aria-invalid', message ? 'true' : 'false');
  return !message;
}

reserveForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const data = new FormData(reserveForm);
  let ok = true;

  ok = setError('r-date', data.get('date') ? '' : 'Pick a date') && ok;
  ok = setError('r-time', data.get('time') ? '' : 'Pick a time') && ok;
  ok = setError('r-party', data.get('party') ? '' : 'How many of you?') && ok;
  ok = setError('r-name', (data.get('name') || '').trim() ? '' : 'We need a name for the book') && ok;

  const email = (data.get('email') || '').trim();
  ok = setError('r-email', /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? '' : 'A valid email, so we can confirm') && ok;

  // Mondays are dark
  if (data.get('date')) {
    const day = new Date(`${data.get('date')}T12:00:00`).getDay();
    if (day === 1) ok = setError('r-date', 'We are closed on Mondays') && ok;
  }

  if (!ok) {
    reserveForm.querySelector('[aria-invalid="true"]')?.focus();
    return;
  }

  const seating = data.get('seating');
  const seatingLabel = { counter: 'at the counter', room: 'in the dining room', coal: 'in the Coal Room' }[seating] || '';
  successDetail.textContent =
    `${data.get('party')}, ${seatingLabel}, on ${data.get('date')} at ${data.get('time')}. ` +
    `We will confirm to ${email} within two hours.`;

  reserveForm.style.display = 'none';
  reserveSuccess.classList.add('is-shown');
  reserveSuccess.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'center' });
});

document.getElementById('resetForm').addEventListener('click', () => {
  reserveForm.reset();
  reserveForm.querySelectorAll('[aria-invalid]').forEach((f) => f.removeAttribute('aria-invalid'));
  reserveForm.querySelectorAll('.field__error').forEach((s) => { s.textContent = ''; });
  reserveSuccess.classList.remove('is-shown');
  reserveForm.style.display = '';
  reserveForm.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'start' });
});

// newsletter
const kindlingForm = document.getElementById('kindlingForm');
const kindlingMsg = document.getElementById('kindlingMsg');
kindlingForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const value = document.getElementById('k-email').value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    kindlingMsg.textContent = 'That email does not look right — try again.';
    return;
  }
  kindlingMsg.textContent = 'You are on the list. First note lands Thursday.';
  kindlingForm.reset();
});

/* ==================================================================
   BLOCK 13 — SMALL LIVE DETAILS
   ================================================================== */
document.getElementById('year').textContent = String(new Date().getFullYear());

// mark today in the hours table
const todayIndex = new Date().getDay();
const todayRow = document.querySelector(`.hours__row[data-day="${todayIndex}"]`);
if (todayRow && !todayRow.classList.contains('is-closed')) todayRow.classList.add('is-today');

// tables remaining — deterministic per day so it doesn't jitter on reload
const daySeed = Math.floor(Date.now() / 864e5);
document.getElementById('seatsLeft').textContent = String(2 + (daySeed % 8));

// duplicate the ticker group so the marquee loops seamlessly
const tickerTrack = document.getElementById('tickerTrack');
tickerTrack.appendChild(tickerTrack.firstElementChild.cloneNode(true));

// the visit "map" — an abstract street grid, not a real one
(function paintMap() {
  const canvas = document.getElementById('mapCanvas');
  if (!canvas) return;
  const paint = () => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(rect.width * dpr);
    canvas.height = Math.floor(rect.height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = rect.width, h = rect.height;

    ctx.fillStyle = '#1B1613';
    ctx.fillRect(0, 0, w, h);

    // blocks
    ctx.fillStyle = 'rgba(242,238,230,.035)';
    let s = 34;
    for (let y = -20; y < h + 40; y += s * 2.1) {
      for (let x = -20; x < w + 40; x += s * 2.6) {
        const jx = (hash2(x, y, 4) - 0.5) * 18;
        const jy = (hash2(x, y, 9) - 0.5) * 12;
        ctx.fillRect(x + jx, y + jy, s * 1.7, s * 1.35);
      }
    }
    // streets
    ctx.strokeStyle = 'rgba(242,238,230,.10)';
    ctx.lineWidth = 1;
    for (let y = 0; y < h; y += s * 2.1) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    for (let x = 0; x < w; x += s * 2.6) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    // Vance Street, running through the pin
    ctx.strokeStyle = 'rgba(240,78,27,.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.62); ctx.lineTo(w * 0.5, h * 0.5); ctx.lineTo(w, h * 0.44);
    ctx.stroke();
    // glow at the pin
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.min(w, h) * 0.42);
    g.addColorStop(0, 'rgba(240,78,27,.22)');
    g.addColorStop(1, 'rgba(240,78,27,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  };
  new IntersectionObserver((entries, obs) => {
    if (entries[0].isIntersecting) { paint(); obs.disconnect(); }
  }, { rootMargin: '200px' }).observe(canvas);
})();

/* ==================================================================
   BLOCK 13b — DISH HOVER PREVIEW
   A large plate follows the cursor while a menu row is hovered. Desktop
   and fine pointers only; the thumbnails carry the job on touch.
   ================================================================== */
(function dishPreview() {
  const peek = document.getElementById('dishPeek');
  if (!peek) return;
  const peekImg = peek.querySelector('img');
  const fine = window.matchMedia('(pointer: fine)').matches && window.innerWidth >= 1024;
  if (!fine || REDUCED) { peek.remove(); return; }

  const px = new Spring(0, { tension: 220, friction: 30 });
  const py = new Spring(0, { tension: 220, friction: 30 });
  const scale = new Spring(0.9, { tension: 180, friction: 22 });
  let visible = false;

  const write = () => {
    peek.style.transform =
      `translate3d(${px.value.toFixed(1)}px, ${py.value.toFixed(1)}px, 0) ` +
      `translate(-50%, -50%) scale(${scale.value.toFixed(3)})`;
  };
  px.onUpdate = write; py.onUpdate = write; scale.onUpdate = write;

  document.querySelectorAll('.dish').forEach((dish) => {
    dish.addEventListener('mouseenter', (e) => {
      // Prefer the dish's own (content-filled) thumbnail, upscaled for a crisp
      // preview, so the hover image always matches the row. data-peek is only a
      // fallback for rows without a thumbnail.
      const thumb = dish.querySelector('.dish__thumb img');
      const thumbSrc = thumb && thumb.getAttribute('src');
      const src = thumbSrc
        ? thumbSrc.replace(/([?&])w=\d+/, '$1w=900').replace(/([?&])h=\d+/, '$1h=700')
        : dish.dataset.peek;
      if (!src) return;
      if (peekImg.getAttribute('src') !== src) peekImg.src = src;
      peekImg.alt = dish.querySelector('.dish__name')?.textContent || '';
      if (!visible) {
        visible = true;
        px.set(e.clientX); py.set(e.clientY);
        peek.classList.add('is-shown');
      }
      scale.animate(1);
    });
    dish.addEventListener('mousemove', (e) => {
      px.animate(e.clientX); py.animate(e.clientY);
    });
    dish.addEventListener('mouseleave', () => {
      visible = false;
      peek.classList.remove('is-shown');
      scale.animate(0.9);
    });
  });
})();

/* ==================================================================
   BLOCK 13c — STRIPE PARALLAX
   Elements are resolved lazily: onScroll() fires during module setup,
   before this block evaluates, so module-level consts here would be in
   the temporal dead zone.
   ================================================================== */
function updateStripe() {
  if (REDUCED) return;
  // Cache hangs off the function object: function declarations are fully
  // hoisted, so this is safe to call before this block has evaluated.
  if (updateStripe.refs === undefined) {
    const section = document.querySelector('.stripe');
    const media = section ? section.querySelector('.stripe__media') : null;
    updateStripe.refs = (section && media) ? { section, media } : null;
  }
  if (!updateStripe.refs) return;
  const rect = updateStripe.refs.section.getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > window.innerHeight) return;
  const progress = (rect.top + rect.height / 2 - window.innerHeight / 2) / window.innerHeight;
  updateStripe.refs.media.style.transform = `translate3d(0, ${(progress * -7).toFixed(2)}%, 0)`;
}

/* ==================================================================
   BLOCK 14 — SHARED rAF LOOP
   ================================================================== */
let lastFrame = performance.now();
function frame(now) {
  const dt = Math.min((now - lastFrame) / 1000, 0.064);
  lastFrame = now;
  tickSprings(dt);
  if (introMounted) drawEmbers(dt, now);
  driveSmoke(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
