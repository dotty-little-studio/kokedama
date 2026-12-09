import { Group, Vector2, Vector3 } from 'three/webgpu';
import { clamp } from './geometry.js';

// The knot at the top of the modelled cord is the fixed point. Pitch and roll
// swing the mass beneath it. Yaw winds the mass about the cord's tilted axis.
export const minimumCeiling = 2.64;
const releaseTime = 3.8;
const axes = [['x', 4.5, 1.34], ['y', 6.1, 1.15], ['z', 4.7, 1.25]];

function displacement(out, dx, dy, gripX) {
  return out.set(-0.40 * dy, 0.65 * dx + 0.54 * gripX * dy, dx / 3.34);
}

export function makeHanger() {
  const group = new Group(), pivot = new Vector3(0, minimumCeiling, 0);
  const angle = new Vector3(), velocity = new Vector3();
  const originAngle = new Vector3(), originSpeed = new Vector3(), prevAngle = new Vector3();
  const grip = new Vector2();
  let held = false, released = false, gripX = 0, lastMove = 0, releaseAt = 0, startAt = 0;
  const demoDuration = 1.13;
  const demoPush = displacement(new Vector3(), -0.62, 0.22, 0.31);

  function rest() {
    angle.set(0, 0, 0);
    velocity.set(0, 0, 0);
  }

  // Exact damped oscillators can be sampled at any time, even after a long
  // frame or a recording seek. Fade only the last, subpixel part of the tail.
  function rebound(age, start, speed) {
    if (age >= releaseTime) { rest(); return; }
    const u = clamp((age - 2.95) / (releaseTime - 2.95));
    const tail = 1 - u * u * (3 - 2 * u);
    const tailRate = -6 * u * (1 - u) / (releaseTime - 2.95);
    for (const [k, frequency, drag] of axes) {
      const a = start[k], b = (speed[k] + drag * a) / frequency;
      const s = Math.sin(age * frequency), c = Math.cos(age * frequency);
      const decay = Math.exp(-drag * age), value = a * c + b * s;
      angle[k] = decay * tail * value;
      velocity[k] = decay * (tail * (frequency * (b * c - a * s) - drag * value) + tailRate * value);
    }
  }

  function sample(now) {
    if (held) {
      const still = now - lastMove;
      velocity.copy(originSpeed).multiplyScalar(still < 0.65 ? Math.exp(-still * 11) : 0);
    } else if (released) {
      rebound(now - releaseAt, originAngle, originSpeed);
      if (now - releaseAt >= releaseTime) released = false;
    }
  }
  function grab(point, offsetX, now) {
    sample(now);
    grip.copy(point);
    gripX = offsetX;
    originAngle.copy(angle);
    originSpeed.set(0, 0, 0);
    held = true;
    released = false;
    startAt = lastMove = now;
  }
  function move(point, now) {
    prevAngle.copy(angle);
    displacement(angle, point.x - grip.x, point.y - grip.y, gripX).add(originAngle);
    angle.x = clamp(angle.x, -0.41, 0.41);
    angle.y = clamp(angle.y, -0.86, 0.86);
    angle.z = clamp(angle.z, -0.31, 0.31);
    const dt = Math.max(now - lastMove, 0.006);
    const rate = prevAngle.subVectors(angle, prevAngle).divideScalar(dt).clampScalar(-2.25, 2.25);
    originSpeed.lerp(rate, 1 - Math.exp(-dt * 20));
    lastMove = now;
  }
  function release(now) {
    if (!held) return;
    sample(now);
    originAngle.copy(angle);
    originSpeed.copy(velocity);
    held = false;
    released = angle.lengthSq() + velocity.lengthSq() > 0;
    releaseAt = now;
  }

  const demoSpeed = demoPush.clone().divideScalar(demoDuration);
  const secondPush=displacement(new Vector3(),0.68,-0.11,-0.28);
  const secondSpeed=secondPush.clone().divideScalar(demoDuration);
  function update(now, demo) {
    let elapsed;
    if (demo) {
      const second=now>=11.75, push=second ? secondPush : demoPush, speed=second ? secondSpeed : demoSpeed;
      elapsed = now - (second ? 11.75 : 4.08);
      if (elapsed < 0) rest();
      else if (elapsed < demoDuration) {
        const u = elapsed / demoDuration;
        angle.copy(push).multiplyScalar(u * u * (2 - u));
        velocity.copy(speed).multiplyScalar(4 * u - 3 * u * u);
        const phase = 2*Math.PI*u, window = Math.sin(Math.PI*u)**2;
        const shake = window*Math.sin(1.5*phase);
        const rate = (Math.PI*Math.sin(phase)*Math.sin(1.5*phase) +
          window*3*Math.PI*Math.cos(1.5*phase))/demoDuration;
        angle.z += 0.095*shake; angle.y += 0.14*shake;
        velocity.z += 0.095*rate; velocity.y += 0.14*rate;
      } else rebound(elapsed - demoDuration, push, speed);
    } else {
      sample(now);
      elapsed = now - startAt;
    }
    // Keep the same lateral response with more cord in a portrait viewport.
    // All rigid parts share this pivot, including the cord's upper endpoint.
    const lever = (minimumCeiling + 0.70) / (pivot.y + 0.70);
    group.rotation.set(angle.x * lever, angle.y, angle.z * lever, 'ZXY');
    group.position.copy(pivot).applyQuaternion(group.quaternion).negate().add(pivot);
    return elapsed;
  }
  return { group, velocity, grab, move, release, update,
    reset() {
      held = released = false;
      rest();
      group.position.set(0,0,0);
      group.quaternion.identity();
    },
    settle(orientation) {
      group.quaternion.copy(orientation);
      group.position.copy(pivot).applyQuaternion(group.quaternion).negate().add(pivot);
    },
    setCeiling(y) { pivot.y = y; },
    get held() { return held; },
    get active() { return held || released; },
  };
}
