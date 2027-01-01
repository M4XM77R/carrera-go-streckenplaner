/*
 * Geometrie der Strecke.
 *
 * Eine Lage (Pose) beschreibt, wo und wie die Strecke an einer Stelle liegt:
 *   position  Punkt auf der Fahrbahnmitte
 *   forward   Fahrtrichtung
 *   up        Flächennormale, zeigt von der Fahrbahn weg
 * Weil „up“ frei drehbar ist, darf jedes Teil auch an der Wand oder über Kopf weitergehen.
 */

/** Schienenbreite. Alle Maße in mm. */
const TRACK_WIDTH = 114;
const HALF_TRACK_WIDTH = TRACK_WIDTH / 2;
/** Abstand einer Fahrspur von der Mitte */
const LANE_OFFSET = 28.5;
/** So viel Spiel haben die Stecker: Bis zu diesem Spalt gilt die Strecke als geschlossen. */
const CLOSING_TOLERANCE = 12;
/** Höhenunterschied von Schiene zu Schiene an einer Brücke */
const BRIDGE_CLEARANCE = 80;
/** Tiefer als das gilt als „im Teppich“. Ein wenig Rechenungenauigkeit ist erlaubt. */
const FLOOR_LIMIT = -6;

const partLength = (partId) => state.measures[partId] ?? PART_BY_ID[partId].length;

const rightOf = (pose) => crossProduct(pose.up, pose.forward);

/** Punkt seitlich der Fahrbahnmitte, auf Wunsch über der Fahrbahn. */
const pointBeside = (pose, sideways, height = 0) =>
  addScaled(addScaled(pose.position, rightOf(pose), sideways), pose.up, height);

/** Lage innerhalb eines Teils. progress läuft von 0 (Anfang) bis 1 (Ende). */
function poseWithin(start, piece, progress = 1) {
  const part = PART_BY_ID[piece.type];
  let { position, forward, up } = start;

  if (part.radius) {
    const angle = part.angle * progress * DEGREES;
    const right = rightOf(start);
    position = addScaled(position, start.forward, part.radius * Math.sin(angle));
    position = addScaled(position, right, piece.side * part.radius * (1 - Math.cos(angle)));
    forward = blend(start.forward, Math.cos(angle), right, piece.side * Math.sin(angle));
  } else if (isLoopPiece(piece)) {
    const radius = state.measures.v90;
    const angle = (part.isVertical ? 90 : 360) * progress * DEGREES;
    const direction = part.isVertical ? piece.side : 1;
    position = addScaled(position, start.forward, radius * Math.sin(angle));
    position = addScaled(position, start.up, direction * radius * (1 - Math.cos(angle)));
    // Ein voller Looping muss zur Seite ausweichen, sonst träfe er auf seinen eigenen Anfang.
    if (isFullLoop(piece)) {
      position = addScaled(position, rightOf(start), piece.side * state.measures.loop * smoothStep(progress));
    }
    forward = blend(start.forward, Math.cos(angle), start.up, direction * Math.sin(angle));
    up = blend(start.up, Math.cos(angle), start.forward, -direction * Math.sin(angle));
  } else {
    position = addScaled(position, forward, partLength(piece.type) * progress);
  }

  if (piece.lift) {
    position = [position[0], position[1], position[2] + piece.lift * smoothStep(progress)];
  }
  return { position, forward, up };
}

/** Ergänzt eine Lage um das, was Löser und Oberfläche ständig brauchen. */
function describePose(pose) {
  const [x, y, z] = pose.position;
  const isFlat = pose.up[2] > 0.999;
  // Himmelsrichtung in Schritten von 45°, -1 an der Wand oder über Kopf
  const heading = isFlat
    ? modulo(Math.round(Math.atan2(pose.forward[1], pose.forward[0]) / DEGREES / 45) * 45, 360)
    : -1;
  return { ...pose, x, y, z, isFlat, heading };
}

/** Lagen an allen Schienenstößen, also ein Eintrag mehr als Teile. */
function trackPoses(track, startHeight = 0) {
  const poses = [describePose({ position: [0, 0, startHeight], forward: [1, 0, 0], up: [0, 0, 1] })];
  for (const piece of track) poses.push(describePose(poseWithin(poses.at(-1), piece)));
  return poses;
}

