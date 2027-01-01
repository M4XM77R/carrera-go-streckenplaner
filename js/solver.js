/*
 * Der Löser: schließt Strecken, baut Reste ein und denkt sich neue Layouts aus.
 *
 * Grundidee: Eine Tabelle enthält alle kurzen Zugfolgen (bis zu 5 Teile) und wohin sie führen.
 * Um eine Lücke zu schließen, werden zwei Folgen gesucht, die zusammen genau hineinpassen.
 * Das entspricht einer Suche über 10 Teile, ohne alle Kombinationen durchzugehen.
 *
 * Gerechnet wird mit „Klassen“ statt Teilen: Start-Ziel und kurze Gerade sind gleich lang und
 * damit austauschbar. Schlüssel: 's342' = Gerade mit 342 mm, 'c171_90' = Kurve mit Radius und Winkel.
 */

const classOf = (partId) => {
  const part = PART_BY_ID[partId];
  return part.radius ? `c${part.radius}_${part.angle}` : `s${partLength(partId)}`;
};

/** Diese Teile darf der Löser frei einsetzen. */
const SOLVER_PARTS = STOCK_PARTS.filter((part) => !part.isVertical && part.id !== 'cross');

/** Bei gleicher Form werden besondere Teile zuerst verbaut. */
const PREFERRED_ORDER = [
  ...new Set(['start', 'count', 'jump', 'swap', 'narrow', 'b45', 'own', ...SOLVER_PARTS.map((part) => part.id)]),
];
/** Standardteile, die man für einen Zukauf vorschlagen kann */
const PURCHASABLE = ['c90', 'c45', 's342', 's114', 'k2', 's171', 's100'];

/* ---------- Bestand ---------- */

/** Wie viele Teile aus der Kiste braucht diese Strecke? */
function usedParts(track) {
  const used = {};
  for (const { type } of track) used[type] = (used[type] || 0) + 1;
  const loopParts = (used.v90 || 0) * LOOP_PARTS_PER_QUARTER + (used.loop || 0) * LOOP_PARTS_PER_LOOP;
  if (loopParts) used.v90 = loopParts;
  delete used.loop;
  // Jede Kreuzung wird zweimal durchfahren, liegt aber nur einmal da.
  if (used.cross) used.cross = Math.ceil(used.cross / 2);
  return used;
}

/** Bestand minus verbaut. Negative Zahlen heißen: fehlt. */
function remainingParts(track, stock) {
  const used = usedParts(track);
  return Object.fromEntries(STOCK_PARTS.map(({ id }) => [id, (stock[id] || 0) - (used[id] || 0)]));
}

const hasMissingParts = (remaining) => Object.values(remaining).some((count) => count < 0);

/** Bestand nach Klassen zusammengefasst */
function stockByClass(stock) {
  const classes = {};
  for (const { id } of SOLVER_PARTS) {
    if (stock[id] > 0) classes[classOf(id)] = (classes[classOf(id)] || 0) + stock[id];
  }
  if (stock.v90 >= LOOP_PARTS_PER_LOOP) classes.loop = Math.floor(stock.v90 / LOOP_PARTS_PER_LOOP);
  return classes;
}

/** Wie stockByClass, aber mit je vier zugekauften Standardteilen */
function stockWithPurchases(stock) {
  const classes = stockByClass(stock);
  for (const id of ['c90', 'c45', 's342', 's114']) classes[classOf(id)] = (classes[classOf(id)] || 0) + 4;
  return classes;
}

/* ---------- Tabelle der Zugfolgen ---------- */

/** Ein Zug in der Ebene. location = { x, y, heading } */
function applyMove(location, move) {
  const cos = Math.cos(location.heading * DEGREES);
  const sin = Math.sin(location.heading * DEGREES);
  let ahead = move.length || 0;
  let sideways = move.sideShift || 0;
  let heading = location.heading;
  if (move.radius) {
    ahead = move.radius * Math.sin(move.angle * DEGREES);
    sideways = move.side * move.radius * (1 - Math.cos(move.angle * DEGREES));
    heading = modulo(heading + move.side * move.angle, 360);
  }
  return {
    x: location.x + ahead * cos - sideways * sin,
    y: location.y + ahead * sin + sideways * cos,
    heading,
  };
}

