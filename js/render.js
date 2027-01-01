/*
 * Zeichnet das Modell auf die Leinwand. Verdeckung löst der Maler-Algorithmus:
 * Alles wird nach Tiefe sortiert und von hinten nach vorn gemalt.
 */
const CANVAS_FONT = 'Saira, Arial, sans-serif';

/** Farbe der Teppichlinien, kommt aus dem CSS und folgt dem hellen oder dunklen Design */
let carpetLineColor = '#3473e2';

function addOutline(points) {
  points.forEach((point, i) => {
    const { x, y } = project(point);
    if (i) canvasContext.lineTo(x, y);
    else canvasContext.moveTo(x, y);
  });
  canvasContext.closePath();
}

function fillShape(points, color) {
  canvasContext.beginPath();
  addOutline(points);
  canvasContext.fillStyle = color;
  canvasContext.fill();
}

/** Umrandet die zuletzt gezeichnete Form. */
function strokeShape(color, width) {
  canvasContext.strokeStyle = color;
  canvasContext.lineWidth = width;
  canvasContext.stroke();
}

/** Linie im Raum. Die Breite ist in mm angegeben und wächst mit dem Zoom. */
function drawLine(from, to, color, width) {
  const start = project(from);
  const end = project(to);
  canvasContext.beginPath();
  canvasContext.moveTo(start.x, start.y);
  canvasContext.lineTo(end.x, end.y);
  // Runde Enden ragen über das Segment hinaus. Bei den hellen Spuren gäbe das Flecken.
  canvasContext.lineCap = color === COLORS.lane ? 'butt' : 'round';
  strokeShape(color, Math.max(0.5, width * projection.zoom));
}

function drawCarpet() {
  const maxLines = 110;
  const bounds = floorBounds([
    screenToFloor(0, 0),
    screenToFloor(view.width, 0),
    screenToFloor(view.width, view.height),
    screenToFloor(0, view.height),
  ]);
  const { minX, maxX, minY, maxY } = bounds;
  let spacing = 100;
  while ((maxX - minX + maxY - minY) / spacing > maxLines) spacing *= 2;

  const addGridLine = (from, to) => {
    const start = project(from);
    const end = project(to);
    canvasContext.moveTo(start.x, start.y);
    canvasContext.lineTo(end.x, end.y);
  };
  canvasContext.beginPath();
  for (let x = Math.ceil(minX / spacing) * spacing; x < maxX; x += spacing) {
    addGridLine([x, minY, 0], [x, maxY, 0]);
  }
  for (let y = Math.ceil(minY / spacing) * spacing; y < maxY; y += spacing) {
    addGridLine([minX, y, 0], [maxX, y, 0]);
  }
  strokeShape(carpetLineColor, 1.5);
}

function drawShadows(segments) {
  canvasContext.beginPath();
  for (const { shadow } of segments) if (shadow) addOutline(shadow);
  canvasContext.fillStyle = 'rgba(8,22,62,.34)';
  canvasContext.fill();
}

function drawRoomFrame({ corners, isBigEnough }) {
  canvasContext.beginPath();
  addOutline(corners);
  canvasContext.setLineDash([10, 7]);
  strokeShape(isBigEnough ? '#fff' : '#ff8a92', 2.5);
  canvasContext.setLineDash([]);
}

function drawWall(wall, opacity) {
  canvasContext.globalAlpha = opacity;
  fillShape(wall.corners, '#dce6f7');
  canvasContext.globalAlpha = 1;
  strokeShape('#fff', Math.max(1, 5 * projection.zoom));
}

function drawSegment(segment, towardsViewer, isHighlighted) {
  const isTopVisible = dot(segment.middle.up, towardsViewer) > 0.02;
  segment.screenCorners = segment.corners.map(project);

  let fillColor = isTopVisible ? segment.color : '#7a8494';
  let edgeColor = isTopVisible ? '#6a7280' : '#5b6470';
  if (isHighlighted) {
    fillColor = isTopVisible ? '#846a00' : '#a58a1c';
    edgeColor = COLORS.yellow;
  }
  fillShape(segment.corners, fillColor);
  strokeShape(fillColor, 1); // schließt haarfeine Lücken zum Nachbarsegment

  for (const [from, to] of segment.edges) drawLine(from, to, edgeColor, isHighlighted ? 10 : 4);
  if (isTopVisible) {
    for (const { from, to, color, width } of segment.lines) drawLine(from, to, color, width);
    for (const { corners, color } of segment.areas) fillShape(corners, color);
  }
  if (segment.isPieceEnd) drawLine(segment.corners[1], segment.corners[2], '#8b94a3', 3);
}

