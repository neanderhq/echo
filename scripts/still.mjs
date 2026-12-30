/** Waits until nothing on the page moves any more, so that positions can be compared. Endless animations do not count. */
export const still = page => page.evaluate(async () => {
  for (let quiet = 0; quiet < 2;) {
    await new Promise(next => requestAnimationFrame(next));
    const moving = document.getAnimations().filter(item => item.playState === 'running' && Number.isFinite(item.effect?.getComputedTiming().endTime));
    quiet = moving.length ? 0 : quiet + 1;
    await Promise.all(moving.map(item => item.finished.catch(() => undefined)));
  }
});