/** Alle Züge, die mit den vorhandenen Klassen möglich sind */
function movesFor(classes) {
  const moves = [];
  for (const classKey in classes) {
    if (classKey[0] === 's') {
      moves.push({ classKey, length: Number(classKey.slice(1)) });
      continue;
    }
    for (const side of [1, -1]) {
      if (classKey === 'loop') {
        moves.push({ classKey, side, sideShift: side * state.measures.loop });
      } else {
        const [radius, angle] = classKey.slice(1).split('_').map(Number);
        moves.push({ classKey, side, radius, angle });
      }
    }
  }
  return moves;
}

const toGrid = (millimetres) => Math.round(millimetres / CLOSING_TOLERANCE);
const gridKey = (heading, column, row) => ((heading / 45) * 4096 + column + 2048) * 4096 + row + 2048;

/** Alle kurzen Zugfolgen, nach Ziel auffindbar */
function buildMoveTable(classes) {
  const moves = movesFor(classes);
  const maxMoves = moves.length > 8 ? 4 : 5; // sonst wird die Tabelle zu groß
  const entries = [];
  const entriesByTarget = new Map();

  const extend = (end, sequence, counts) => {
    if (sequence.length) {
      const entry = { end, sequence, counts };
      const key = gridKey(end.heading, toGrid(end.x), toGrid(end.y));
      entries.push(entry);
      if (entriesByTarget.has(key)) entriesByTarget.get(key).push(entry);
      else entriesByTarget.set(key, [entry]);
    }
    if (sequence.length >= maxMoves) return;
    const last = sequence.at(-1);
    for (const move of moves) {
      const usedSoFar = counts[move.classKey] || 0;
      if (usedSoFar >= classes[move.classKey]) continue;
      // Geraden hintereinander nur von lang nach kurz, sonst gäbe es jede Folge mehrfach.
      if (last?.length && move.length > last.length) continue;
      extend(applyMove(end, move), [...sequence, move], { ...counts, [move.classKey]: usedSoFar + 1 });
    }
  };
  extend({ x: 0, y: 0, heading: 0 }, [], {});
  return { entries, entriesByTarget, sameHeading: entries.filter((entry) => !entry.end.heading) };
}

/** Zugfolgen, die vom Ursprung aus an diesem Ziel enden */
function lookUpMoves(table, x, y, heading) {
  const column = toGrid(x);
  const row = toGrid(y);
  const found = [];
  if (Math.abs(column) > 2000 || Math.abs(row) > 2000) return found; // außerhalb des Schlüsselbereichs
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (const entry of table.entriesByTarget.get(gridKey(heading, column + dx, row + dy)) || []) {
        if (Math.hypot(entry.end.x - x, entry.end.y - y) <= CLOSING_TOLERANCE) found.push(entry);
      }
    }
  }
  return found;
}

/**
 * Macht aus Zügen echte Teile und nimmt sie aus dem Bestand (stock wird verändert).
 * Reicht der Bestand nicht, kommt null zurück, außer Zukaufen ist erlaubt.
 */
function movesToPieces(moves, stock, allowPurchase) {
  const pieces = [];
  for (const { classKey, side } of moves) {
    if (classKey === 'loop') {
      if (stock.v90 < LOOP_PARTS_PER_LOOP && !allowPurchase) return null;
      stock.v90 -= LOOP_PARTS_PER_LOOP;
      pieces.push(makePiece('loop', side));
      continue;
    }
    let partId = PREFERRED_ORDER.find((id) => stock[id] > 0 && classOf(id) === classKey);
    if (!partId && allowPurchase) partId = PURCHASABLE.find((id) => classOf(id) === classKey);
    if (!partId) return null;
    stock[partId]--;
    pieces.push(makePiece(partId, side));
  }
  return pieces;
}

/* ---------- Bewertung ---------- */

