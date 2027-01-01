/*
 * Gesten auf dem Plan: ein Finger dreht, zwei Finger zoomen und schieben, Tippen wählt ein Teil.
 * Mit der Maus: ziehen dreht, Umschalttaste oder rechte Taste schiebt, Mausrad zoomt.
 */

/** Welches Teil liegt an dieser Stelle des Bildschirms? -1 = keins */
function findPieceAt(x, y) {
  const maxMissDistance = 26; // knapp daneben zählt auch, Finger sind dick
  let nearestIndex = -1;
  let nearestDistance = maxMissDistance;
  // Von vorn nach hinten, also rückwärts durch die Zeichenreihenfolge
  const items = [...scene.items].sort((a, b) => b.depth - a.depth);
  for (const { screenCorners, pieceIndex } of items) {
    if (!screenCorners) continue;
    if (isInsidePolygon(x, y, screenCorners)) return pieceIndex;
    const centerX = (screenCorners[0].x + screenCorners[2].x) / 2;
    const centerY = (screenCorners[0].y + screenCorners[2].y) / 2;
    const distance = Math.hypot(centerX - x, centerY - y);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestIndex = pieceIndex;
    }
  }
  return nearestIndex;
}

/** Zählt, wie oft ein Strahl nach rechts den Rand schneidet. Ungerade heißt: innen. */
function isInsidePolygon(x, y, corners) {
  let isInside = false;
  corners.forEach((corner, i) => {
    const previous = corners.at(i - 1);
    const crossesRow = corner.y > y !== previous.y > y;
    if (!crossesRow) return;
    const crossingX = ((previous.x - corner.x) * (y - corner.y)) / (previous.y - corner.y) + corner.x;
    if (x < crossingX) isInside = !isInside;
  });
  return isInside;
}

function selectPiece(index) {
  if (editor.isBusy || race) return;
  editor.buildStep = null;
  editor.selectedIndex = index === editor.selectedIndex ? -1 : index;
  const piece = state.track[editor.selectedIndex];
  showMessage(
    piece ? `${editor.selectedIndex + 1}. ${pieceName(piece)} gewählt. Neue Teile kommen direkt dahinter.` : '',
  );
  refresh();
}

function setUpGestures() {
  const tapTolerance = 7; // px, darunter ist es ein Tippen und kein Ziehen
  /** Finger auf dem Plan: pointerId → { x, y } */
  const pointers = new Map();
  let tapPosition = null;
  let hasMoved = false;
  let saveTimer = 0;

  const saveSoon = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveToBrowser, 250);
  };
  const positionOf = (event) => ({ x: event.offsetX, y: event.offsetY });
  const distanceBetween = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  canvas.onpointerdown = (event) => {
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, positionOf(event));
    if (pointers.size === 1) {
      hasMoved = false;
      tapPosition = positionOf(event);
    } else {
      hasMoved = true;
    }
  };

  canvas.onpointermove = (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous || !state.camera) return;
    const current = positionOf(event);
    const deltaX = current.x - previous.x;
    const deltaY = current.y - previous.y;

    if (pointers.size === 1) {
      if (!hasMoved && distanceBetween(current, tapPosition) < tapTolerance) return;
      hasMoved = true;
      const isPanning = event.shiftKey || event.buttons === 2;
      if (isPanning) panCamera(deltaX, deltaY);
      else rotateCamera(deltaX, deltaY);
    } else if (pointers.size === 2) {
      const [, other] = [...pointers].find(([pointerId]) => pointerId !== event.pointerId);
      const previousSpread = distanceBetween(previous, other);
      const spread = distanceBetween(current, other);
      panCamera(deltaX / 2, deltaY / 2);
      if (previousSpread > 10 && spread > 10) {
        zoomCameraAt(spread / previousSpread, (current.x + other.x) / 2, (current.y + other.y) / 2);
      }
    }
    pointers.set(event.pointerId, current);
    schedulePaint();
  };

  const releasePointer = (event) => {
    if (!pointers.delete(event.pointerId)) return;
    const isTap = event.type === 'pointerup' && !hasMoved && !pointers.size;
    if (isTap) selectPiece(findPieceAt(tapPosition.x, tapPosition.y));
    if (hasMoved) {
      updateViewButton();
      saveSoon();
    }
  };
  canvas.onpointerup = releasePointer;
  canvas.onpointercancel = releasePointer;
  canvas.onlostpointercapture = releasePointer;
  canvas.oncontextmenu = (event) => event.preventDefault();

  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      if (!state.camera) return;
      zoomCameraAt(Math.exp(-clamp(event.deltaY, -80, 80) * 0.003), event.offsetX, event.offsetY);
      schedulePaint();
      saveSoon();
    },
    { passive: false },
  );
}