/** Ein Auto aus wenigen Quadern. Nur die sichtbaren Flächen werden gemalt. */
function drawCar({ pose, color }, towardsViewer) {
  const { position, forward, up } = pose;
  const right = rightOf(pose);

  const drawBox = (back, front, halfWidth, bottom, top, boxColor) => {
    const corner = (ahead, sideways, height) =>
      addScaled(addScaled(addScaled(position, forward, ahead), right, sideways), up, height);
    const faces = [
      { normal: forward, light: 0.8, at: (a, b) => corner(front, a * halfWidth, b) },
      { normal: negate(forward), light: 0.7, at: (a, b) => corner(back, a * halfWidth, b) },
      { normal: right, light: 0.75, at: (a, b) => corner(a < 0 ? back : front, halfWidth, b) },
      { normal: negate(right), light: 0.88, at: (a, b) => corner(a < 0 ? back : front, -halfWidth, b) },
    ].map(({ normal, light, at }) => ({
      normal,
      light,
      corners: [at(-1, bottom), at(1, bottom), at(1, top), at(-1, top)],
    }));
    const lid = (height) => [
      corner(back, -halfWidth, height),
      corner(front, -halfWidth, height),
      corner(front, halfWidth, height),
      corner(back, halfWidth, height),
    ];
    faces.push(
      { normal: up, light: 1, corners: lid(top) },
      { normal: negate(up), light: 0.5, corners: lid(bottom) },
    );

    for (const { normal, light, corners } of faces) {
      if (dot(normal, towardsViewer) <= 0) continue;
      fillShape(corners, `rgb(${boxColor.map((channel) => Math.round(channel * light)).join(',')})`);
      strokeShape('rgba(0,0,0,.45)', 0.7);
    }
  };

  const black = [24, 26, 31];
  const glass = [38, 48, 66];
  const drawBody = () => {
    drawBox(-50, -30, 23, 0, 11, black); // Hinterräder
    drawBox(24, 42, 23, 0, 11, black); // Vorderräder
    drawBox(-56, 56, 20, 4, 17, color);
  };
  const drawCabin = () => {
    drawBox(-32, 18, 16, 17, 29, glass);
    drawBox(-56, -46, 22, 20, 25, color); // Heckflügel
  };
  // Was näher am Betrachter ist, kommt zuletzt.
  if (dot(up, towardsViewer) > 0) {
    drawBody();
    drawCabin();
  } else {
    drawCabin();
    drawBody();
  }
}

function drawSupportNumbers(supports) {
  canvasContext.font = `600 13px ${CANVAS_FONT}`;
  canvasContext.textAlign = 'center';
  canvasContext.textBaseline = 'middle';
  for (const { label, pose } of supports) {
    const { x, y } = project(pose.position);
    const width = canvasContext.measureText(label).width + 10;
    canvasContext.fillStyle = '#fff';
    canvasContext.fillRect(x - width / 2, y - 10, width, 20);
    canvasContext.fillStyle = COLORS.dark;
    canvasContext.fillText(label, x, y + 1);
  }
}

function drawEmptyHint() {
  canvasContext.font = `600 17px ${CANVAS_FONT}`;
  canvasContext.textAlign = 'center';
  canvasContext.textBaseline = 'alphabetic';
  canvasContext.fillStyle = '#fff';
  canvasContext.fillText('Freie Bahn. Bau das erste Teil ein.', view.width / 2, viewCenterY() - 40);
}

/** Tiefe zum Sortieren. Stützen rücken etwas nach hinten, Autos nach vorn, damit sie nicht flackern. */
function sortingDepth(item) {
  if (item.kind === 'segment') return project(item.middle.position).depth;
  if (item.kind === 'support') return project(item.anchor).depth - 40;
  return project(item.pose.position).depth + 75;
}