/** Punktzahl einer geschlossenen Strecke, null wenn sie nicht baubar ist. Mehr ist besser. */
function rateTrack(track, allowedConflicts = 0) {
  const poses = trackPoses(track);
  if (!isClosedTrack(poses)) return null;
  const points = samplePoints(track, poses);
  if (!fitsRoom(points) || isBelowFloor(points)) return null;
  if (findConflicts(track, points, true).length > allowedConflicts) return null;
  const used = usedParts(track);
  return (
    track.length +
    (used.start ? 4 : 0) +
    (used.count ? 2 : 0) +
    (used.v90 || 0) * 1.2 +
    totalLength(track) / 3000
  );
}

/** Erfundene Strecken dürfen so viele Etagen hoch werden. Mit gedruckten Stützen ist das machbar. */
const MAX_LEVELS = 5;
const MAX_INVENTED_HEIGHT = MAX_LEVELS * BRIDGE_CLEARANCE; // mit etwas Luft für die Rampen
/** Mehr Kreuzungen machen die Suche nur langsam. */
const MAX_INVENTED_CROSSINGS = 24;
/** Abzug je Quadratmeter Tischfläche. Ein verbautes Teil bringt einen Punkt. */
const AREA_PENALTY = 4;

/** Kleinste Tischfläche in Quadratmetern, gerade oder schräg hingelegt */
function floorArea(track) {
  const points = samplePoints(track, trackPoses(track));
  const areas = [0, 45].map((degrees) => {
    const [length, width] = footprint(points, degrees);
    return length * width;
  });
  return Math.min(...areas) / 1e6;
}

/** Wie gut lassen sich die Kreuzungen ohne Notlösungen überbrücken? count 0 heißt: problemlos. */
function bridgeProblems(track) {
  const { conflicts, overbentPieces, heights } = addBridges(track, true);
  return {
    count: conflicts.length + overbentPieces.length,
    height: Math.max(...heights),
  };
}

const countConflicts = (track, isClosed) =>
  findConflicts(track, samplePoints(track, trackPoses(track)), isClosed).length;

/* ---------- Strecke schließen ---------- */

/** Kürzeste Teilefolge, die von der Wand oder Decke zurück auf den Boden führt. null = kein Weg. */
function findWayDown(track, allowPurchase) {
  const end = trackPoses(track).at(-1);
  if (end.isFlat) return [];
  const maxDepth = 5;
  const maxBranches = 20000;
  const stock = remainingParts(track, state.stock);
  const conflictsBefore = countConflicts(track, false);
  const options = [
    makePiece('c90', 1), makePiece('c90', -1), makePiece('c45', 1), makePiece('c45', -1),
    makePiece('s342'), makePiece('s114'), makePiece('v90', 1), makePiece('v90', -1),
  ];

  let branches = [{ pose: end, pieces: [] }];
  for (let depth = 1; depth <= maxDepth; depth++) {
    const nextBranches = [];
    for (const branch of branches) {
      for (const piece of options) {
        const pose = poseWithin(branch.pose, piece);
        const height = pose.position[2];
        if (height < FLOOR_LIMIT || height > 1500) continue;
        const pieces = [...branch.pieces, piece];
        if (!allowPurchase) {
          const used = usedParts(pieces);
          if (Object.keys(used).some((id) => used[id] > stock[id])) continue;
        }
        const hasLanded = pose.up[2] > 0.999 && height <= 90;
        if (!hasLanded) {
          if (depth < maxDepth) nextBranches.push({ pose, pieces });
          continue;
        }
        const fullTrack = [...track, ...pieces];
        const points = samplePoints(fullTrack, trackPoses(fullTrack));
        if (!isBelowFloor(points) && findConflicts(fullTrack, points, false).length <= conflictsBefore) {
          return pieces.map((found) => ({ ...found }));
        }
      }
    }
    branches = nextBranches.slice(0, maxBranches);
  }
  return null;
}

