/*
 * Stützen: Wo hängt die Strecke in der Luft, und was hält sie dort?
 */
const SUPPORT_NAMES = {
  pillar: 'Pfeiler',
  portal: 'Portal über Fahrbahn',
  wall: 'Wandhalter',
  loop: 'Looping-Halter',
  ceiling: 'Überkopf-Halter',
  wedge: 'Steilkurven-Keil',
};
/** Bis zu dieser Höhe liegt eine Schiene praktisch auf. */
const MIN_SUPPORT_HEIGHT = 8;

/**
 * Liefert alle Stützstellen: { label, kind, pieceIndex, pose, feet, piecesBelow, clearance }.
 * feet, piecesBelow und clearance gibt es nur bei Pfeiler und Portal.
 */
function findSupports({ track, poses, points, isClosed }) {
  const supports = [];

  const poseAt = (pieceIndex, progress) =>
    surfacePose(poses[pieceIndex], track[pieceIndex], progress, track[pieceIndex - 1], track[pieceIndex + 1]);

  const place = (pieceIndex, progress, kind, details = {}) =>
    supports.push({
      label: `S${supports.length + 1}`,
      kind,
      pieceIndex,
      pose: poseAt(pieceIndex, progress),
      ...details,
    });

  const pointsBelow = (x, y, height, radius) =>
    points.filter(
      ({ position }) => position[2] < height - 30 && Math.hypot(position[0] - x, position[1] - y) < radius,
    );
  const isFloorFree = ([x, y], height) => !pointsBelow(x, y, height, 74).length;

  /** Waagerecht quer zur Fahrtrichtung: Bodenpunkt neben der Schiene */
  const floorPointBeside = (pose, sideways) => {
    const [forwardX, forwardY] = pose.forward;
    const length = Math.hypot(forwardX, forwardY) || 1;
    return [
      pose.position[0] - (forwardY / length) * sideways,
      pose.position[1] + (forwardX / length) * sideways,
    ];
  };

  const placePillar = (pieceIndex, progress) => {
    const length = pieceLength(track[pieceIndex]);

    // Ist der Boden darunter frei? Sonst bis zu 10 cm vor oder zurück rücken.
    for (let step = 0; step <= 5; step++) {
      for (const direction of step ? [-1, 1] : [1]) {
        const shifted = progress + (direction * step * 20) / length;
        if (shifted < 0 || shifted > 1) continue;
        const pose = poseAt(pieceIndex, shifted);
        if ([-42, 0, 42].every((offset) => isFloorFree(floorPointBeside(pose, offset), pose.position[2]))) {
          place(pieceIndex, shifted, 'pillar', {
            feet: [-40, 40].map((offset) => floorPointBeside(pose, offset)),
          });
          return;
        }
      }
    }

    // Darunter verläuft eine Fahrbahn: ein Portal mit Füßen links und rechts davon.
    const pose = poseAt(pieceIndex, progress);
    const [x, y, height] = pose.position;
    const findFoot = (direction) => {
      for (let offset = 75; offset <= 330; offset += 15) {
        const foot = floorPointBeside(pose, direction * offset);
        if (isFloorFree(foot, Infinity)) return foot;
      }
      return null;
    };
    const below = pointsBelow(x, y, height, 130);
    place(pieceIndex, progress, 'portal', {
      feet: [findFoot(-1), findFoot(1)].filter(Boolean),
      piecesBelow: [...new Set(below.map((point) => point.pieceIndex))],
      clearance: height - Math.max(0, ...below.map(({ position }) => position[2])),
    });
  };

  const wallOrCeiling = (pose) => (Math.abs(pose.up[2]) < 0.5 ? 'wall' : 'ceiling');

  if (track.length && !isClosed && poses[0].z > MIN_SUPPORT_HEIGHT) placePillar(0, 0);

  track.forEach((piece, i) => {
    const start = poses[i];
    const end = poses[i + 1];
    const length = pieceLength(piece);

    if (isFullLoop(piece)) {
      for (const progress of [0.25, 0.5, 0.75]) place(i, progress, 'loop');
      if (start.isFlat && end.z > MIN_SUPPORT_HEIGHT) placePillar(i, 1);
      return;
    }
    if (isQuarterLoop(piece)) {
      place(i, 0.5, 'loop');
      if (!end.isFlat) place(i, 1, wallOrCeiling(end));
      else if (end.z > MIN_SUPPORT_HEIGHT) placePillar(i, 1);
      return;
    }
    if (!start.isFlat) {
      // Lange Teile an der Wand brauchen mehr als einen Halter.
      const spots = length > 300 ? [0.33, 0.67, 1] : length > 180 ? [0.5, 1] : [1];
      for (const progress of spots) place(i, progress, wallOrCeiling(poseWithin(start, piece, progress)));
      return;
    }

    if (isBanked(piece)) place(i, 0.5, 'wedge');
    const isRaised = (progress) => poseWithin(start, piece, progress).position[2] > MIN_SUPPORT_HEIGHT;
    if (length >= 250 && piece.type !== 'jump' && isRaised(0.5)) placePillar(i, 0.5);
    if (isRaised(1)) placePillar(i, 1);
  });
  return supports;
}

/** Anzahl je Stützenart, z. B. { pillar: 4, wall: 6 } */
function countSupportKinds(supports) {
  const counts = {};
  for (const { kind } of supports) counts[kind] = (counts[kind] || 0) + 1;
  return counts;
}