/** Trifft das Ende der Strecke wieder passend auf den Anfang? */
function isClosedTrack(poses) {
  const end = poses.at(-1);
  return (
    poses.length > 3 &&
    end.heading === 0 &&
    Math.hypot(end.x, end.y) <= CLOSING_TOLERANCE &&
    Math.abs(end.z) <= CLOSING_TOLERANCE
  );
}

/** Länge der Fahrbahnmitte eines Teils */
function pieceLength(piece) {
  const part = PART_BY_ID[piece.type];
  if (part.radius) return part.radius * part.angle * DEGREES;
  if (isQuarterLoop(piece)) return (state.measures.v90 * Math.PI) / 2;
  if (isFullLoop(piece)) return Math.hypot(state.measures.v90 * Math.PI * 2, state.measures.loop);
  return partLength(piece.type);
}

const totalLength = (track) => track.reduce((sum, piece) => sum + pieceLength(piece), 0);

/** Messpunkte entlang der Mitte, etwa alle 38 mm. Grundlage für Platzbedarf und Kollisionen. */
function samplePoints(track, poses) {
  const spacing = 38;
  const points = [];
  let distance = 0;
  track.forEach((piece, pieceIndex) => {
    const length = pieceLength(piece);
    const count = Math.ceil(length / spacing);
    for (let i = 0; i < count; i++) {
      const progress = (i + 0.5) / count;
      const { position, up } = poseWithin(poses[pieceIndex], piece, progress);
      points.push({ position, up, distance: distance + length * progress, pieceIndex });
    }
    distance += length;
  });
  return points;
}

/**
 * Stellen, an denen sich zwei Streckenteile zu nahe kommen.
 * Ein Raster mit groben Zellen erspart den Vergleich jedes Punkts mit jedem anderen.
 */
function findConflicts(track, points, isClosed) {
  const cellSize = 128;
  const minHeightGap = 68;
  const minSideGap = 106;
  const conflictSpacing = 230; // nähere Treffer gehören zur selben Engstelle
  const cellKey = (column, row) => column * 9973 + row;

  const total = totalLength(track);
  const cells = new Map();
  const conflicts = [];

  points.forEach((point) => {
    const [x, y] = point.position;
    const column = Math.floor(x / cellSize);
    const row = Math.floor(y / cellSize);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const other of cells.get(cellKey(column + dx, row + dy)) || []) {
          if (other.pieceIndex === point.pieceIndex) continue;

          // Direkte Nachbarn entlang der Strecke dürfen sich nahe sein, auch über Start und Ende hinweg.
          const along = Math.abs(point.distance - other.distance);
          if (along < 180 || total - along < (isClosed ? 180 : 330)) continue;

          const offset = subtract(point.position, other.position);
          const distanceSquared = dot(offset, offset);
          if (distanceSquared > 16000) continue;

          // Abstand aus Sicht beider Fahrbahnen in „darüber“ und „daneben“ zerlegen.
          const isTooClose = [point, other].every(({ up }) => {
            const height = dot(offset, up);
            return Math.abs(height) < minHeightGap && distanceSquared - height * height < minSideGap ** 2;
          });
          if (!isTooClose) continue;

          // Das Kreuzungsteil ist genau dafür gebaut.
          const isCrossing = [point, other].every(({ pieceIndex }) => track[pieceIndex].type === 'cross');
          if (isCrossing) continue;

          const position = blend(point.position, 0.5, other.position, 0.5);
          const isKnown = conflicts.some(
            (conflict) => Math.hypot(...subtract(conflict.position, position)) < conflictSpacing,
          );
          if (!isKnown) conflicts.push({ position, pieceIndexes: [point.pieceIndex, other.pieceIndex] });
        }
      }
    }

    const key = cellKey(column, row);
    if (cells.has(key)) cells.get(key).push(point);
    else cells.set(key, [point]);
  });
  return conflicts;
}

