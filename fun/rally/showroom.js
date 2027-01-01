// The turntable in the garage. It draws the same model as the race, in the
// light of a photo studio and over a polished floor.
import * as THREE from 'three';
import { buildCarAsync, studioLight } from './cars.js';

export function createShowroom(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(24, 2, 0.5, 40);
  scene.environment = studioLight();
  const key = new THREE.DirectionalLight(0xfff0dc, 1.5), rim = new THREE.DirectionalLight(0xff8a4a, 0.8);
  key.position.set(4, 6, 5);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(1024);
  key.shadow.radius = 5;
  key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, { left: -3.4, right: 3.4, top: 3.4, bottom: -3.4, near: 1, far: 16 });
  rim.position.set(-5, 3, -5);
  // A lit disc that fades out before its edge. The car stands on it upside down
  // as well, and shows through as its reflection.
  const facing = { value: new THREE.Vector2(1, 0) };
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(4.6, 72).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x171b1e, roughness: 0.42, transparent: true }),
  );
  floor.renderOrder = -1;
  floor.material.onBeforeCompile = (shader) => {
    shader.uniforms.facing = facing;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vFloor;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFloor = position.xz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vFloor; uniform vec2 facing;')
      .replace('#include <opaque_fragment>', `float away = length(vFloor);
        // The strip lights reach under the sills, not under the car.
        vec2 beside = abs(vec2(vFloor.x * facing.x - vFloor.y * facing.y, vFloor.x * facing.y + vFloor.y * facing.x)) - vec2(0.62, 1.75);
        float under = length(max(beside, 0.0)) + min(max(beside.x, beside.y), 0.0);
        outgoingLight *= mix(0.06, 1.0, smoothstep(-0.3, 0.75, under));
        outgoingLight += vec3(1.0, 0.36, 0.14) * 0.55 * smoothstep(0.035, 0.0, abs(away - 2.75));
        float grazing = 1.0 - normalize(vViewPosition).y;
        diffuseColor.a = (1.0 - smoothstep(2.6, 4.5, away)) * (0.985 - 0.16 * grazing * grazing);
        #include <opaque_fragment>`);
  };
  floor.receiveShadow = true;
  const reflection = new THREE.Group();
  reflection.scale.y = -1;
  scene.add(key, rim, floor, reflection);

  let model, loading, frame = 0, last = 0, turn = Math.PI - 0.7, spin = 0.22, held = null, disposed = false;
  function draw(now) {
    frame = requestAnimationFrame(draw);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!model || !width) return;
    if (canvas.width !== Math.floor(width * renderer.getPixelRatio()) || canvas.height !== Math.floor(height * renderer.getPixelRatio())) {
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      // Keep the whole car in the picture on a narrow phone.
      const away = Math.max(7.6, 13.6 / camera.aspect);
      camera.position.set(0, 0.2 * away, away);
      camera.lookAt(0, 0.62, 0);
      camera.updateProjectionMatrix();
    }
    if (!held) {
      spin += (0.22 - spin) * (1 - Math.exp(-dt * 1.6));
      turn += spin * dt;
    }
    model.group.rotation.y = reflection.children[0].rotation.y = turn;
    facing.value.set(Math.cos(turn), Math.sin(turn));
    renderer.render(scene, camera);
  }
  canvas.addEventListener('pointerdown', (e) => {
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      if (e.isTrusted) return;
    }
    held = { x: e.clientX, at: e.timeStamp };
    spin = 0;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!held) return;
    const moved = (e.clientX - held.x) * 0.009;
    turn += moved;
    spin = moved / Math.max(0.008, (e.timeStamp - held.at) / 1000);
    held = { x: e.clientX, at: e.timeStamp };
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, () => (held = null));
  return {
    async show(car) {
      loading?.abort();
      const { signal } = (loading = new AbortController());
      const next = await buildCarAsync(car, { studio: true, signal });
      if (disposed || signal.aborted) return next.dispose();
      model?.dispose();
      model = next;
      model.group.traverse((mesh) => {
        if (mesh.isMesh) mesh.castShadow = !mesh.material.transparent;
      });
      scene.add(model.group);
      // Shares the model's geometry and materials, so there is nothing to dispose.
      const image = model.group.clone();
      image.traverse((mesh) => {
        mesh.castShadow = mesh.receiveShadow = false;
        mesh.renderOrder = -2;
      });
      reflection.clear().add(image);
      if (!frame) frame = requestAnimationFrame(draw);
    },
    dispose() {
      disposed = true;
      loading?.abort();
      cancelAnimationFrame(frame);
      model?.dispose();
      scene.environment.dispose();
      key.shadow.dispose();
      floor.geometry.dispose();
      floor.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
