/*
 * Zustand, Rückgängig und Speichern.
 *
 * state   was gespeichert wird: Bestand, Maße, Platz, Kamera und Strecke
 * editor  was nur für diesen Besuch zählt: Auswahl, Aufbauschritt, Varianten
 */
let state = createSampleState();

const editor = {
  /** Index des gewählten Teils, -1 = keins */
  selectedIndex: -1,
  /** Schrittweiser Aufbau: so viele Teile sind zu sehen, null = alle */
  buildStep: null,
  showSupportNumbers: false,
  /** Gefundene Wege, die Strecke zu schließen, zum Durchblättern */
  closingVariants: null,
  variantIndex: 0,
  /** Der Löser rechnet, Eingaben warten */
  isBusy: false,
};

/** Gespeicherte Strecken: [{ name, track, measures }] */
let savedPlans = [];

const undoStack = [];
const redoStack = [];
const MAX_UNDO = 200;
const STORAGE_KEY = 'go-planer';

const byId = (id) => document.getElementById(id);

let messageTimer = 0;

/** Zeigt eine Meldung über den Knöpfen. Sie verschwindet von selbst, damit der Plan frei bleibt. */
function showMessage(text) {
  clearTimeout(messageTimer);
  byId('message').textContent = text;
  const readingTime = 3000 + text.length * 60; // ms
  messageTimer = setTimeout(() => {
    if (!editor.isBusy) byId('message').textContent = '';
  }, readingTime);
}

/* ---------- Ändern und Rückgängig ---------- */

const takeSnapshot = () => {
  const { stock, track, measures, room, isSample } = state;
  return JSON.stringify({ stock, track, measures, room, isSample });
};

/**
 * Gibt allen Teilen ohne Nummer die nächste in der Baureihenfolge. Das passiert erst vor der nächsten
 * Änderung, bis dahin gelten sie als neu. Brücken richten sich danach: Das neuere Teil weicht aus.
 */
function numberNewPieces() {
  const nextOrder = Math.max(0, ...state.track.map(({ order }) => order ?? 0)) + 1;
  for (const piece of state.track) piece.order ??= nextOrder;
}