/** Grundfläche [Länge, Breite] samt Schienenbreite, auf Wunsch gedreht gemessen. */
function footprint(points, degrees = 0) {
  if (!points.length) return [0, 0];
  const bounds = floorBounds(points.map(({ position }) => rotateOnFloor(position[0], position[1], degrees)));
  return [bounds.maxX - bounds.minX + TRACK_WIDTH, bounds.maxY - bounds.minY + TRACK_WIDTH];
}

/** Verfügbarer Platz in mm. 0 steht für „nicht angegeben“. */
const roomInMillimetres = () => state.room.map((centimetres) => Math.max(0, Number(centimetres) || 0) * 10);

/** Passt die Strecke gerade oder diagonal in den angegebenen Platz? */
function fitsRoom(points) {
  const [roomLength, roomWidth] = roomInMillimetres().map((size) => size || Infinity);
  return [0, 45].some((degrees) => {
    const [length, width] = footprint(points, degrees);
    return (length <= roomLength && width <= roomWidth) || (width <= roomLength && length <= roomWidth);
  });
}

const isBelowFloor = (points) => points.some(({ position }) => position[2] < FLOOR_LIMIT);

/**
 * Automatische Brücken: Wo sich die Strecke kreuzt, wird eine der beiden Fahrbahnen angehoben.
 * Davor und dahinter entstehen flache Rampen. Die gebaute Strecke (state.track) bleibt unverändert,
 * zurück kommt eine Fassung mit allen Höhen.
 */
function addBridges(track) {
  const rawPoses = trackPoses(track);
  const rawPoints = samplePoints(track, rawPoses);
  const isClosed = isClosedTrack(rawPoses);
  const count = track.length;

  // So viel Höhe darf jedes Teil überwinden, ohne zu steil zu werden.
  const maxClimb = track.map((piece, i) => {
    const canClimb = rawPoses[i].isFlat && !isLoopPiece(piece) && piece.type !== 'jump';
    return canClimb ? Math.min(MAX_LIFT, pieceLength(piece) * 0.3) : 0;
  });

  /** Baut die Strecke mit den gewünschten Anhebungen [{ pieceIndex, height }] samt Rampen. */
  const buildWith = (raises) => {
    const heights = Array(count + 1).fill(0);
    for (const { pieceIndex, height } of raises) {
      heights[pieceIndex] = Math.max(heights[pieceIndex], height);
      heights[pieceIndex + 1] = Math.max(heights[pieceIndex + 1], height);
    }
    const joinEnds = () => {
      if (isClosed) heights[0] = heights[count] = Math.max(heights[0], heights[count]);
    };
    // Höhen vorwärts und rückwärts auslaufen lassen. Mehrere Runden, weil Rampen über den Start reichen können.
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < count; i++) heights[i + 1] = Math.max(heights[i + 1], heights[i] - maxClimb[i]);
      joinEnds();
      for (let i = count - 1; i >= 0; i--) heights[i] = Math.max(heights[i], heights[i + 1] - maxClimb[i]);
      joinEnds();
    }

    const raisedTrack = track.map((piece, i) => {
      const lift = piece.lift + heights[i + 1] - heights[i];
      return { ...piece, lift: Math.abs(lift) > 0.01 ? lift : 0 };
    });
    const poses = trackPoses(raisedTrack, heights[0]);
    const points = samplePoints(raisedTrack, poses);
    const averageHeight = heights.reduce((sum, height) => sum + height, 0) / (count + 1);
    return {
      track: raisedTrack,
      poses,
      points,
      raises,
      conflicts: findConflicts(raisedTrack, points, isClosed),
      cost: Math.max(...heights) * 3 + averageHeight, // niedrige, kurze Brücken bevorzugen
    };
  };

  // Was unter dem Teppich läge, zuerst auf Bodenhöhe heben.
  const deepest = new Map();
  const noteDepth = (pieceIndex, z) => {
    if (z < FLOOR_LIMIT) deepest.set(pieceIndex, Math.min(deepest.get(pieceIndex) ?? 0, z));
  };
  rawPoints.forEach((point) => noteDepth(point.pieceIndex, point.position[2]));
  rawPoses.forEach((pose, i) => i && noteDepth(i - 1, pose.z));

  const startRaises = [...deepest]
    .sort(([a], [b]) => a - b)
    .map(([pieceIndex, z]) => ({ pieceIndex, height: -z }));
  let current = buildWith(startRaises);
  let best = current;

  const heightsNear = (points, pieceIndex, [x, y]) =>
    points
      .filter((p) => p.pieceIndex === pieceIndex && Math.hypot(p.position[0] - x, p.position[1] - y) < 150)
      .map((p) => p.position[2]);

  // Schritt für Schritt die Anhebung wählen, die am meisten Engstellen löst.
  for (let attempt = 0; attempt < 24 && current.conflicts.length; attempt++) {
    let next = null;
    for (const { position, pieceIndexes } of current.conflicts.slice(0, 4)) {
      const [first, second] = pieceIndexes;
      for (const [upper, lower] of [[first, second], [second, first]]) {
        const upperHeights = heightsNear(rawPoints, upper, position);
        if (!upperHeights.length) continue;
        const lowerHeight = Math.max(0, ...heightsNear(current.points, lower, position));
        const height = lowerHeight + BRIDGE_CLEARANCE - Math.min(...upperHeights);
        const candidate = buildWith([...current.raises, { pieceIndex: upper, height }]);
        const isBetter =
          !next ||
          candidate.conflicts.length < next.conflicts.length ||
          (candidate.conflicts.length === next.conflicts.length && candidate.cost < next.cost);
        if (isBetter) next = candidate;
      }
    }
    if (!next || next.cost > 6000) break; // höher wäre keine Brücke mehr, sondern ein Aussichtsturm
    current = next;
    if (current.conflicts.length < best.conflicts.length) best = current;
  }
  return { ...best, isClosed, rawPoses };
}

