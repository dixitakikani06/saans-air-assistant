// 3D smog city behind the page (three.js, loaded as a global from cdnjs).
// The haze is driven by live PM2.5: the dirtier the air, the more the skyline disappears.

const THREE = window.THREE;

export function initScene(canvas) {
  if (!THREE || !canvas) return null;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "low-power" });
  } catch {
    return null; // no WebGL: the page still works on its flat background
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));

  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 1, 600);

  // Lights: low winter sun + sky fill
  const hemi = new THREE.HemisphereLight(0xffffff, 0x445566, 0.85);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffe2b8, 0.9);
  sun.position.set(-80, 60, 40);
  scene.add(sun);

  // Ground
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(800, 800),
    new THREE.MeshStandardMaterial({ color: 0x7b858c, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  // City: instanced towers on a grid with streets, taller toward the centre
  const N = 26, gap = 7;
  const rand = mulberry32(42);
  const boxes = [];
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      if (i % 5 === 2 || j % 5 === 2) continue; // streets
      const x = (i - N / 2) * gap, z = (j - N / 2) * gap;
      const d = Math.hypot(x, z) / (N * gap * 0.5);
      if (rand() < 0.12) continue;
      const h = 4 + Math.pow(rand(), 2.2) * 46 * Math.max(0.2, 1.1 - d) + (rand() < 0.04 ? 30 : 0);
      boxes.push({ x, z, h, w: 3.4 + rand() * 1.8, dpt: 3.4 + rand() * 1.8, tone: rand() });
    }
  }
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05 });
  const city = new THREE.InstancedMesh(geo, mat, boxes.length);
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  boxes.forEach((b, k) => {
    m4.makeScale(b.w, b.h, b.dpt);
    m4.setPosition(b.x, 0, b.z);
    city.setMatrixAt(k, m4);
    col.setHSL(0.58, 0.08, 0.55 + b.tone * 0.25);
    city.setColorAt(k, col);
  });
  scene.add(city);

  // Haze particles (PM2.5)
  const P = 1800;
  const pos = new Float32Array(P * 3);
  for (let k = 0; k < P; k++) {
    pos[k * 3] = (rand() - 0.5) * 220;
    pos[k * 3 + 1] = rand() * 60;
    pos[k * 3 + 2] = (rand() - 0.5) * 220;
  }
  const pgeo = new THREE.BufferGeometry();
  pgeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const pmat = new THREE.PointsMaterial({ size: 1.1, transparent: true, opacity: 0.5, depthWrite: false, sizeAttenuation: true });
  const haze = new THREE.Points(pgeo, pmat);
  scene.add(haze);

  scene.fog = new THREE.FogExp2(0xcfd6da, 0.008);

  const air = { aqi: 100, pm25: 35 };
  let theme = readTheme();

  function applyAir() {
    const t = clamp((air.pm25 - 10) / 190, 0, 1); // 0 = clean, 1 = severe
    const sky = new THREE.Color(theme.sky).lerp(new THREE.Color(theme.smog), t);
    scene.fog.color.copy(sky);
    scene.fog.density = 0.003 + t * 0.013;
    renderer.setClearColor(sky, 1);
    pmat.color.copy(new THREE.Color(theme.smog).lerp(new THREE.Color(theme.particle), 0.4));
    pmat.opacity = 0.15 + t * 0.55;
    pmat.size = 0.8 + t * 1.2;
    mat.color.set(theme.building);
    ground.material.color.set(theme.ground);
    hemi.intensity = theme.dark ? 0.55 : 0.85;
    sun.intensity = (theme.dark ? 0.35 : 0.95) * (1 - t * 0.55);
    if (reduceMotion || !running) render();
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.position.y = w < 600 ? 55 : 38;
    camera.updateProjectionMatrix();
    if (reduceMotion || !running) render();
  }

  let angle = 0.6, running = false, last = 0, raf = 0;
  function render() {
    const r = 120;
    camera.position.x = Math.cos(angle) * r;
    camera.position.z = Math.sin(angle) * r;
    camera.lookAt(0, 8, 0);
    renderer.render(scene, camera);
  }
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0);
    last = now;
    angle += dt * 0.035;
    const a = pgeo.attributes.position.array;
    for (let k = 0; k < P; k++) {
      a[k * 3] += dt * 1.6;
      a[k * 3 + 1] += Math.sin(now / 2000 + k) * dt * 0.3;
      if (a[k * 3] > 110) a[k * 3] = -110;
    }
    pgeo.attributes.position.needsUpdate = true;
    render();
    raf = requestAnimationFrame(loop);
  }
  function start() {
    if (reduceMotion || running) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(loop);
  }
  function stop() {
    running = false;
    cancelAnimationFrame(raf);
  }

  window.addEventListener("resize", resize);
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    theme = readTheme();
    applyAir();
  });

  resize();
  applyAir();
  start();
  if (reduceMotion) render();

  return {
    setAir(aqi, pm25) {
      air.aqi = aqi;
      air.pm25 = pm25;
      applyAir();
    },
  };
}

function readTheme() {
  const css = getComputedStyle(document.documentElement);
  const v = (n, d) => css.getPropertyValue(n).trim() || d;
  return {
    sky: v("--scene-sky", "#cfd8de"),
    smog: v("--scene-smog", "#b9a98c"),
    building: v("--scene-building", "#9aa6ae"),
    ground: v("--scene-ground", "#7b858c"),
    particle: v("--scene-particle", "#6b5d48"),
    dark: matchMedia("(prefers-color-scheme: dark)").matches,
  };
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
