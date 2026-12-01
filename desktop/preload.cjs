const { contextBridge, ipcRenderer, webFrame } = require('electron');

const MIN_ZOOM = 0.6;
const MAX_ZOOM = 2.0;

function clampZoom(z) {
  return Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z)) * 100) / 100;
}

contextBridge.exposeInMainWorld('kajetDesktop', {
  getZoom: () => Math.round(webFrame.getZoomFactor() * 100) / 100,
  setZoom: (factor) => {
    const next = clampZoom(factor);
    webFrame.setZoomFactor(next);
    ipcRenderer.send('kajet:set-zoom', next);
    return next;
  },
});
