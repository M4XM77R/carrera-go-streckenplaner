/*
 * Fahrphysik, in Metern und Sekunden. Grip, Magnet und Motor sind geschätzt:
 * gut genug, um Strecken zu vergleichen, aber keine Messung.
 */
const PHYSICS = {
  gravity: 9.81, // m/s²
  magnetPull: 12, // Anpressung durch den Magneten, m/s²
  friction: 0.9, // Haftreibung der Reifen
  slotGrip: 4, // so viel Seitenkraft hält der Leitkiel, m/s²
  motorPower: 14, // Beschleunigung aus dem Stand, m/s²
  brakePower: 14, // Verzögerung ohne Gas, m/s²
  topSpeed: 3.5, // m/s
};
/** So hoch sitzt das Auto über der Fahrbahn, mm */
const CAR_HEIGHT = 10;

/**
 * Fahrlinie einer Spur als dichte Folge von Messpunkten.
 * startSide: 1 = rechte Spur, -1 = linke Spur
 */
function sampleLane(startSide) {
  const { track, poses } = scene.layout;
  const samples = [];
  let side = startSide;
  track.forEach((piece, pieceIndex) => {
    const count = Math.max(3, Math.ceil(pieceLength(piece) / 12));
    for (let i = 0; i < count; i++) {
      const progress = i / count;
      const pose = surfacePose(poses[pieceIndex], piece, progress, track[pieceIndex - 1], track[pieceIndex + 1]);
      samples.push({
        position: pointBeside(pose, side * laneOffset(piece, progress)),
        up: pose.up,
        pieceIndex,
        isAirborne: piece.type === 'jump' && progress > 0.2 && progress < 0.7,
      });
    }
    if (piece.type === 'swap') side *= -1;
  });
  return { samples, endSide: side };
}

/**
 * Nachbar eines Messpunkts, auch über die Ziellinie hinweg.
 * Bei ungerader Zahl an Spurwechseln geht es dort auf der anderen Spur weiter.
 */
function laneSample(lanes, side, index) {
  const count = lanes[side].length;
  if (index >= 0 && index < count) return lanes[side][index];
  return lanes[lanes.swapsEachLap ? -side : side][modulo(index, count)];
}

/** Wie weit die Seitenkraft den Grip übersteigt. Ab 0 rutscht das Auto. */
function excessForce(sample, speed) {
  // Kräfte auf das Auto, ausgedrückt als Beschleunigung: Fliehkraft plus Schwerkraft
  const load = sample.curvature.map((value) => value * speed * speed);
  load[2] += PHYSICS.gravity;
  const pressure = dot(load, sample.up) + PHYSICS.magnetPull;
  if (pressure < 0) return Infinity; // hebt von der Bahn ab
  return Math.abs(dot(load, sample.right)) - PHYSICS.friction * pressure - PHYSICS.slotGrip;
}

/**
 * Beide Spuren samt Krümmung und sinnvollem Tempo.
 * lanes[1] ist die rechte, lanes[-1] die linke Spur, am Start gesehen.
 */
