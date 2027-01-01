/*
 * Fertige Stunts und ganze Strecken, dazu die Suche nach einer passenden Einbaustelle.
 */

/* Kurzschreibweise für die Listen unten */
const quarterUp = () => makePiece('v90');
const curve = (side = 1, lift = 0) => makePiece('c90', side, lift);
const halfCurve = (side = 1) => makePiece('c45', side);
const longStraight = (lift = 0) => makePiece('s342', 1, lift);
const shortStraight = () => makePiece('s114');
const fullLoop = () => makePiece('loop');
/** Erzeugt dieselbe Teilefolge mehrmals, jedes Mal mit eigenen Teilen. */
const repeat = (times, createPieces) => Array.from({ length: times }, createPieces).flat();

/** replacesUTurn: ist selbst eine Kehre und ersetzt in geschlossenen Strecken zwei 90°-Kurven. */
const STUNTS = [
  {
    name: 'Wallride',
    note: 'Hoch an die Wand, wenden, wieder runter',
    replacesUTurn: true,
    pieces: [quarterUp(), curve(), curve(), quarterUp()],
  },
  {
    name: 'Langer Wallride',
    note: 'Ein Stück an der Wand entlang',
    replacesUTurn: true,
    pieces: [quarterUp(), curve(), longStraight(), curve(), quarterUp()],
  },
  {
    name: 'Steilwand extrem',
    note: 'Erst senkrecht hoch, oben wenden',
    replacesUTurn: true,
    pieces: [quarterUp(), longStraight(), curve(), curve(), longStraight(), quarterUp()],
  },
  {
    name: 'Wandwelle',
    note: 'S-Kurven quer über die Wand',
    replacesUTurn: true,
    pieces: [quarterUp(), curve(), halfCurve(-1), curve(), halfCurve(-1), curve(), quarterUp()],
  },
  {
    name: 'Wandslalom',
    note: 'Hoch, runter, hoch: dreimal an der Wand',
    replacesUTurn: true,
    pieces: [
      quarterUp(), longStraight(), curve(), curve(), curve(-1), curve(-1), curve(), curve(), longStraight(),
      quarterUp(),
    ],
  },
  { name: 'Looping', note: 'Der Klassiker', pieces: [fullLoop()] },
  { name: 'Doppel-Looping', note: 'Zwei direkt hintereinander', pieces: [fullLoop(), fullLoop()] },
  {
    name: 'Überkopf-Bahn',
    note: 'Halber Looping, dann Kurven kopfüber',
    pieces: [quarterUp(), quarterUp(), halfCurve(), shortStraight(), halfCurve(-1), quarterUp(), quarterUp()],
  },
  {
    name: 'Parkhaus-Wendel',
    note: 'Spirale hoch, Brücke, Spirale runter',
    pieces: [
      ...repeat(4, () => [curve(1, 24)]), longStraight(), shortStraight(), ...repeat(4, () => [curve(1, -24)]),
    ],
  },
  {
    name: 'Achterbahn-Hügel',
    note: 'Zwei Buckel auf Stützen',
    pieces: [longStraight(30), longStraight(-30), longStraight(30), longStraight(-30)],
  },
  { name: 'Sprung', note: 'Mit Anlauf und Landebahn', pieces: [shortStraight(), makePiece('jump'), longStraight()] },
  {
    name: 'S-Schikane',
    note: 'Links, rechts, rechts, links',
    pieces: [halfCurve(-1), halfCurve(), halfCurve(), halfCurve(-1)],
  },
];

const FULL_TRACKS = [
  {
    name: 'Wallride-Arena',
    note: 'Oval mit Steilwand an beiden Enden',
    pieces: repeat(2, () => [shortStraight(), longStraight(), quarterUp(), curve(), curve(), quarterUp()]),
  },
  {
    name: 'Brücken-Acht',
    note: 'Eine Acht mit Überführung',
    pieces: [
      // Die Überführung samt Rampen ergänzt addBridges.
      longStraight(), shortStraight(), curve(), curve(), shortStraight(), curve(), longStraight(),
      curve(-1), curve(-1), curve(-1),
    ],
  },
  {
    name: 'Kreuzungs-Acht',
    note: 'Eine Acht auf einer Ebene, viel Glück',
    pieces: [
      makePiece('cross'), shortStraight(), curve(), curve(), shortStraight(), curve(), makePiece('cross'),
      curve(-1), curve(-1), curve(-1),
    ],
  },
  {
    name: 'Looping-Duell',
    note: 'Auf jeder Seite ein Looping',
    pieces: repeat(2, () => [shortStraight(), longStraight(), fullLoop(), longStraight(), curve(), curve()]),
  },
  {
    name: 'Steilkurven-Oval',
    note: 'Nur Vollgas, Kurven geneigt',
    pieces: repeat(2, () => [shortStraight(), longStraight(), ...repeat(4, () => [makePiece('b45')])]),
  },
  {
    name: 'Totaler Wahnsinn',
    note: 'Looping, Steilwand und Hügel in einer Runde',
    pieces: [
      shortStraight(), longStraight(), fullLoop(), longStraight(),
      quarterUp(), longStraight(), curve(), curve(), longStraight(), quarterUp(),
      longStraight(30), longStraight(-30), shortStraight(), curve(), shortStraight(), curve(),
    ],
  },
];

