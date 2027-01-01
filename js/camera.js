/*
 * Kamera: Sie bleibt stehen, bis jemand sie bewegt.
 *
 * state.camera = {
 *   yaw, tilt      Drehung und Neigung in Grad (90 = genau von oben)
 *   zoom           Pixel je Millimeter
 *   target         Punkt, auf den sie blickt
 *   width, height  Bildgröße, für die der Zoom gilt
 * }
 */
const DEFAULT_YAW = 208;
const DEFAULT_TILT = 36;
const MIN_TILT = 10;
const MAX_TILT = 90;
/** Ab dieser Neigung gilt die Ansicht als „von oben“. */
const TOP_VIEW_TILT = 80;
const canvas = byId('trackCanvas');
const canvasContext = canvas.getContext('2d');

/** Größe des Plans in CSS-Pixeln */
const view = { width: 0, height: 0 };

/** Aus der Kamera vorberechnete Werte für project() */
let projection = { cosYaw: 1, sinYaw: 0, cosTilt: 0, sinTilt: 1, zoom: 1, offsetX: 0, offsetY: 0 };

/** Platz in Pixeln, den die Anzeige oben und die Knöpfe unten verdecken */
const HEADER_HEIGHT = 70;
const FOOTER_HEIGHT = 76;
const viewCenterY = () => (HEADER_HEIGHT + view.height - FOOTER_HEIGHT) / 2;

/** Raumpunkt auf den Bildschirm. Größere Tiefe heißt: näher am Betrachter. */
function project([x, y, z]) {
  const { cosYaw, sinYaw, cosTilt, sinTilt, zoom, offsetX, offsetY } = projection;
  const across = x * cosYaw - y * sinYaw;
  const along = x * sinYaw + y * cosYaw;
  return {
    x: across * zoom + offsetX,
    y: (along * sinTilt - z * cosTilt) * zoom + offsetY,
    depth: along * cosTilt + z * sinTilt,
  };
}

/** Umkehrung von project() für Punkte auf dem Boden */
function screenToFloor(screenX, screenY) {
  const { cosYaw, sinYaw, sinTilt, zoom, offsetX, offsetY } = projection;
  const across = (screenX - offsetX) / zoom;
  const along = (screenY - offsetY) / zoom / sinTilt;
  return [across * cosYaw + along * sinYaw, -across * sinYaw + along * cosYaw];
}

/** Richtung vom Plan zum Betrachter */
const viewDirection = () => [
  projection.sinYaw * projection.cosTilt,
  projection.cosYaw * projection.cosTilt,
  projection.sinTilt,
];

/** Nach jeder Kameraänderung aufrufen, bevor projiziert wird. */
function updateProjection() {
  const { yaw, tilt, zoom, target } = state.camera;
  projection = {
    cosYaw: Math.cos(yaw * DEGREES),
    sinYaw: Math.sin(yaw * DEGREES),
    cosTilt: Math.cos(tilt * DEGREES),
    sinTilt: Math.sin(tilt * DEGREES),
    zoom,
    offsetX: 0,
    offsetY: 0,
  };
  const center = project(target);
  projection.offsetX = view.width / 2 - center.x;
  projection.offsetY = viewCenterY() - center.y;
}

/** Verschiebt den Blick um Bildschirmpixel. */
function panCamera(deltaX, deltaY) {
  const { camera } = state;
  const { cosYaw, sinYaw, sinTilt } = projection;
  const across = -deltaX / camera.zoom;
  const along = -deltaY / camera.zoom / Math.max(0.35, sinTilt); // flach betrachtet sonst unendlich schnell
  camera.target[0] += across * cosYaw + along * sinYaw;
  camera.target[1] += -across * sinYaw + along * cosYaw;
  updateProjection();
}

/** Zoomt so, dass der Punkt unter dem Finger liegen bleibt. */
function zoomCameraAt(factor, screenX, screenY) {
  const { camera } = state;
  const zoom = clamp(camera.zoom * factor, 0.03, 6);
  const shift = camera.zoom / zoom - 1;
  panCamera((screenX - view.width / 2) * shift, (screenY - viewCenterY()) * shift);
  camera.zoom = zoom;
  updateProjection();
}

function rotateCamera(deltaX, deltaY) {
  const { camera } = state;
  camera.yaw = modulo(camera.yaw - deltaX * 0.45, 360);
  camera.tilt = clamp(camera.tilt + deltaY * 0.35, MIN_TILT, MAX_TILT);
}

const isTopView = () => state.camera?.tilt > TOP_VIEW_TILT;

/** Stellt den Zoom so ein, dass die ganze Strecke zu sehen ist. Die Blickrichtung bleibt. */
function fitCamera() {
  const { yaw, tilt } = state.camera || { yaw: DEFAULT_YAW, tilt: DEFAULT_TILT };
  const points = scene.outline;
  const center = [0, 1, 2].map((axis) => {
    const values = points.map((point) => point[axis]);
    return (Math.min(...values) + Math.max(...values)) / 2;
  });

  // Erst mit Zoom 1 messen, dann passend vergrößern
  state.camera = { yaw, tilt, zoom: 1, target: center, width: view.width, height: view.height };
  updateProjection();
  const bounds = floorBounds(points.map(project).map(({ x, y }) => [x, y]));
  const projectedCenter = project(center);
  const zoom = Math.min(
    1.2,
    (view.width - 40) / (bounds.maxX - bounds.minX + 80),
    (view.height - FOOTER_HEIGHT - 90) / (bounds.maxY - bounds.minY + 50),
  );
  state.camera.zoom = zoom;
  updateProjection();
  panCamera(
    (projectedCenter.x - (bounds.minX + bounds.maxX) / 2) * zoom,
    (projectedCenter.y - (bounds.minY + bounds.maxY) / 2) * zoom,
  );
}

const isWholeTrackVisible = () =>
  scene.outline.every((point) => {
    const { x, y } = project(point);
    return x >= 0 && x <= view.width && y >= 0 && y <= view.height;
  });

/** Zoomt nur heraus, und nur wenn sonst etwas außerhalb des Bildes läge. */
function keepInView(points) {
  if (!state.camera) return;
  updateProjection();
  const halfWidth = view.width / 2 - 24;
  const halfHeight = (view.height - FOOTER_HEIGHT - HEADER_HEIGHT) / 2;
  let factor = 1;
  for (const point of points) {
    const { x, y } = project(point);
    factor = Math.min(
      factor,
      halfWidth / Math.max(1, Math.abs(x - view.width / 2)),
      halfHeight / Math.max(1, Math.abs(y - viewCenterY())),
    );
  }
  if (factor < 1) {
    state.camera.zoom *= Math.max(0.05, factor);
    updateProjection();
  }
  paint();
  saveToBrowser();
}

/** Passt Leinwand und Zoom an, wenn sich die Größe des Plans ändert. */
function resizeCanvas() {
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width || !height || (width === view.width && height === view.height)) return;
  const pixelRatio = Math.min(2, devicePixelRatio || 1);
  view.width = width;
  view.height = height;
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  if (!scene) return;

  const { camera } = state;
  if (!camera) {
    fitCamera();
  } else if (camera.width !== width || camera.height !== height) {
    // Über die kürzere Seite gerechnet, damit Vergrößern und Verkleinern sich genau aufheben
    camera.zoom *= Math.min(width, height) / Math.min(camera.width, camera.height);
    camera.width = width;
    camera.height = height;
  }
  paint();
}