/**
 * Abstand der rechten Spur von der Mitte. Die linke Spur liegt spiegelbildlich.
 * Im Spurwechsel wird der Wert negativ, in der Engstelle kleiner.
 */
function laneOffset(piece, progress) {
  if (piece.type === 'swap') return LANE_OFFSET * Math.cos(Math.PI * smoothStep(progress));
  if (piece.type === 'narrow') return LANE_OFFSET - 15 * Math.min(1, 3 * Math.sin(Math.PI * progress) ** 2);
  return LANE_OFFSET;
}

/**
 * Lage der echten Oberfläche: wie poseWithin, zusätzlich mit Steigung, Querneigung und Schanzenform.
 * Für den Streckenverlauf zählen diese Feinheiten nicht, für Bild, Stützen und Fahrt schon.
 */
function surfacePose(start, piece, progress, previousPiece, nextPiece) {
  const pose = poseWithin(start, piece, progress);

  if (piece.lift && pose.up[2] > 0.999) {
    const slope = (piece.lift * 6 * progress * (1 - progress)) / pieceLength(piece); // Ableitung von smoothStep
    const length = Math.hypot(1, slope);
    const [forwardX, forwardY] = pose.forward;
    pose.forward = [forwardX / length, forwardY / length, slope / length];
    pose.up = [(-forwardX * slope) / length, (-forwardY * slope) / length, 1 / length];
  }

  if (isBanked(piece)) {
    // Zwischen zwei gleichen Steilkurven bleibt die Neigung stehen, sonst läuft sie weich ein und aus.
    const continues = (neighbour) => neighbour && isBanked(neighbour) && neighbour.side === piece.side;
    const fadeIn = continues(previousPiece) ? 1 : progress * 3;
    const fadeOut = continues(nextPiece) ? 1 : (1 - progress) * 3;
    const bankAngle = 0.42 * smoothStep(Math.min(1, fadeIn, fadeOut)); // etwa 24°, geschätzt
    const right = rightOf(pose);
    pose.position = addScaled(pose.position, pose.up, HALF_TRACK_WIDTH * Math.sin(bankAngle));
    pose.up = blend(pose.up, Math.cos(bankAngle), right, piece.side * Math.sin(bankAngle));
  }

  if (piece.type === 'jump') {
    const rampHeight = 46;
    let height = rampHeight;
    if (progress < 0.3) height = rampHeight * (progress / 0.3) ** 2;
    else if (progress > 0.6) height = rampHeight * ((1 - progress) / 0.4) ** 2;
    pose.position = addScaled(pose.position, pose.up, height);
  }
  return pose;
}