/** Tauscht flache Geraden passender Länge gegen Start-Ziel und Rundenzähler. */
function withStartAndCounter(pieces) {
  const track = structuredClone(pieces);
  for (const id of ['start', 'count']) {
    const index = track.findIndex(
      (piece) => /^s\d/.test(piece.type) && !piece.lift && classOf(piece.type) === classOf(id),
    );
    if (index >= 0) track[index] = makePiece(id);
  }
  return track;
}

const mirrorCurves = (pieces, factor) =>
  pieces.map((piece) => (isCurve(piece) ? { ...piece, side: piece.side * factor } : { ...piece }));

/**
 * Setzt einen Stunt so ein, dass eine geschlossene Strecke geschlossen bleibt.
 * Verschiebt der Stunt das Ende, gleicht eine zweite Stelle das wieder aus.
 * Ergebnis: { track, needsPurchase } oder null.
 */
function fitStunt(stunt) {
  return fitStuntWithCounterpart(stunt) || (stunt.replacesUTurn ? fitStuntTwice(stunt) : null);
}

function fitStuntWithCounterpart(stunt) {
  const maxCounterTries = 6;
  const deadline = performance.now() + 2500;
  const { track } = state;
  const poses = trackPoses(track);
  const count = track.length;
  const removeCount = stunt.replacesUTurn ? 2 : 0;

  // Möglichst nah an der gewählten Stelle anfangen
  const wantedIndex = editor.selectedIndex >= 0 ? editor.selectedIndex + 1 : count;
  const candidates = poses
    .map((_, i) => i)
    .filter((i) => poses[i].isFlat && (!stunt.replacesUTurn || isUTurnAt(track, i)))
    .sort((a, b) => Math.abs(a - wantedIndex) - Math.abs(b - wantedIndex));

  for (const needsPurchase of [false, true]) {
    let table = null; // teuer, deshalb erst bei Bedarf
    for (const index of candidates) {
      // Kehren drehen wie das Original, alles andere darf auch gespiegelt hinein.
      const versions = stunt.replacesUTurn
        ? [mirrorCurves(stunt.pieces, track[index].side)]
        : [
            stunt.pieces,
            stunt.pieces.map((piece) =>
              isCurve(piece) || isFullLoop(piece) ? { ...piece, side: -piece.side } : piece,
            ),
          ];
      for (const pieces of versions) {
        if (performance.now() > deadline) return null;
        const before = track.slice(0, index);
        const after = track.slice(index + removeCount);
        const plainTrack = [...before, ...pieces, ...after];
        const stock = remainingParts(plainTrack, state.stock);
        if (!needsPurchase && hasMissingParts(stock)) continue;

        // Wie weit verschiebt der Stunt alles, was danach kommt?
        const newEnd = trackPoses([...before, ...pieces]).at(-1);
        const oldEnd = poses[index + removeCount];
        const shiftX = newEnd.x - oldEnd.x;
        const shiftY = newEnd.y - oldEnd.y;
        if (Math.hypot(shiftX, shiftY) < 1) {
          if (rateTrack(plainTrack) != null) return { track: plainTrack, needsPurchase };
          continue;
        }

        table ||= buildMoveTable(needsPurchase ? stockWithPurchases(stock) : stockByClass(stock));
        for (let counterIndex = 0; counterIndex <= count; counterIndex++) {
          const isInsideStunt = removeCount && counterIndex > index && counterIndex < index + removeCount;
          if (!poses[counterIndex].isFlat || isInsideStunt) continue;
          const [x, y] = rotateOnFloor(-shiftX, -shiftY, -poses[counterIndex].heading);
          const counters = lookUpMoves(table, x, y, 0)
            .sort((a, b) => a.sequence.length - b.sequence.length)
            .slice(0, maxCounterTries);
          for (const { sequence } of counters) {
            const counterPieces = movesToPieces(sequence, { ...stock }, needsPurchase);
            if (!counterPieces) break;
            const fitted = spliceTwice(track, index, removeCount, pieces, counterIndex, counterPieces);
            if (rateTrack(fitted) != null) return { track: fitted, needsPurchase };
          }
        }
      }
    }
  }
  return null;
}

/** Baut beide Kehren der Strecke gleich um. Dann passt die Breite von selbst wieder. */
function fitStuntTwice(stunt) {
  const { track } = state;
  const poses = trackPoses(track);
  const isQuarterUpAt = (index) => track[index] && isQuarterLoop(track[index]) && track[index].side > 0;

  const turns = [];
  track.forEach((piece, i) => {
    if (!poses[i].isFlat) return;
    if (isUTurnAt(track, i)) turns.push({ start: i, end: i + 2, side: piece.side });
    else if (isQuarterUpAt(i) && isUTurnAt(track, i + 1) && isQuarterUpAt(i + 3)) {
      turns.push({ start: i, end: i + 4, side: track[i + 1].side }); // hier ist schon ein Wallride
    }
  });

  for (const [index, first] of turns.entries()) {
    for (const second of turns.slice(index + 1)) {
      if (first.end > second.start) continue;
      const fitted = [
        ...track.slice(0, first.start),
        ...mirrorCurves(stunt.pieces, first.side),
        ...track.slice(first.end, second.start),
        ...mirrorCurves(stunt.pieces, second.side),
        ...track.slice(second.end),
      ];
      if (rateTrack(fitted) != null) {
        return { track: fitted, needsPurchase: hasMissingParts(remainingParts(fitted, state.stock)) };
      }
    }
  }
  return null;
}
