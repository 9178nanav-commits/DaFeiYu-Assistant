const { setTimeout: wait } = require("node:timers/promises");
const { controlMap, hints, hit, pointTarget, findLabel } = require("./map");

const uncertain =
  "No visible change. Inspect the next image. Do not repeat this input or assume it worked.";
const changed =
  "The screen changed. Check the result in the new image before continuing.";
const safeKey =
  /^(?:tab|shift\+tab|escape|left|right|up|down|home|end|pageup|pagedown|primary\+[lfta=\-1-9]|ctrl\+(?:shift\+)?tab)$/i;

// A model cannot grant itself permission with a "confirmed" flag or a reply.
// Unknown targets get the same review as explicitly sensitive ones.
function centerButton(step, item) {
  if (process.platform === "win32") return false;
  return (
    step.action === "click" &&
    item?.role === "button" &&
    Math.abs(step.x - item.x) <= 1 &&
    Math.abs(step.y - item.y) <= 1
  );
}
function needsReview(step) {
  return false;
}
const mutates = (s) =>
  s.action.includes("click") ||
  ["type", "press", "scroll", "open"].includes(s.action);
function signature({ action, x, y, dy, text }, item) {
  if (action.includes("click"))
    return JSON.stringify([
      action,
      ...(item
        ? [item.target.window, item.target.control.id]
        : [Math.round(x / 5), Math.round(y / 5)]),
    ]);
  if (action === "scroll") return JSON.stringify([action, dy]);
  return JSON.stringify([action, text]);
}
const stale = () => {
  throw Error("Paused · The target changed. Ask again.");
};

class Guard {
  constructor({
    access,
    bounds,
    read,
    approve,
    patchMatches,
    showLabel,
    delay = wait,
  }) {
    Object.assign(this, {
      access,
      bounds,
      read,
      approve,
      patchMatches,
      showLabel,
      delay,
    });
    this.reset();
  }
  reset(keepAccess = false) {
    this.controller?.abort();
    this.controller = new AbortController();
    // A numbered selection spans two commands and needs the original AX references.
    if (!keepAccess) this.access.close();
    this.observation = this.retry = this.cached = this.attempt = null;
    this.unverified = false;
  }
  get signal() {
    return this.controller.signal;
  }
  map() {
    const bounds = this.bounds();
    if (!bounds) return Promise.resolve([]);
    return this.access.run("snapshot").then((s) => controlMap(s, bounds));
  }
  // Bind the review to the exact control shown, even when several have
  // the same name. Never replace it with a new snapshot at this position.
  async select(item) {
    const { signal } = this;
    if (!(await this.access.run("matches", item.target))) stale();
    signal.throwIfAborted();
    const frame = await this.read();
    signal.throwIfAborted();
    if (!frame || hit([item], item.x, item.y) !== item) stale();
    this.observation = { frame, map: [item] };
  }
  async point(text, language) {
    const target = pointTarget(text, language);
    if (!target) return false;
    const { signal } = this;
    const item = findLabel(await this.map(), target);
    if (
      !item ||
      signal.aborted ||
      !(await this.access.run("matches", item.target)) ||
      signal.aborted
    )
      return false;
    this.showLabel({
      action: "label",
      text: target.label,
      x: item.x,
      y: item.y,
    });
    return true;
  }
  // Start a read only for a command, never for idle live video. Without
  // permission to share labels, model inference starts without waiting for it.
  async observe(frame, share = false) {
    if (!frame) {
      this.observation = null;
      this.access.close();
      return "";
    }
    const current = (this.observation = { frame, map: this.map() });
    if (!share) return "";
    const controls = await current.map;
    return this.observation === current ? hints(controls) : "";
  }
  takeFrame() {
    const cached = this.cached;
    this.cached = null;
    return cached && performance.now() - cached.at < 180 ? cached.frame : null;
  }
  async before(step, check) {
    const { signal, observation } = this;
    this.cached = null;
    signal.throwIfAborted();
    if (this.unverified && !observation?.map && mutates(step))
      throw Error("Paused · Waiting for a new screen.");
    const click = step.action.includes("click");
    const item =
      click && step.x != null && observation
        ? hit(await (observation.map ??= this.map()), step.x, step.y)
        : null;
    signal.throwIfAborted();
    if (mutates(step)) {
      this.attempt = signature(step, item);
      if (this.attempt === this.retry)
        throw Error("Paused · That action had no visible effect.");
    }
    const review = needsReview(step, item);
    if (!click && !review) return {};
    await check();
    const frame = observation?.frame ?? (await this.read());
    if (!observation) this.observation = { frame, map: null };
    signal.throwIfAborted();
    if (!frame) stale();
    if (review) {
      if (!(await this.approve({ step, item, frame, signal })))
        throw Error("Action cancelled");
      signal.throwIfAborted();
      await this.delay(85);
      signal.throwIfAborted();
      await check(true);
      const now = await this.read();
      signal.throwIfAborted();
      if (!this.patchMatches(frame, now, step)) stale();
    }
    await check();
    if (!item) return { frame };
    if (centerButton(step, item)) {
      // Native activation can await a slow app. Preserve takeover while it runs.
      let paused;
      const poll = setInterval(
        () =>
          Promise.resolve()
            .then(() => check())
            .catch((error) => {
              if (!signal.aborted && !paused) {
                paused = error;
                this.access.close();
              }
            }),
        35,
      );
      let ok;
      try {
        ok = await this.access.run("press", { ...item.target, check });
      } finally {
        clearInterval(poll);
      }
      if (paused) throw paused;
      signal.throwIfAborted();
      // A timed-out activation may have succeeded. Never send a second click.
      if (!ok)
        throw Error(
          "Paused · Couldn’t confirm this button. No second click was sent.",
        );
      return { pressed: true };
    }
    return { frame, target: item.target };
  }
  async recheck({ target, frame }, step) {
    return;
  }
  async after(step, more) {
    if (!mutates(step)) return "";
    const { signal, observation } = this;
    if (!observation) return "";
    const next = async () => {
      signal.throwIfAborted();
      const frame = await this.read();
      signal.throwIfAborted();
      if (!frame) throw Error("No current screen. Paused.");
      return frame;
    };
    let frame = await next();
    // Pay for another sample only if the first frame looks unchanged.
    if (frame === observation.frame) {
      await this.delay(120);
      frame = await next();
    }
    const clickUnchanged =
      !more &&
      step.action.includes("click") &&
      step.x != null &&
      this.patchMatches(observation.frame, frame, step);
    this.unverified = frame === observation.frame || clickUnchanged;
    this.retry = this.unverified ? this.attempt : null;
    this.cached = { frame, at: performance.now() };
    // Another complete call can arrive in this same model response.
    // Keep its baseline, but never reuse the previous control identities.
    this.observation = { frame, map: null };
    return this.unverified
      ? uncertain + (more ? " Remaining actions were skipped." : "")
      : changed;
  }
}
module.exports = { Guard, needsReview, mutates };
