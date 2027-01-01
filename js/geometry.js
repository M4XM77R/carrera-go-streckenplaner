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
/**
 * So stark dürfen flache Schienen zur Rampe gebogen werden, von bequem bis Notlösung.
 * maxSlope ist die Steigung (0.12 = 12 %), minRadius der Biegeradius in mm. Der enthält das Spiel der
 * Stecker: Bei 2000 mm wölbt sich eine lange Gerade etwa 7 mm. Geschätzt, Herstellerwerte gibt es nicht.
 */
const RAMP_STYLES = [
  { maxSlope: 0.12, minRadius: 2000 },
  { maxSlope: 0.2, minRadius: 1000 },
  { maxSlope: 0.3, minRadius: 350 },
  { maxSlope: 0.45, minRadius: 120 },
];
const GENTLE_RAMPS = RAMP_STYLES.slice(0, 2);
/** Kurven sind schmal und steif, sie machen nur diesen Anteil der Steigung mit. */
const CURVE_FLEXIBILITY = 0.7;
/** Höher hebt der Planer von selbst nichts an, in mm */
const MAX_BRIDGE_HEIGHT = 1000;
/** Ab hier warnt der Planer, dass ein Teil zu stark gebogen ist. */
const OVERBENT = { slope: 0.25, radius: 500 };
/** Tiefer als das gilt als „im Teppich“. Ein wenig Rechenungenauigkeit ist erlaubt. */
const FLOOR_LIMIT = -6;

const partLength = (partId) => state.measures[partId] ?? PART_BY_ID[partId].length;

const rightOf = (pose) => crossProduct(pose.up, pose.forward);

/** Punkt seitlich der Fahrbahnmitte, auf Wunsch über der Fahrbahn. */
const pointBeside = (pose, sideways, height = 0) =>
  addScaled(addScaled(pose.position, rightOf(pose), sideways), pose.up, height);

/**
 * Höhe über dem Anfang des Teils. startSlope und endSlope (Steigung an den Stößen) ergänzt addBridges,
 * damit Rampen ohne Knick ins nächste Teil laufen. Ohne sie beginnt und endet das Teil waagerecht.
 */
function climbWithin(piece, progress) {
  const { lift, startSlope = 0, endSlope = 0 } = piece;
  if (!lift && !startSlope && !endSlope) return 0;
  const t = progress;
  const fromSlopes = startSlope * (t - 2 * t ** 2 + t ** 3) + endSlope * (t ** 3 - t ** 2);
  return lift * smoothStep(t) + pieceLength(piece) * fromSlopes;
}

/** Steigung an einer Stelle des Teils, also die Ableitung von climbWithin nach der Länge */
function slopeWithin(piece, progress) {
  const { lift, startSlope = 0, endSlope = 0 } = piece;
  const t = progress;
  const fromSlopes = startSlope * (1 - 4 * t + 3 * t ** 2) + endSlope * (3 * t ** 2 - 2 * t);
  return (lift * 6 * t * (1 - t)) / pieceLength(piece) + fromSlopes;
}

/** Ist das Teil steiler oder enger gebogen, als Plastik mitmacht? */
function isOverbent(piece) {
  const { lift, startSlope = 0, endSlope = 0 } = piece;
  const length = pieceLength(piece);
  // Am stärksten ist die Krümmung immer an einem der beiden Enden.
  const startBend = (6 * lift) / length - 4 * startSlope - 2 * endSlope;
  const endBend = (-6 * lift) / length + 2 * startSlope + 4 * endSlope;
  const bend = Math.max(Math.abs(startBend), Math.abs(endBend)) / length;
  const slope = Math.max(...[0, 0.5, 1].map((progress) => Math.abs(slopeWithin(piece, progress))));
  return slope > OVERBENT.slope || bend > 1 / OVERBENT.radius;
}

/**
 * Form einer Rampe: Höhe und Gefälle im Abstand distance von einer Brücke mit der Höhe peak.
 * Erst nach unten gewölbt, dann gerade, dann wieder in die Waagerechte.
 */
function rampAt(distance, peak, { maxSlope, minRadius }) {
  if (distance <= 0) return { height: peak, slope: 0 };
  const steepest = Math.min(maxSlope, Math.sqrt(peak / minRadius)); // niedrige Rampen werden nie so steil
  const bendLength = steepest * minRadius;
  const rampLength = peak / steepest + bendLength;
  if (distance >= rampLength) return { height: 0, slope: 0 };
  if (distance < bendLength)
    return { height: peak - distance ** 2 / (2 * minRadius), slope: distance / minRadius };
  const left = rampLength - distance;
  if (left < bendLength) return { height: left ** 2 / (2 * minRadius), slope: left / minRadius };
  return { height: peak - (bendLength * steepest) / 2 - (distance - bendLength) * steepest, slope: steepest };
}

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

  const climb = climbWithin(piece, progress);
  if (climb) position = [position[0], position[1], position[2] + climb];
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

/** Wann wurde das Teil gebaut? Größer = später. Was noch keine Nummer hat, ist ganz neu. */
const buildOrder = (piece) => piece.order ?? Infinity;

