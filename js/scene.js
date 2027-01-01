/*
 * Das 3D-Modell: Aus der Strecke werden Flächen und Linien.
 * Das passiert einmal je Umbau. Beim Drehen wird nur noch neu projiziert, das hält es flüssig.
 */
const COLORS = {
  lane: '#b9c0cb',
  slot: '#090b0f',
  yellow: '#ffe04a',
  curbRed: '#e01e2e',
  dark: '#12161f',
};

/** Aktuelles Modell, siehe buildScene() */
let scene = null;

const onFloor = ([x, y]) => [x, y, 0];

/** Zerlegt ein Teil in kurze, ebene Segmente mit allem, was darauf gemalt wird. */
function buildSegments(start, piece, pieceIndex, track) {
  const part = PART_BY_ID[piece.type];
  const previousPiece = track[pieceIndex - 1];
  const nextPiece = track[pieceIndex + 1];
  const poseAt = (progress) => surfacePose(start, piece, progress, previousPiece, nextPiece);

  // Ungerade Zahl (| 1), damit Markierungen ein Segment genau in der Mitte finden
  let count;
  if (part.radius) count = Math.max(5, part.angle / 9) | 1;
  else if (isQuarterLoop(piece)) count = 9;
  else if (isFullLoop(piece)) count = 33;
  else count = Math.ceil(partLength(piece.type) / (piece.lift || piece.startSlope || piece.endSlope ? 45 : 75)) | 1;

  const segments = [];
  let from = poseAt(0);
  for (let i = 0; i < count; i++) {
    const progressFrom = i / count;
    const progressTo = (i + 1) / count;
    const to = poseAt(progressTo);
    const middle = poseAt((i + 0.5) / count);

    const isJumpGap = piece.type === 'jump' && progressFrom >= 0.28 && progressTo <= 0.62;
    if (isJumpGap) {
      from = to;
      continue;
    }

    const lines = [];
    const areas = [];
    /** Linie längs der Fahrbahn. offsetAt liefert den Abstand von der Mitte. */
    const addLine = (offsetAt, color, width) =>
      lines.push({
        from: pointBeside(from, offsetAt(progressFrom)),
        to: pointBeside(to, offsetAt(progressTo)),
        color,
        width,
      });
    /** Rechteck auf der Fahrbahn, gemessen ab Segmentmitte */
    const addArea = (ahead, sideways, length, width, color) =>
      areas.push({
        color,
        corners: [
          [ahead, sideways],
          [ahead + length, sideways],
          [ahead + length, sideways + width],
          [ahead, sideways + width],
        ].map(([a, s]) => addScaled(pointBeside(middle, s), middle.forward, a)),
      });

    if (part.radius) addLine(() => -piece.side * 50, i % 2 ? '#fff' : COLORS.curbRed, 11);

    const lanes = [1, -1].map((side) => (progress) => side * laneOffset(piece, progress));
    for (const lane of lanes) addLine(lane, COLORS.lane, 11);
    for (const lane of lanes) addLine(lane, COLORS.slot, 4);

    if (piece.type === 'narrow' && i > 0 && i < count - 1) {
      addLine(() => 48, COLORS.yellow, 12);
      addLine(() => -48, COLORS.yellow, 12);
    }

    const isMiddle = i === count >> 1;
    if (isMiddle && piece.type === 'cross') {
      for (const ahead of [-LANE_OFFSET, LANE_OFFSET]) {
        lines.push({
          from: addScaled(pointBeside(middle, -HALF_TRACK_WIDTH), middle.forward, ahead),
          to: addScaled(pointBeside(middle, HALF_TRACK_WIDTH), middle.forward, ahead),
          color: COLORS.lane,
          width: 8,
        });
      }
    }
    if (isMiddle && piece.type === 'start') {
      const square = 13; // Karofeld der Ziellinie
      for (let row = 0; row < 8; row++) {
        for (let column = 0; column < 2; column++) {
          const color = (row + column) % 2 ? '#111' : '#fff';
          addArea((column - 1) * square, -52 + row * square, square, square, color);
        }
      }
    }
    if (isMiddle && piece.type === 'count') addArea(-14, -HALF_TRACK_WIDTH, 28, TRACK_WIDTH, COLORS.yellow);
    if (isMiddle && piece.type === 'own') addArea(-8, -50, 16, 100, '#8fd0ff');

    const corners = [
      pointBeside(from, -HALF_TRACK_WIDTH),
      pointBeside(to, -HALF_TRACK_WIDTH),
      pointBeside(to, HALF_TRACK_WIDTH),
      pointBeside(from, HALF_TRACK_WIDTH),
    ];
    const edgeOffset = HALF_TRACK_WIDTH - 1;
    const shade = Math.round((1 - Math.abs(middle.up[2])) * 16); // steile Flächen etwas heller
    segments.push({
      kind: 'segment',
      pieceIndex,
      middle,
      corners,
      edges: [-edgeOffset, edgeOffset].map((offset) => [pointBeside(from, offset), pointBeside(to, offset)]),
      color: `rgb(${35 + shade},${39 + shade},${47 + shade})`,
      lines,
      areas,
      isPieceEnd: i === count - 1,
      shadow: middle.position[2] > 14 ? corners.map(onFloor) : null,
      /** Zuletzt gezeichnete Ecken auf dem Bildschirm, zum Antippen */
      screenCorners: null,
    });
    from = to;
  }
  return segments;
}