function computeLanes() {
  const right = sampleLane(1);
  const left = sampleLane(-1);
  const lanes = { 1: right.samples, '-1': left.samples, swapsEachLap: right.endSide !== 1 };
  const sides = [1, -1];
  const forEachSample = (visit) => sides.forEach((side) => lanes[side].forEach((s, i) => visit(s, side, i)));
  const neighbour = (side, index) => laneSample(lanes, side, index);

  forEachSample((sample, side, i) => {
    const gap = subtract(neighbour(side, i + 1).position, sample.position);
    sample.stepLength = Math.hypot(...gap) / 1000 || 0.001; // m bis zum nächsten Punkt
  });
  forEachSample((sample, side, i) => {
    sample.forward = normalize(subtract(neighbour(side, i + 2).position, neighbour(side, i - 2).position));
    sample.right = crossProduct(sample.up, sample.forward);
  });
  forEachSample((sample, side, i) => {
    let distance = 0;
    for (let k = -2; k < 2; k++) distance += neighbour(side, i + k).stepLength;
    const turn = subtract(neighbour(side, i + 2).forward, neighbour(side, i - 2).forward);
    sample.curvature = turn.map((value) => value / distance);
  });
  forEachSample((sample) => {
    // Höchstes Tempo suchen, bei dem das Auto hier noch hält
    const crawlSpeed = 0.3;
    let speed = PHYSICS.topSpeed;
    while (!sample.isAirborne && speed > crawlSpeed && excessForce(sample, speed) > 0) speed -= 0.05;
    sample.maxSpeed = Math.max(crawlSpeed, speed);
    sample.targetSpeed = Math.min(PHYSICS.topSpeed * 0.97, sample.maxSpeed * 0.9);
  });

  // Rückwärts durchgehen: früh genug bremsen. Mehrere Runden, weil Bremswege über die Ziellinie reichen.
  for (let round = 0; round < 3; round++) {
    for (const side of sides) {
      for (let i = lanes[side].length - 1; i >= 0; i--) {
        const sample = lanes[side][i];
        const braking = Math.max(1.5, PHYSICS.brakePower * 0.8 + PHYSICS.gravity * sample.forward[2]);
        const nextSpeed = neighbour(side, i + 1).targetSpeed;
        const brakeableSpeed = Math.sqrt(nextSpeed ** 2 + 2 * braking * sample.stepLength);
        sample.targetSpeed = Math.min(sample.targetSpeed, brakeableSpeed);
      }
    }
  }
  return lanes;
}

const laneLength = (samples) => samples.reduce((sum, { stepLength }) => sum + stepLength, 0);

/** skill: Anteil des sinnvollen Tempos, den der Fahrer sich zutraut */
const createCar = ({ side, name, color, skill = 1 }) => ({
  side,
  name,
  color,
  skill,
  form: 1, // Tagesform, wechselt im Rennen jede Runde
  sampleIndex: 0,
  sampleOffset: 0, // m seit dem letzten Messpunkt
  speed: 0,
  laps: 0,
  lapTime: 0,
  lastLap: 0,
  bestLap: 0,
});

/** Messpunkt, an dem das Auto gerade ist */
const currentSample = (car, lanes) => lanes[car.side][car.sampleIndex];

/** Bewegt ein Auto um einen kleinen Zeitschritt weiter. */
function driveCar(car, isThrottleOn, seconds, lanes) {
  const sample = currentSample(car, lanes);
  if (!sample.isAirborne) {
    const engine = isThrottleOn
      ? PHYSICS.motorPower * (1 - car.speed / PHYSICS.topSpeed)
      : -PHYSICS.brakePower;
    const acceleration = engine - PHYSICS.gravity * sample.forward[2];
    car.speed = Math.max(0, car.speed + acceleration * seconds);
  }
  car.lapTime += seconds;

  let distance = car.speed * seconds;
  while (distance > 0) {
    const toNextSample = currentSample(car, lanes).stepLength - car.sampleOffset;
    if (distance < toNextSample) {
      car.sampleOffset += distance;
      return;
    }
    distance -= toNextSample;
    car.sampleOffset = 0;
    car.sampleIndex++;
    if (car.sampleIndex >= lanes[car.side].length) {
      car.sampleIndex = 0;
      car.laps++;
      car.lastLap = car.lapTime;
      car.bestLap = Math.min(car.bestLap || Infinity, car.lapTime);
      car.lapTime = 0;
      if (lanes.swapsEachLap) car.side *= -1;
    }
  }
}

/** Geschätzte Rundenzeit in s. Gezählt wird die dritte Runde: in Schwung und wieder auf der eigenen Spur. */
function estimateLapTime(lanes, side) {
  const timeStep = 0.004;
  const maxSteps = 30000;
  const car = createCar({ side });
  for (let step = 0; step < maxSteps && car.laps < 3; step++) {
    driveCar(car, car.speed < currentSample(car, lanes).targetSpeed, timeStep, lanes);
  }
  return car.laps === 3 ? car.lastLap : 0;
}
