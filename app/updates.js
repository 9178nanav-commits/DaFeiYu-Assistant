// Portable build: auto-updater disabled so upstream releases never overwrite custom DaFeiYu build.
class Updates {
  schedule() {}
  check() {
    return Promise.resolve({ status: "portable" });
  }
  install() {
    return Promise.resolve(false);
  }
}
module.exports = { Updates };