/** Varianten, die aktuelle Strecke zu schließen: [{ track, missing }], beste zuerst */
function findClosings(allowPurchase, extraConflicts = 0) {
  const wayDown = findWayDown(state.track, allowPurchase);
  if (!wayDown) return [];
  const track = [...state.track, ...wayDown];
  let closings = closeTrack(track, allowPurchase, extraConflicts);
  if (closings.length || extraConflicts) return closings;

  // Das Ende ist weit weg: erst wenden, mit langen Geraden zurückfahren, dann schließen.
  const end = trackPoses(track).at(-1);
  const straightsBack = Math.floor(Math.hypot(end.x, end.y) / 342);
  const stock = remainingParts(track, state.stock);
  if (straightsBack < 2) return closings;
  for (const fewer of [0, 1, 2]) {
    for (const side of [1, -1]) {
      const straights = Math.max(1, straightsBack - fewer);
      if (!allowPurchase && (stock.s342 < straights || stock.c90 < 2)) continue;
      const returnPath = [
        makePiece('c90', side),
        makePiece('c90', side),
        ...Array.from({ length: straights }, () => makePiece('s342')),
      ];
      closings = closeTrack([...track, ...returnPath], allowPurchase);
      if (closings.length) return closings;
    }
  }
  return [];
}

function closeTrack(track, allowPurchase, extraConflicts = 0) {
  const maxVariants = 12;
  const maxSearchTime = 700; // ms
  const end = trackPoses(track).at(-1);
  const stock = remainingParts(track, state.stock);
  const ownClasses = stockByClass(stock);
  const classes = allowPurchase ? stockWithPurchases(stock) : ownClasses;
  const table = buildMoveTable(classes);

  // Der Start, gesehen vom offenen Ende aus
  const [gapX, gapY] = rotateOnFloor(-end.x, -end.y, -end.heading);
  const gapHeading = modulo(-end.heading, 360);
  // Liegt das Ende hoch, braucht es genug Teile für eine flache Abfahrt.
  const piecesForDescent = Math.ceil(Math.abs(end.z) / 60 - 0.2);

  const countLoops = (sequence) => sequence.filter((move) => move.classKey === 'loop').length;
  const canDescend = (sequence) => sequence.length - countLoops(sequence) >= piecesForDescent;
  const countMissing = (counts) =>
    Object.keys(counts).reduce((sum, key) => sum + Math.max(0, counts[key] - (ownClasses[key] || 0)), 0);

  const candidates = [];
  if (Math.hypot(gapX, gapY) <= CLOSING_TOLERANCE && !gapHeading && !piecesForDescent) {
    candidates.push({ sequence: [], missing: 0 });
  }
  for (const { sequence, counts } of lookUpMoves(table, gapX, gapY, gapHeading)) {
    if (canDescend(sequence)) candidates.push({ sequence, missing: countMissing(counts) });
  }

  // Zwei Folgen aus der Tabelle aneinanderhängen
  const deadline = performance.now() + maxSearchTime;
  for (const first of table.entries) {
    if (performance.now() > deadline) break;
    const [restX, restY] = rotateOnFloor(gapX - first.end.x, gapY - first.end.y, -first.end.heading);
    for (const second of lookUpMoves(table, restX, restY, modulo(gapHeading - first.end.heading, 360))) {
      const counts = { ...first.counts };
      let isInStock = true;
      for (const key in second.counts) {
        counts[key] = (counts[key] || 0) + second.counts[key];
        if (counts[key] > classes[key]) isInStock = false;
      }
      const sequence = [...first.sequence, ...second.sequence];
      if (isInStock && canDescend(sequence)) candidates.push({ sequence, missing: countMissing(counts) });
    }
  }

  // Erst wenig Zukauf, dann wenig Loopings, dann kurz
  candidates.sort(
    (a, b) =>
      a.missing - b.missing ||
      countLoops(a.sequence) - countLoops(b.sequence) ||
      a.sequence.length - b.sequence.length,
  );

  const allowedConflicts = countConflicts(track, false) + extraConflicts;
  const closings = [];
  const seen = new Set();
  for (const { sequence, missing } of candidates.slice(0, 2500)) {
    const pieces = movesToPieces(sequence, { ...stock }, allowPurchase);
    if (!pieces) continue;

    if (piecesForDescent) {
      // Resthöhe gleichmäßig auf alle Teile außer Loopings verteilen
      const slopes = pieces.filter((piece) => !isFullLoop(piece));
      let heightLeft = end.z;
      slopes.forEach((piece, i) => {
        const drop = Math.round(heightLeft / (slopes.length - i));
        piece.lift = -drop || 0;
        heightLeft -= drop;
      });
    }

    const closedTrack = [...track, ...pieces];
    const fingerprint = JSON.stringify(closedTrack);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    if (rateTrack(closedTrack, allowedConflicts) != null) closings.push({ track: closedTrack, missing });
    if (closings.length >= maxVariants) break;
  }
  return closings;
}

