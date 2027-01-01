/*
 * Teilekatalog und Startzustand.
 *
 * Die IDs (c90, s342 …) stecken in gespeicherten Strecken und Streckencodes.
 * Wer sie umbenennt, macht alte Speicherstände unlesbar.
 *
 * Felder eines Katalogeintrags:
 *   radius, angle  Kurve: Radius der Fahrbahnmitte in mm, Winkel in Grad
 *   length         Gerade: Länge in mm
 *   isVertical     Looping-Viertel, das nach oben oder unten führt
 *   isBanked       Kurve mit Querneigung
 *   isComposite    besteht aus anderen Teilen und hat keinen eigenen Bestand
 *   icon           SVG-Pfad für die Knöpfe, bei Kurven für „rechts“
 *   thinIcon       Symbol mit dünnerem Strich zeichnen
 */
const CURVE_90_ICON = 'M10 36A22 22 0 0 1 34 14';
const CURVE_45_ICON = 'M14 37A34 34 0 0 1 25 10';
const STRAIGHT_ICON = 'M20 36V4';

const PARTS = [
  { id: 'c90', name: 'Kurve 90°', radius: 171, angle: 90, icon: CURVE_90_ICON },
  { id: 'c45', name: 'Kurve 45°', radius: 171, angle: 45, icon: CURVE_45_ICON },
  { id: 's342', name: 'Lange Gerade', length: 342, note: '342 mm', icon: STRAIGHT_ICON },
  { id: 's114', name: 'Kurze Gerade', length: 114, note: '114 mm', icon: STRAIGHT_ICON },
  { id: 'start', name: 'Start-Ziel', length: 114, icon: STRAIGHT_ICON },
  { id: 'count', name: 'Rundenzähler', length: 114, icon: STRAIGHT_ICON },
  {
    id: 'v90',
    name: 'Looping-Teil',
    isVertical: true,
    note: 'Viertel, einspurig',
    icon: 'M4 34H12A20 20 0 0 0 32 14V4',
    iconDown: 'M4 8H12A20 20 0 0 1 32 28V37',
  },
  {
    id: 'loop',
    name: 'Looping komplett',
    isComposite: true,
    note: 'aus 8 Looping-Teilen',
    icon: 'M4 35H20A12 12 0 1 0 12 30Q18 35 36 35',
    thinIcon: true,
  },
  { id: 'b45', name: 'Steilkurve 45°', radius: 171, angle: 45, isBanked: true, icon: CURVE_45_ICON },
  { id: 'k2', name: 'Kurve 45° groß', radius: 285, angle: 45, note: 'Radius 2', icon: CURVE_45_ICON },
  { id: 'jump', name: 'Sprungschanze', length: 456, icon: 'M4 32Q12 32 17 20M26 20Q30 32 37 32' },
  { id: 'cross', name: 'Kreuzung', length: 342, note: 'zählt ab 2 Durchfahrten', icon: 'M20 36V4M4 20H36' },
  {
    id: 'swap',
    name: 'Spurwechsel',
    length: 342,
    icon: 'M12 36C12 20 28 20 28 4M28 36C28 20 12 20 12 4',
    thinIcon: true,
  },
  {
    id: 'narrow',
    name: 'Engstelle',
    length: 342,
    icon: 'M10 36Q20 20 10 4M30 36Q20 20 30 4',
    thinIcon: true,
  },
  { id: 's171', name: 'Halbe Gerade', length: 171, note: '171 mm', icon: STRAIGHT_ICON },
  { id: 's100', name: 'Ausgleich', length: 100, note: '100 mm', icon: STRAIGHT_ICON },
  { id: 'own', name: 'Sonderteil', length: 342, icon: STRAIGHT_ICON },
];

const PART_BY_ID = Object.fromEntries(PARTS.map((part) => [part.id, part]));

/** Teile, die man zählen und in die Kiste legen kann. */
const STOCK_PARTS = PARTS.filter((part) => !part.isComposite);

/** Ein zweispuriges Viertel braucht zwei einspurige Looping-Teile, ein ganzer Looping acht. */
const LOOP_PARTS_PER_QUARTER = 2;
const LOOP_PARTS_PER_LOOP = 8;

