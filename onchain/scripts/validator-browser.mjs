// SwiftShader can take longer to draw a frame than the validator takes to
// produce a block. Sample the 3D output in the clock-sensitive CI tests.
// Input, animation frames, simulation, HUD updates and RPCs run normally.
export async function sampleValidatorFrames(page) {
  if (process.env.GITHUB_ACTIONS !== "true") return;
  await page.addInitScript(() => {
    function configure() {
      if (!window.omb) return requestAnimationFrame(configure);
      const { composer } = window.omb.view.world;
      const render = composer.render.bind(composer);
      let frames = 0;
      composer.render = (dt) => {
        if (frames++ % 12 === 0) render(dt);
      };
    }
    requestAnimationFrame(configure);
  });
}
