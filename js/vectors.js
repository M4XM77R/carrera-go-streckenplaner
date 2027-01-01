/*
 * Kleine Rechenhelfer: Vektoren, Winkel, Begrenzen.
 *
 * Punkte und Richtungen sind Arrays [x, y, z] in Millimetern.
 * x und y liegen auf dem Boden, z zeigt nach oben.
 */

const DEGREES = Math.PI / 180;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** Rest einer Division, der auch bei negativen Zahlen positiv bleibt. */
const modulo = (value, divisor) => ((value % divisor) + divisor) % divisor;

/** Weicher Übergang von 0 nach 1: startet und endet ohne Knick. */
const smoothStep = (t) => t * t * (3 - 2 * t);

/** a + b · factor */
const addScaled = (a, b, factor) => [
  a[0] + b[0] * factor,
  a[1] + b[1] * factor,
  a[2] + b[2] * factor,
];

const subtract = (a, b) => addScaled(a, b, -1);

/** a · weightA + b · weightB */
const blend = (a, weightA, b, weightB) => [
  a[0] * weightA + b[0] * weightB,
  a[1] * weightA + b[1] * weightB,
  a[2] * weightA + b[2] * weightB,
];

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const crossProduct = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

const negate = (a) => a.map((value) => -value);

/** Vektor auf Länge 1 bringen. Der Nullvektor bleibt, wie er ist. */
const normalize = (a) => {
  const length = Math.hypot(...a) || 1;
  return a.map((value) => value / length);
};

/** Punkt in der Bodenebene um den Ursprung drehen. */
function rotateOnFloor(x, y, degrees) {
  const cos = Math.cos(degrees * DEGREES);
  const sin = Math.sin(degrees * DEGREES);
  return [x * cos - y * sin, x * sin + y * cos];
}

/** Kleinster und größter x- und y-Wert einer Punktliste. */
function floorBounds(points) {
  const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const [x, y] of points) {
    bounds.minX = Math.min(bounds.minX, x);
    bounds.maxX = Math.max(bounds.maxX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxY = Math.max(bounds.maxY, y);
  }
  return bounds;
}

const randomIndex = (count) => Math.floor(Math.random() * count);

/** Zahl in deutscher Schreibweise mit fester Zahl an Nachkommastellen. */
const formatNumber = (value, decimals) =>
  value.toLocaleString('de-DE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