function paint() {
  if (!scene || !view.width || !state.camera) return;
  updateProjection();
  const pixelRatio = canvas.width / view.width;
  canvasContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  canvasContext.clearRect(0, 0, view.width, view.height);

  const { buildStep, selectedIndex } = editor;
  const isBuilding = buildStep != null;
  const isBuilt = ({ pieceIndex }) => !isBuilding || pieceIndex < buildStep;
  const isHighlighted = ({ pieceIndex }) =>
    isBuilding ? pieceIndex === buildStep - 1 : !race && pieceIndex === selectedIndex;

  const towardsViewer = viewDirection();
  const isFacingViewer = (wall) => dot(wall.normal, towardsViewer) > 0;
  const walls = isBuilding ? [] : scene.walls;

  drawCarpet();
  drawShadows(scene.segments.filter(isBuilt));
  if (scene.roomFrame) drawRoomFrame(scene.roomFrame);
  for (const wall of walls) if (isFacingViewer(wall)) drawWall(wall, 1);

  const items = scene.items.filter(isBuilt);
  if (race) {
    for (const car of race.cars) items.push({ kind: 'car', color: car.color, pose: carPose(car, race.lanes) });
  }
  for (const item of items) item.depth = sortingDepth(item);
  items.sort((a, b) => a.depth - b.depth);
  for (const item of items) {
    if (item.kind === 'segment') drawSegment(item, towardsViewer, isHighlighted(item));
    else if (item.kind === 'car') drawCar(item, towardsViewer);
    else for (const { from, to, width } of item.bars) drawLine(from, to, '#eef2f8', width);
  }

  // Von hinten gesehen stünde die Wand im Weg, deshalb fast durchsichtig.
  for (const wall of walls) if (!isFacingViewer(wall)) drawWall(wall, 0.22);

  if (scene.startLine) drawLine(...scene.startLine, '#fff', 14);
  if (scene.arrow && !race && !isBuilding) {
    fillShape(scene.arrow, COLORS.yellow);
    strokeShape(COLORS.dark, Math.max(1, 5 * projection.zoom));
  }
  if (editor.showSupportNumbers) drawSupportNumbers(scene.supports.filter(isBuilt));
  if (!state.track.length) drawEmptyHint();
}

/** Zeichnet höchstens einmal je Bild neu, egal wie viele Fingerbewegungen ankommen. */
let pendingFrame = 0;
function schedulePaint() {
  pendingFrame ||= requestAnimationFrame(() => {
    pendingFrame = 0;
    paint();
  });
}

function updateCarpetColor() {
  carpetLineColor = getComputedStyle(canvas).color;
  schedulePaint();
}

/** Strecke samt Teppich in hoher Auflösung, als PNG-Blob */
function renderPhoto() {
  const targetWidth = 2400;
  const scale = Math.min(4, targetWidth / view.width);
  const { width: originalWidth, height: originalHeight } = canvas;
  const selectedIndex = editor.selectedIndex;

  // Kurz auf der sichtbaren Leinwand groß zeichnen, kopieren, zurückstellen
  editor.selectedIndex = -1;
  canvas.width = Math.round(view.width * scale);
  canvas.height = Math.round(view.height * scale);
  paint();
  const photo = document.createElement('canvas');
  photo.width = canvas.width;
  photo.height = canvas.height;
  const photoContext = photo.getContext('2d');
  photoContext.fillStyle = getComputedStyle(byId('stage')).backgroundColor;
  photoContext.fillRect(0, 0, photo.width, photo.height);
  photoContext.drawImage(canvas, 0, 0);
  editor.selectedIndex = selectedIndex;
  canvas.width = originalWidth;
  canvas.height = originalHeight;
  paint();

  photoContext.fillStyle = '#fff';
  photoContext.font = `800 ${16 * scale}px ${CANVAS_FONT}`;
  const metres = formatNumber(totalLength(scene.layout.track) / 1000, 2);
  photoContext.fillText(`${metres} m, ${state.track.length} Teile`, 18 * scale, 30 * scale);
  return new Promise((resolve) => photo.toBlob(resolve, 'image/png'));
}
