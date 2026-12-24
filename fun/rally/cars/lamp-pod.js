import * as THREE from 'three';
import { Coachwork, v } from './mesh.js';

// Four driving lamps on a bar above the grille, fitted for the night stage.
export function makeLampPod(car, materials) {
  const pod = new THREE.Group();
  pod.name = 'Lamp pod';
  // Bright enough to bloom, whatever light falls on the glass.
  const glass = new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 7.6, 5.4) });
  const parts = new Coachwork({ ...materials, glow: glass });
  const [, , , hood] = car.stations[1], half = car.length / 2;
  const radius = 0.098, z = -half + 0.1, y = hood + radius + 0.022;
  parts.rod('trim', '#1b1f21', v(-0.5, hood + 0.012, z + 0.03), v(0.5, hood + 0.012, z + 0.03), 0.013);
  for (const x of [-0.375, -0.13, 0.13, 0.375]) {
    // The outer pair turns towards the verges.
    const aim = v(Math.sign(x) * (Math.abs(x) > 0.2 ? 0.16 : 0), -0.02, -1).normalize();
    const centre = v(x, y, z), at = (d) => centre.clone().addScaledVector(aim, d);
    parts.rod('trim', '#16191b', at(-0.075), at(0.02), radius * 0.55, 20, radius);
    parts.rod('metal', '#d5d9d8', at(0.018), at(0.03), radius, 28);
    parts.rod('glow', '#ffffff', at(0.03), at(0.034), radius * 0.9, 28);
    parts.rod('trim', '#1b1f21', v(x, hood + 0.012, z + 0.03), at(-0.02), 0.009);
  }
  parts.finish(pod);
  pod.visible = false;
  return { pod, glass };
}