const MAX_STOCK = 99;
const MAX_PIECES = 300;
/** Größte Höhenänderung eines einzelnen Teils in mm und die Schrittweite der Knöpfe. */
const MAX_LIFT = 90;
const LIFT_STEP = 30;

/** Beschriftung der Maße, die unter „Maße prüfen“ einstellbar sind. */
const MEASURE_LABELS = {
  start: 'Start-Ziel Länge',
  count: 'Rundenzähler Länge',
  jump: 'Sprung gesamt',
  swap: 'Spurwechsel Länge',
  narrow: 'Engstelle Länge',
  own: 'Sonderteil Länge',
  v90: 'Looping Radius',
  loop: 'Looping seitlicher Versatz',
};

/** Inhalte laut Händlerangaben. */
const PACKS = [
  { name: 'Looping-Set', note: '61661', contents: { v90: 8, s114: 3 } },
  { name: 'Ausbauset 1', note: 'Kurven und Spurwechsel', contents: { c90: 2, swap: 2, s342: 2 } },
  { name: 'Kurze Geraden', note: '61658', contents: { s100: 3, s114: 3 } },
  { name: 'Kurven 90°', note: '61603, 2 Stück', contents: { c90: 2 } },
];

/**
 * Ein verbautes Teil.
 * side: 1 = rechts (Looping-Teil: nach oben), -1 = links (nach unten). Bei Geraden ohne Bedeutung.
 * lift: um so viele mm liegt das Ende höher als der Anfang.
 */
/**
 * lift ist die von Hand eingestellte Höhenänderung in mm.
 * Dazu kommt später „order“, die Baureihenfolge, siehe numberNewPieces.
 */
const makePiece = (type, side = 1, lift = 0) => ({ type, side, lift });

const isCurve = (piece) => Boolean(PART_BY_ID[piece.type].radius);
const isQuarterLoop = (piece) => Boolean(PART_BY_ID[piece.type].isVertical);
const isFullLoop = (piece) => piece.type === 'loop';
const isLoopPiece = (piece) => isQuarterLoop(piece) || isFullLoop(piece);
const isBanked = (piece) => Boolean(PART_BY_ID[piece.type].isBanked);

/** Gibt es das Teil in zwei Richtungen? */
const hasTwoDirections = (part) => Boolean(part.radius || part.isVertical || part.id === 'loop');

const countLabel = (count, partId) => `${count} × ${PART_BY_ID[partId].name}`;

/** Lesbarer Name eines verbauten Teils, z. B. „Kurve 90° rechts, 3 cm hoch“. */
function pieceName(piece) {
  const part = PART_BY_ID[piece.type];
  const isPositive = piece.side > 0;
  let name = part.name;
  if (part.isVertical) name += isPositive ? ' nach oben (2 Stück)' : ' nach unten (2 Stück)';
  else if (hasTwoDirections(part)) name += isPositive ? ' rechts' : ' links';
  if (piece.lift) {
    const centimetres = Math.abs(piece.lift / 10).toLocaleString('de-DE');
    name += `, ${centimetres} cm ${piece.lift > 0 ? 'hoch' : 'runter'}`;
  }
  return name;
}

/** Was man beim allerersten Besuch sieht. */
function createSampleState() {
  return {
    stock: {
      c90: 6, c45: 4, s342: 4, s114: 4, start: 1, count: 1, v90: 8, b45: 0, k2: 0,
      jump: 0, cross: 0, swap: 0, narrow: 0, s171: 0, s100: 0, own: 0,
    },
    measures: { start: 114, count: 114, jump: 456, swap: 342, narrow: 342, own: 342, v90: 171, loop: 114 },
    /** Platz in cm als [Länge, Breite]. Leerer Text heißt: unbegrenzt. */
    room: ['', ''],
    /** true, solange der Bestand noch das Beispiel ist */
    isSample: true,
    /** Wird beim ersten Zeichnen passend zur Strecke gesetzt, siehe camera.js */
    camera: null,
    track: [
      makePiece('start'), makePiece('s342'),
      makePiece('v90'), makePiece('c90'), makePiece('c90'), makePiece('v90'),
      makePiece('count'), makePiece('s342'),
      makePiece('c90'), makePiece('c90'),
    ],
  };
}
