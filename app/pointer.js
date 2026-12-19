// DaFeiYu's own virtual pointer: leaves the user's mouse alone during thinking
// and glides a blue overlay cursor to the target, borrowing the OS cursor only
// for ~35ms at click time and restoring it immediately in finally.
const { setTimeout: wait } = require("node:timers/promises");

class Pointer {
  constructor({ driver, cursor, toScreen = (p) => p, delay = wait }) {
    Object.assign(this, { driver, cursor, toScreen, delay });
  }
  // Never click in the middle of the user's drag / mouse press.
  async free(check) {
    for (let i = 0; i < 100; i++) {
      await check();
      if (!this.driver.pressing?.()) return;
      await this.delay(50);
    }
    throw Error("Paused · You took control");
  }
  // Borrow the real cursor briefly for a click or scroll, then return it home.
  async borrow(target, check, act) {
    await this.free(check);
    const home = await this.cursor();
    const place = this.toScreen(target);
    await this.driver.move(place);
    try {
      this.driver.pin?.(place);
      await this.delay(35);
      await check();
      const now = await this.cursor();
      if (now.x !== target.x || now.y !== target.y) {
        await this.driver.move(place);
      }
      // Guard against a hanging input driver so ClipCursor is always released.
      let timer;
      try {
        await Promise.race([
          Promise.resolve(act(place)),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error("Pointer action timed out")), 3000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      await this.delay(45);
    } finally {
      try {
        this.driver.unpin?.();
      } catch {}
      try {
        const now = await this.cursor();
        const hand = { x: now.x - target.x, y: now.y - target.y };
        if (Math.hypot(hand.x, hand.y) > 200) hand.x = hand.y = 0;
        await this.driver.move(
          this.toScreen({
            x: Math.round(home.x + hand.x),
            y: Math.round(home.y + hand.y),
          }),
        );
      } catch {}
    }
  }
}

// On Windows 10, SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE) doesn't hide
// transparent layered windows from screen capture; fade the overlay briefly
// while taking screenshots so our own virtual pointer never appears in frames.
class Unseen {
  constructor({ win, needed, showing, delay = wait }) {
    Object.assign(this, { win, needed, showing, delay, reading: 0 });
  }
  async read(picture) {
    if (!this.needed || !this.showing() || this.win.isDestroyed()) {
      return picture();
    }
    if (!this.reading++) this.win.setOpacity(0);
    try {
      await this.delay(110);
      return await picture();
    } finally {
      if (!--this.reading && !this.win.isDestroyed()) this.win.setOpacity(1);
    }
  }
}

module.exports = { Pointer, Unseen };
