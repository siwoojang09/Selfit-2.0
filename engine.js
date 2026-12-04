(() => {
  const base = new URL('.', document.currentScript.src);
  const initial = {
    model: 'female', outfit: 'classic', render3D: true, gravity: 9.81, wind: 2, direction: 35, turbulence: 0.2, speed: 1,
    walking: true, playing: false, fabric: 'linen', color: '#e9dfce',
    topColor: '#b4532e', view: 'front', wireframe: false, grid: true, zoom: 1, time: 0
  };
  let options = { ...initial };
  let engine, pending;
  window.DrapeEngine = {
    init(container, gestureSurface) {
      if (pending) return pending;
      pending = import(new URL('scene.mjs?v=2026-12-04measured', base)).then(({ createScene }) => {
        engine = createScene(container, options, gestureSurface);
        window.dispatchEvent(new CustomEvent('drape:ready', {detail: engine.stats()}));
        return true;
      }).catch(error => {
        pending = null;
        window.dispatchEvent(new CustomEvent('drape:error', {detail: error.message}));
        console.error('3D fitting scene:', error);
        return false;
      });
      return pending;
    },
    set(changes) {
      Object.assign(options, changes);
      engine?.update(changes);
    },
    zoomBy(factor) {
      engine?.zoomBy(factor);
    },
    reset() {
      Object.assign(options, initial);
      engine?.reset();
      engine?.update(options);
    },
    getMotion() {
      return engine?.motion() || null;
    },
    getTime() { return engine?.time || 0; },
    getStats() {
      return engine?.stats() || {};
    }
  };
})();