/** Merkt sich den jetzigen Stand, bevor etwas geändert wird. */
function rememberForUndo() {
  numberNewPieces();
  undoStack.push(takeSnapshot());
  if (undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack.length = 0;
  editor.closingVariants = null;
  editor.buildStep = null;
}

/** Jede Änderung an Strecke oder Bestand läuft hier durch. */
function applyChange(change, message = '') {
  rememberForUndo();
  change();
  showMessage(message);
  refresh();
}

function restoreSnapshot(fromStack, toStack) {
  if (editor.isBusy || !fromStack.length) return;
  toStack.push(takeSnapshot());
  Object.assign(state, JSON.parse(fromStack.pop()));
  editor.selectedIndex = -1;
  editor.closingVariants = null;
  editor.buildStep = null;
  showMessage('');
  showRoomInputs();
  refresh();
}

const undo = () => restoreSnapshot(undoStack, redoStack);
const redo = () => restoreSnapshot(redoStack, undoStack);

/* ---------- Speicherformat ----------
 * Im Speicher und im Streckencode steht eine kompakte Form: Teile als [id, Richtung, Höhe, Baureihenfolge],
 * hinten darf etwas fehlen,
 * Maße als „len“, Kamera mit kurzen Namen. Sie muss gleich bleiben, damit alte Strecken laden.
 */

function packPiece({ type, side, lift, order }) {
  if (order) return [type, side, lift, order];
  if (lift) return [type, side, lift];
  return hasTwoDirections(PART_BY_ID[type]) ? [type, side] : [type];
}

const packPlan = ({ name, track, measures }) => ({ name, track: track.map(packPiece), len: measures });

function packState() {
  // Im Rennen gehört die Kamera dem Rennen. Gespeichert wird die Ansicht von davor.
  const camera = race?.savedCamera ?? state.camera;
  return {
    stock: state.stock,
    len: state.measures,
    room: state.room,
    sample: state.isSample,
    cam: camera && {
      yaw: camera.yaw,
      tilt: camera.tilt,
      k: camera.zoom,
      t: camera.target,
      w: camera.width,
      h: camera.height,
    },
    track: state.track.map(packPiece),
  };
}

const packAll = () => ({ S: packState(), plans: savedPlans.map(packPlan) });

/** Bringt ein eingegebenes Maß in einen sinnvollen Bereich. */
function validMeasure(key, value) {
  const fallback = createSampleState().measures[key];
  const number = Math.round(Number(value));
  // Beim Versatz ist 0 eine gültige Angabe, sonst heißt 0 oder leer: Standardmaß.
  if (key === 'loop') return value === '' || value == null || isNaN(number) ? fallback : clamp(number, 0, 230);
  const [min, max] = key === 'v90' ? [100, 400] : [30, 1500];
  return clamp(number || fallback, min, max);
}

const validCount = (value) => clamp(Math.floor(Number(value)) || 0, 0, MAX_STOCK);

const validRoomSize = (value) => (Number(value) > 0 && isFinite(value) ? String(Number(value)) : '');

function unpackPiece(packed) {
  if (!Array.isArray(packed) || !Object.hasOwn(PART_BY_ID, packed[0])) return null;
  const [type, side, lift, order] = packed;
  const piece = makePiece(type, side < 0 ? -1 : 1, clamp(Math.round(Number(lift)) || 0, -MAX_LIFT, MAX_LIFT));
  if (Number.isSafeInteger(order) && order > 0) piece.order = order;
  return piece;
}

function unpackCamera(packed) {
  const isNumber = (value) => typeof value === 'number' && isFinite(value);
  const isValid =
    packed &&
    ['yaw', 'tilt', 'k', 'w', 'h'].every((key) => isNumber(packed[key])) &&
    packed.k > 0 &&
    packed.w > 0 &&
    packed.h > 0 &&
    Array.isArray(packed.t) &&
    packed.t.length === 3 &&
    packed.t.every(isNumber);
  if (!isValid) return null;
  return {
    yaw: packed.yaw,
    tilt: clamp(packed.tilt, MIN_TILT, MAX_TILT),
    zoom: packed.k,
    target: [...packed.t],
    width: packed.w,
    height: packed.h,
  };
}

/** Prüft fremde Daten Feld für Feld. null, wenn keine Strecke darin steckt. */
function unpackState(packed) {
  if (!Array.isArray(packed?.track)) return null;
  const unpacked = createSampleState();
  unpacked.isSample = Boolean(packed.sample);
  for (const { id } of STOCK_PARTS) unpacked.stock[id] = validCount(packed.stock?.[id]);
  for (const key in unpacked.measures) unpacked.measures[key] = validMeasure(key, packed.len?.[key]);
  unpacked.room = [0, 1].map((i) => validRoomSize(packed.room?.[i]));
  unpacked.track = packed.track.map(unpackPiece).filter(Boolean).slice(0, MAX_PIECES);
  unpacked.camera = unpackCamera(packed.cam);
  return unpacked;
}

/** Unlesbare Einträge fallen weg, ohne die übrigen mitzureißen. */
function unpackPlans(packedPlans) {
  if (!Array.isArray(packedPlans)) return [];
  return packedPlans.flatMap((packed) => {
    const content = unpackState(packed);
    return content ? [{ name: String(packed.name), track: content.track, measures: content.measures }] : [];
  });
}

/* ---------- Browser-Speicher und Streckencode ---------- */

let hasUserActed = false;
for (const eventName of ['pointerdown', 'keydown', 'wheel', 'change']) {
  addEventListener(eventName, () => (hasUserActed = true), { capture: true, once: true, passive: true });
}

/** Speichert erst nach der ersten Eingabe. Wer nur schaut, bekommt nichts in den Browser gelegt. */
function saveToBrowser() {
  if (!hasUserActed) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(packAll()));
  } catch {
    // Privater Modus oder voller Speicher: Die App läuft trotzdem, nur ohne Gedächtnis.
  }
}

function loadPacked(packed) {
  if (!packed) return;
  state = unpackState(packed.S) || state;
  savedPlans = unpackPlans(packed.plans);
}

function loadFromBrowser() {
  try {
    loadPacked(JSON.parse(localStorage.getItem(STORAGE_KEY)));
  } catch {
    // Kein Zugriff oder kaputter Eintrag: Es bleibt beim Beispiel.
  }
}

function createShareCode() {
  const { stock, track, len, room } = packState();
  return btoa(JSON.stringify({ stock, track, len, room }));
}

/** null, wenn der Code unvollständig oder kaputt ist */
function readShareCode(code) {
  try {
    return unpackState(JSON.parse(atob(code.trim())));
  } catch {
    return null;
  }
}