/** Stellwände hinter Wandfahrten. Zusammenhängende Segmente teilen sich eine Wand. */
function buildWalls(segments, track) {
  const walls = [];
  let wall = null;
  for (const { middle, pieceIndex } of segments) {
    const isOnWall = !isLoopPiece(track[pieceIndex]) && Math.abs(middle.up[2]) < 0.05;
    if (isOnWall) {
      const along = [-middle.up[1], middle.up[0], 0]; // waagerecht an der Wand entlang
      const offset = dot(middle.position, along);
      if (!wall || dot(wall.normal, middle.up) < 0.99) {
        wall = {
          normal: middle.up,
          along,
          min: offset,
          max: offset,
          height: 0,
          distance: dot(middle.position, middle.up),
        };
        walls.push(wall);
      }
      wall.min = Math.min(wall.min, offset);
      wall.max = Math.max(wall.max, offset);
      wall.height = Math.max(wall.height, middle.position[2]);
    } else if (middle.up[2] > 0.9) {
      wall = null; // wieder auf dem Boden
    }
  }

  return walls.map(({ normal, along, min, max, height, distance }) => {
    const gapBehindTrack = 14;
    const corner = (offset, z) => {
      const point = addScaled(addScaled([0, 0, 0], along, offset), normal, distance - gapBehindTrack);
      point[2] = z;
      return point;
    };
    const left = min - 85;
    const right = max + 85;
    const top = height + 95;
    return { normal, corners: [corner(left, 0), corner(right, 0), corner(right, top), corner(left, top)] };
  });
}

/** Stützen als einfache Stäbe. Keile sind zu flach, um sie zu zeigen. */
function buildSupportBars({ kind, pose, pieceIndex, feet }) {
  if (kind === 'wedge') return null;
  if (!feet) {
    // Halter an Wand, Decke und Looping: Querbalken plus Steg nach hinten
    return {
      kind: 'support',
      pieceIndex,
      anchor: addScaled(pose.position, pose.up, -20),
      bars: [
        { from: pointBeside(pose, -45, -8), to: pointBeside(pose, 45, -8), width: 12 },
        { from: pose.position, to: addScaled(pose.position, pose.up, -34), width: 16 },
      ],
    };
  }
  const height = pose.position[2] - (kind === 'portal' ? 8 : 0);
  const bars = feet.map(([x, y]) => ({ from: [x, y, 0], to: [x, y, height], width: 13 }));
  if (kind === 'portal' && bars.length > 1) bars.push({ from: bars[0].to, to: bars[1].to, width: 13 });
  return { kind: 'support', pieceIndex, anchor: pose.position, bars };
}

/** Rahmen für den angegebenen Platz, so um die Strecke gelegt, dass sie möglichst hineinpasst. */
function buildRoomFrame(points) {
  const [roomLength, roomWidth] = roomInMillimetres();
  if (!roomLength || !roomWidth || !points.length) return null;
  let best = null;
  for (const degrees of [0, 45]) {
    const bounds = floorBounds(points.map(({ position }) => rotateOnFloor(position[0], position[1], degrees)));
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    for (const [length, width] of [[roomLength, roomWidth], [roomWidth, roomLength]]) {
      const overhang =
        Math.max(0, bounds.maxX - bounds.minX + TRACK_WIDTH - length) +
        Math.max(0, bounds.maxY - bounds.minY + TRACK_WIDTH - width);
      if (best && overhang >= best.overhang - 1) continue;
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([signX, signY]) => [
        ...rotateOnFloor(centerX + (signX * length) / 2, centerY + (signY * width) / 2, -degrees),
        0,
      ]);
      best = { overhang, corners, isBigEnough: overhang === 0 };
    }
  }
  return best;
}

/** Gelber Pfeil dort, wo das nächste Teil angebaut wird */
const buildArrow = (pose) => [
  addScaled(pointBeside(pose, -36), pose.forward, 18),
  addScaled(pose.position, pose.forward, 78),
  addScaled(pointBeside(pose, 36), pose.forward, 18),
];

function buildScene() {
  const { track } = state;
  const layout = addBridges(track);
  const { poses, points, isClosed } = layout;
  const segments = layout.track.flatMap((piece, i) => buildSegments(poses[i], piece, i, layout.track));
  const walls = buildWalls(segments, track);
  const supports = findSupports(layout);
  const hasSelection = editor.selectedIndex >= 0;
  const end = poses.at(-1);
  const nextPose = hasSelection ? poses[editor.selectedIndex + 1] : end;

  // Punkte, die beim Einpassen sichtbar sein sollen
  const outline = [
    ...points.map(({ position }) => position),
    ...walls.flatMap(({ corners }) => corners),
    poses[0].position,
    end.position,
  ];
  if (track.length < 2) outline.push([-250, -250, 0], [450, 250, 0]);

  scene = {
    layout,
    segments,
    walls,
    supports,
    items: [...segments, ...supports.map(buildSupportBars).filter(Boolean)],
    roomFrame: buildRoomFrame(points),
    startLine:
      !isClosed && track.length
        ? [pointBeside(poses[0], -HALF_TRACK_WIDTH), pointBeside(poses[0], HALF_TRACK_WIDTH)]
        : null,
    arrow: !isClosed || hasSelection ? buildArrow(nextPose) : null,
    outline,
  };
}