/**
 * Automatische Brücken: Wo sich die Strecke kreuzt, geht die neuere Fahrbahn über die ältere.
 * Was schon lag, bleibt liegen. Sind beide gleich alt, gewinnt die niedrigere Brücke.
 * Davor und dahinter entstehen Rampen, so sanft, wie der Platz es erlaubt.
 * Die gebaute Strecke (state.track) bleibt unverändert, zurück kommt eine Fassung mit allen Höhen. Mit onlyGentle bleiben Notlösungen mit zu steilen
 * Rampen außen vor, das geht schneller.
 */
function addBridges(track, onlyGentle = false) {
  const rawPoses = trackPoses(track);
  const rawPoints = samplePoints(track, rawPoses);
  const isClosed = isClosedTrack(rawPoses);
  const count = track.length;

  // Wie gut macht jedes Teil eine Rampe mit? Loopings, Wandteile und Schanzen gar nicht.
  const flexibility = track.map((piece, i) => {
    if (!rawPoses[i].isFlat || isLoopPiece(piece) || piece.type === 'jump') return 0;
    return isCurve(piece) ? CURVE_FLEXIBILITY : 1;
  });
  /** Je Stoß der Weg vom Start, steife Teile zählen kürzer */
  const rampDistances = [0];
  track.forEach((piece, i) => rampDistances.push(rampDistances[i] + pieceLength(piece) * flexibility[i]));
  const lapDistance = rampDistances[count];

  /**
   * Berechnet einen Wert je Stoß aus den Teilen davor und danach. Ist die Strecke geschlossen, treffen
   * sich am Start letztes und erstes Teil. An einem offenen Ende zählt das eine Teil doppelt.
   */
  const acrossJoints = (combine) =>
    rampDistances.map((_, joint) => {
      if (!count) return 0;
      const before = joint > 0 ? joint - 1 : isClosed ? count - 1 : 0;
      const after = joint < count ? joint : isClosed ? 0 : count - 1;
      return combine(before, after);
    });
  // Neben einem steifen Teil muss die Rampe waagerecht ankommen.
  const jointFlexibility = acrossJoints((before, after) =>
    flexibility[before] && flexibility[after] ? (flexibility[before] + flexibility[after]) / 2 : 0,
  );
  // Von Hand eingestellte Höhen: Geht es über mehrere Teile bergauf, läuft die Steigung durch.
  const manualSlopes = acrossJoints((before, after) => {
    if (before === after || !flexibility[before] || !flexibility[after]) return 0;
    const first = track[before].lift / pieceLength(track[before]);
    const second = track[after].lift / pieceLength(track[after]);
    return first * second > 0 ? (2 * first * second) / (first + second) : 0;
  });

  /** Baut die Strecke mit den gewünschten Anhebungen [{ pieceIndex, height, style }] samt Rampen. */
  const buildWith = (raises) => {
    const heights = Array(count + 1).fill(0);
    const slopes = Array(count + 1).fill(0);
    for (const { pieceIndex, height, style } of raises) {
      const raiseStart = rampDistances[pieceIndex];
      const raiseEnd = rampDistances[pieceIndex + 1];
      for (let joint = 0; joint <= count; joint++) {
        // Auf einer geschlossenen Strecke darf die Rampe über den Start hinweg laufen.
        const at = rampDistances[joint];
        let uphill = joint <= pieceIndex ? raiseStart - at : Infinity;
        let downhill = joint > pieceIndex ? at - raiseEnd : Infinity;
        if (isClosed && joint <= pieceIndex) downhill = at + lapDistance - raiseEnd;
        if (isClosed && joint > pieceIndex) uphill = raiseStart + lapDistance - at;
        const ramp = rampAt(Math.min(uphill, downhill), height, style);
        if (ramp.height <= heights[joint]) continue;
        heights[joint] = ramp.height;
        slopes[joint] = (uphill < downhill ? 1 : -1) * ramp.slope * jointFlexibility[joint];
      }
    }

    // Schwebt am Ende die ganze Strecke, kommt sie wieder auf den Boden. Die Abstände bleiben gleich.
    const sunkBy = startRaises.length ? 0 : Math.min(...heights);
    heights.forEach((height, joint) => (heights[joint] = height - sunkBy));

    const raisedTrack = track.map((piece, i) => {
      const lift = piece.lift + heights[i + 1] - heights[i];
      return {
        ...piece,
        lift: Math.abs(lift) > 0.01 ? lift : 0,
        startSlope: manualSlopes[i] + slopes[i],
        endSlope: manualSlopes[i + 1] + slopes[i + 1],
      };
    });
    const poses = trackPoses(raisedTrack, heights[0]);
    const points = samplePoints(raisedTrack, poses);
    return {
      track: raisedTrack,
      heights,
      sunkBy,
      poses,
      points,
      raises,
      conflicts: findConflicts(raisedTrack, points, isClosed),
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
    .map(([pieceIndex, z]) => ({ pieceIndex, height: -z, style: RAMP_STYLES[0] }));

  const heightsNear = (points, pieceIndex, [x, y]) =>
    points
      .filter((p) => p.pieceIndex === pieceIndex && Math.hypot(p.position[0] - x, p.position[1] - y) < 150)
      .map((p) => p.position[2]);

  const stages = [...new Set(track.map(buildOrder))].sort((a, b) => a - b);
  const stageOf = ({ pieceIndexes }) => Math.max(...pieceIndexes.map((i) => buildOrder(track[i])));

  /**
   * Spielt den Bau nach: erst die ältesten Teile, dann die nächsten. So stehen alte Brücken schon fest,
   * wenn neuere Teile dazukommen.
   */
  const planBridges = (allowedStyles) => {
    let current = buildWith(startRaises);
    let unsolvable = 0;
    for (const stage of stages) {
      const heightsBefore = current.heights;
      // Engstellen, an denen nur bis hierher gebaute Teile beteiligt sind, die neuesten zuerst
      const conflictsIn = ({ conflicts }) =>
        conflicts.filter((conflict) => stageOf(conflict) <= stage).sort((a, b) => stageOf(b) - stageOf(a));
      // Niedrige, kurze und sanfte Brücken bevorzugen
      const costOf = ({ heights, raises }) => {
        const built = heights.filter((_, i) => i === 0 || buildOrder(track[i - 1]) <= stage);
        const averageHeight = built.reduce((sum, height) => sum + height, 0) / built.length;
        const steepness = raises.reduce((sum, { style }) => sum + RAMP_STYLES.indexOf(style), 0);
        // Ältere Teile sollen möglichst bleiben, wo sie vor diesem Schritt waren.
        const shifted = heights.reduce((sum, height, i) => {
          const isOlder = i > 0 && buildOrder(track[i - 1]) < stage;
          return isOlder ? sum + Math.abs(height - heightsBefore[i]) : sum;
        }, 0);
        return Math.max(...built) * 3 + averageHeight + steepness * 400 + shifted;
    };

      // Schritt für Schritt die Anhebung wählen, die am meisten Engstellen löst.
      let best = current;
      for (let attempt = 0; attempt < 24 && conflictsIn(current).length > unsolvable; attempt++) {
        let next = null;
        for (const { position, pieceIndexes } of conflictsIn(current).slice(0, 4)) {
          /** Hebt ein Teil über das andere und merkt sich den besten Versuch. true, wenn es etwas bringt. */
          const tryRaising = (upper, lower, style) => {
            const upperHeights = heightsNear(rawPoints, upper, position);
            if (!upperHeights.length) return false;
            const lowerHeight = Math.max(0, ...heightsNear(current.points, lower, position));
            const height = current.sunkBy + lowerHeight + BRIDGE_CLEARANCE - Math.min(...upperHeights);
            const candidate = buildWith([...current.raises, { pieceIndex: upper, height, style }]);
            const conflictsSaved = next && conflictsIn(next).length - conflictsIn(candidate).length;
            if (!next || conflictsSaved > 0 || (conflictsSaved === 0 && costOf(candidate) < costOf(next))) {
              next = candidate;
            }
            return conflictsIn(candidate).length < conflictsIn(current).length;
          };

          const [older, newer] = [...pieceIndexes].sort(
            (a, b) => buildOrder(track[a]) - buildOrder(track[b]),
          );
          const isSameAge = buildOrder(track[older]) === buildOrder(track[newer]);
          // Erst sanfte Rampen, steilere nur bei Platznot
          let isSolved = false;
          for (const style of allowedStyles) {
            isSolved = tryRaising(newer, older, style);
            if (isSameAge) isSolved = tryRaising(older, newer, style) || isSolved;
            // Die nächste Stufe kann besser sein, wenn die sanfte Rampe viel Altes mit anheben würde.
            if (isSolved && (isSameAge || style !== allowedStyles[0])) break;
          }
          // Das ältere Teil weicht nur, wenn es mit dem neueren nicht geht, etwa weil das ein Looping ist.
          if (!isSolved && !isSameAge) allowedStyles.some((style) => tryRaising(older, newer, style));
        }
        if (!next || Math.max(...next.heights) > MAX_BRIDGE_HEIGHT) break; // höher wäre keine Brücke mehr, sondern ein Aussichtsturm
        current = next;
        if (conflictsIn(current).length < conflictsIn(best).length) best = current;
      }
      current = best;
      unsolvable = conflictsIn(current).length;
    }
    return current;
  };

  // Lange, sanfte Rampen können sich gegenseitig im Weg sein. Dann zählt: lieber steil als gar nicht.
  let current = planBridges(GENTLE_RAMPS);
  if (!onlyGentle) {
    for (const emergencyStyles of [RAMP_STYLES, RAMP_STYLES.slice(-1)]) {
      if (!current.conflicts.length) break;
      const plan = planBridges(emergencyStyles);
      if (plan.conflicts.length < current.conflicts.length) current = plan;
    }
  }

  const overbentPieces = current.track.flatMap((piece, i) =>
    flexibility[i] && isOverbent(piece) ? [i] : [],
  );
  return { ...current, isClosed, rawPoses, overbentPieces };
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

  const slope = slopeWithin(piece, progress);
  if (slope && pose.up[2] > 0.999) {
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
