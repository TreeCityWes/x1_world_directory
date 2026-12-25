/** Move with real keys toward a rendered beacon; never modify game state. */
export async function collectNearestBeacon(page) {
  const counter = page.getByLabel("projects collected", { exact: true });
  await counter.waitFor();
  await page.waitForFunction(() => {
    let found = false;
    window.__x1dbg?.scene.traverse(o => {
      if (o.isMesh && o.geometry?.parameters?.height === 11 && o.parent.visible) found = true;
    });
    return found;
  });
  const target = await page.evaluate(() => {
    let best = null;
    let nearest = Infinity;
    window.__x1dbg.scene.traverse(o => {
      if (!o.isMesh || o.geometry?.parameters?.height !== 11 || !o.parent.visible) return;
      const v = o.parent.getWorldPosition(o.position.clone()).normalize();
      const distance = Math.acos(Math.min(1, v.y)) * 20;
      if (distance < nearest) { nearest = distance; best = o.parent.position.toArray(); }
    });
    return best;
  });
  if (!target) throw Error("No visible beacon found");
  const before = Number.parseInt(await counter.innerText(), 10);
  let held = [];
  let firstEntry = null;
  try {
    for (let i = 0; i < 180; i++) {
      const heading = await page.evaluate(target => {
        let planet = null;
        window.__x1dbg.scene.traverse(o => {
          if (!planet && o.isMesh && o.geometry?.type === "SphereGeometry" && o.geometry.parameters.radius === 20 && o.parent?.isGroup) planet = o.parent;
        });
        const v = planet.position.clone().fromArray(target).normalize().applyQuaternion(planet.quaternion);
        const az = window.__x1_move.camAz;
        return { distance: Math.acos(Math.min(1, v.y)) * 20,
          forward: -Math.sin(az) * v.x - Math.cos(az) * v.z,
          side: Math.cos(az) * v.x - Math.sin(az) * v.z };
      }, target);
      if (heading.distance <= 1.3 && firstEntry === null) firstEntry = Date.now();
      const after = Number.parseInt(await counter.innerText(), 10);
      if (after > before) {
        if (!held.length) throw Error("Beacon collected without testing movement");
        if (firstEntry !== null && Date.now() - firstEntry > 1000) throw Error("Beacon required a hold instead of collecting on entry");
        return { before, after, distance: heading.distance, heldKeys: held };
      }
      // No stopping or waiting inside the ring. Old hold-to-capture code fails.
      const keys = [];
      if (Math.abs(heading.forward) > 0.004) keys.push(heading.forward > 0 ? "w" : "s");
      if (Math.abs(heading.side) > 0.004) keys.push(heading.side > 0 ? "d" : "a");
      if (!keys.length) keys.push("w");
      for (const key of held) if (!keys.includes(key)) await page.keyboard.up(key);
      for (const key of keys) if (!held.includes(key)) await page.keyboard.down(key);
      held = keys;
      await page.waitForTimeout(50);
      if (firstEntry !== null && Date.now() - firstEntry > 1000) throw Error("Passed through the beacon without collecting it");
    }
    throw Error("Did not reach a collectible beacon");
  } finally {
    for (const key of held) await page.keyboard.up(key);
  }
}