/* ---------- Layouts erfinden ---------- */

/** Zwei gleiche 90°-Kurven hintereinander, also eine flache Kehre? */
function isUTurnAt(track, index) {
  const [first, second] = [track[index], track[index + 1]];
  return Boolean(
    second &&
      first.type === 'c90' &&
      second.type === 'c90' &&
      first.side === second.side &&
      !first.lift &&
      !second.lift,
  );
}

/** Ersetzt ab indexA removeCount Teile durch piecesA und fügt an indexB piecesB ein. */
function spliceTwice(track, indexA, removeCount, piecesA, indexB, piecesB) {
  const result = [...track];
  const replaceA = () => result.splice(indexA, removeCount, ...piecesA);
  const insertB = () => result.splice(indexB, 0, ...piecesB);
  // Von hinten nach vorn, damit der erste Eingriff den zweiten Index nicht verschiebt
  if (indexA >= indexB) {
    replaceA();
    insertB();
  } else {
    insertB();
    replaceA();
  }
  return result;
}

/** Eine zufällige Änderung, die die Strecke geschlossen lässt. null, wenn der Versuch nicht aufging. */
function mutateTrack(track, table, stock, keepPieces) {
  const poses = trackPoses(track);
  const count = track.length;
  const choice = Math.random();

  // 1. Eine flache Kehre an die Wand stellen
  if (choice < 0.08 && remainingParts(track, stock).v90 >= 2 * LOOP_PARTS_PER_QUARTER) {
    const turns = track.map((_, i) => i).filter((i) => isUTurnAt(track, i) && poses[i].isFlat);
    if (turns.length) {
      const i = turns[randomIndex(turns.length)];
      return [...track.slice(0, i), makePiece('v90'), track[i], track[i + 1], makePiece('v90'), ...track.slice(i + 2)];
    }
  }

  // 2. Ein kurzes Stück durch ein anderes mit demselben Anfang und Ende ersetzen
  if (!keepPieces && choice < 0.45) {
    const from = randomIndex(count);
    const length = 1 + randomIndex(Math.min(4, count - from));
    const start = poses[from];
    const end = poses[from + length];
    if (!start.isFlat || !end.isFlat || Math.abs(start.z - end.z) > 1) return null;
    const [x, y] = rotateOnFloor(end.x - start.x, end.y - start.y, -start.heading);
    const options = lookUpMoves(table, x, y, modulo(end.heading - start.heading, 360));
    if (!options.length) return null;
    const before = track.slice(0, from);
    const after = track.slice(from + length);
    const { sequence } = options[randomIndex(options.length)];
    const pieces = movesToPieces(sequence, remainingParts([...before, ...after], stock));
    return pieces && [...before, ...pieces, ...after];
  }

  // 3. An zwei Stellen etwas einfügen, das sich gegenseitig aufhebt
  if (!table.sameHeading.length) return null;
  const inserted = table.sameHeading[randomIndex(table.sameHeading.length)];
  const insertAt = randomIndex(count + 1);
  if (!poses[insertAt].isFlat) return null;
  const [shiftX, shiftY] = rotateOnFloor(inserted.end.x, inserted.end.y, poses[insertAt].heading);
  for (let attempt = 0; attempt < 8; attempt++) {
    const counterAt = randomIndex(count + 1);
    if (!poses[counterAt].isFlat) continue;
    const [x, y] = rotateOnFloor(-shiftX, -shiftY, -poses[counterAt].heading);
    const options = lookUpMoves(table, x, y, 0);
    if (!options.length) continue;
    const counter = options[randomIndex(options.length)];
    const left = remainingParts(track, stock);
    const pieces = movesToPieces(inserted.sequence, left);
    const counterPieces = pieces && movesToPieces(counter.sequence, left);
    if (counterPieces) return spliceTwice(track, insertAt, 0, pieces, counterAt, counterPieces);
  }
  return null;
}

/** Einfacher Kreis als Ausgangspunkt für neue Layouts. null, wenn die Kurven nicht reichen. */
function buildCircle(stock) {
  for (const curveIds of [['c90', 'c45', 'b45'], ['k2']]) {
    let degreesLeft = 360;
    const circle = [];
    for (const id of curveIds) {
      for (let i = 0; i < (stock[id] || 0) && PART_BY_ID[id].angle <= degreesLeft; i++) {
        circle.push(makePiece(id, 1));
        degreesLeft -= PART_BY_ID[id].angle;
      }
    }
    if (!degreesLeft) return circle;
  }
  return null;
}

/** Gibt dem Browser kurz Zeit, damit die Seite bedienbar bleibt. */
const yieldToBrowser = () => new Promise((resolve) => setTimeout(resolve));

/**
 * Verbessert eine Strecke durch viele kleine Änderungen. Gelegentlich wird auch eine
 * schlechtere angenommen, damit die Suche nicht in einer Sackgasse stecken bleibt.
 * Die Strecke darf über sich selbst hinweg laufen, wenn sich dafür brauchbare Brücken finden.
 * Das spart Platz, deshalb zählt auch eine kleine Tischfläche.
 */
async function improveTrack(startTrack, stock, duration, keepPieces) {
  const table = buildMoveTable(stockByClass(keepPieces ? remainingParts(startTrack, stock) : stock));
  await yieldToBrowser();
  const startConflicts = keepPieces ? countConflicts(startTrack, true) : 0;
  const startProblems = bridgeProblems(startTrack);
  const maxProblems = keepPieces ? startProblems.count : 0;
  const maxHeight = Math.max(MAX_INVENTED_HEIGHT, startProblems.height);

  const rate = (track) => {
    const score = rateTrack(track, Math.max(startConflicts, MAX_INVENTED_CROSSINGS));
    return score == null ? null : score - AREA_PENALTY * floorArea(track);
  };
  /** Brücken zu planen dauert, deshalb erst prüfen, wenn die Strecke sonst überzeugt. */
  const isBuildable = (track) => {
    if (!countConflicts(track, true)) return true;
    const { count, height } = bridgeProblems(track);
    return count <= maxProblems && height <= maxHeight;
  };

  let best = startTrack;
  let bestScore = rate(startTrack) ?? -Infinity;
  let current = best;
  let currentScore = bestScore;
  const startedAt = performance.now();
  let lastPause = startedAt;
  let lastProgress = startedAt;

  while (performance.now() - startedAt < duration) {
    const candidate = mutateTrack(current, table, stock, keepPieces);
    const score = candidate && rate(candidate);
    const isWelcome =
      score != null && (score >= currentScore || Math.random() < Math.exp((score - currentScore) * 2.5));
    if (isWelcome && isBuildable(candidate)) {
      current = candidate;
      currentScore = score;
      if (score > bestScore + 0.01) {
        best = candidate;
        bestScore = score;
        lastProgress = performance.now();
      }
    }
    const now = performance.now();
    if (now - lastProgress > 500) {
      // Festgefahren: von der besten oder der ersten Strecke neu loslaufen
      current = Math.random() < 0.5 ? best : startTrack;
      currentScore = rate(current) ?? -Infinity;
      lastProgress = now;
    }
    if (now - lastPause > 40) {
      await yieldToBrowser();
      lastPause = performance.now();
    }
  }
  return best;
}
