/*
 * Rennen zum Zuschauen: Zwei verschieden starke Computer fahren gegeneinander.
 * Dazu Kamera, Ton und die Streckenanalyse.
 */
/** In echtem Tempo wäre die Runde vorbei, bevor man etwas erkennt. */
const RACE_SPEED = 0.55;
const MAX_LAPS = 50;
/** Stärke eines Fahrers: Anteil des sinnvollen Tempos, den er sich zutraut */
const STRONG_SKILL = { min: 0.93, max: 1 };
const WEAK_SKILL = { min: 0.82, max: 0.9 };
/** So stark schwankt die Form von Runde zu Runde, damit Überholen möglich bleibt. */
const FORM_VARIATION = 0.05;

/** Laufendes Rennen oder null, Aufbau siehe startRace() */
let race = null;
/** Motorgeräusch oder null, wenn der Ton aus ist */
let engineSound = null;
let raceFrame = 0;

/* ---------- Streckenanalyse ---------- */

let analysisTimer = 0;

/** Rundenzeit und Spurvergleich. Mit kurzer Pause, damit schnelles Bauen nicht ruckelt. */
function scheduleAnalysis() {
  clearTimeout(analysisTimer);
  if (scene.layout.isClosed) {
    analysisTimer = setTimeout(showAnalysis, 250);
    return;
  }
  byId('lapFacts').innerHTML = '';
  byId('hardestSpot').textContent = '';
  byId('laneComparison').textContent =
    'Schließ die Strecke, dann gibt es hier Rennen, Rundenzeit und Spurvergleich.';
}

function showAnalysis() {
  if (race) return; // wird nach dem Rennen nachgeholt
  const lanes = computeLanes();
  const redLength = laneLength(lanes[1]);
  const yellowLength = laneLength(lanes[-1]);
  const fact = (value, label) => `<div><b>${value}</b><span>${label}</span></div>`;
  const lapTimeText = (side) => {
    const seconds = estimateLapTime(lanes, side);
    return seconds ? `${formatNumber(seconds, 2)} s` : '–';
  };
  byId('lapFacts').innerHTML =
    fact(lapTimeText(1), 'Runde rote Spur') +
    fact(lapTimeText(-1), 'Runde gelbe Spur') +
    fact(`${formatNumber(redLength, 2)} m`, 'Länge rote Spur') +
    fact(`${formatNumber(yellowLength, 2)} m`, 'Länge gelbe Spur');

  const difference = Math.abs(redLength - yellowLength) * 100; // cm
  let comparison;
  if (lanes.swapsEachLap) {
    comparison = 'Fair: Durch den Spurwechsel fährt jeder abwechselnd beide Spuren.';
  } else if (difference < 2) {
    comparison = 'Fair: Beide Spuren sind praktisch gleich lang.';
  } else {
    const shorterLane = redLength < yellowLength ? 'rote' : 'gelbe';
    comparison = `Die ${shorterLane} Spur ist ${formatNumber(difference, 0)} cm kürzer. Ein Spurwechsel macht es fair, oder ihr tauscht beim echten Rennen die Spuren.`;
  }
  byId('laneComparison').textContent = comparison;

  const slowest = [...lanes[1], ...lanes[-1]].reduce((a, b) => (b.maxSpeed < a.maxSpeed ? b : a));
  byId('hardestSpot').textContent =
    slowest.maxSpeed < PHYSICS.topSpeed
      ? `Schwierigste Stelle: Teil ${slowest.pieceIndex + 1}, ${pieceName(state.track[slowest.pieceIndex])}. Mehr als etwa ${formatNumber(slowest.maxSpeed, 1)} m/s hält das Auto dort nicht.`
      : 'Hier geht durchgehend Vollgas.';
}

/* ---------- Ablauf ---------- */

const randomBetween = (min, max) => min + Math.random() * (max - min);

/** Lost aus, wer heute der Stärkere ist. */
function createRaceCars() {
  const skills = [STRONG_SKILL, WEAK_SKILL].map(({ min, max }) => randomBetween(min, max));
  if (Math.random() < 0.5) skills.reverse();
  const [redSkill, yellowSkill] = skills;
  return [
    createCar({ side: 1, name: 'Rot', color: [226, 32, 48], skill: redSkill }),
    createCar({ side: -1, name: 'Gelb', color: [255, 214, 40], skill: yellowSkill }),
  ];
}

function startRace() {
  if (editor.isBusy || !scene.layout.isClosed) {
    showMessage('Erst die Strecke schließen, dann geht das Rennen los.');
    return;
  }
  const savedCamera = race?.savedCamera ?? state.camera;
  editor.buildStep = null;
  editor.selectedIndex = -1;
  updateBuildGuide();

  race = {
    cars: createRaceCars(),
    lanes: computeLanes(),
    lapGoal: clamp(Math.round(Number(byId('lapCount').value)) || 5, 1, MAX_LAPS),
    countdown: 2.4, // s bis zum Start
    winner: null,
    isCameraFollowing: false,
    /** Ansicht vor dem Rennen, kommt danach zurück */
    savedCamera,
    /** Gesamtansicht im Rennen, für das Ausschalten von „Mitfahren“ */
    overviewCamera: null,
    lastFrameAt: performance.now(),
    hudUpdatedAt: 0,
  };
  state.camera = { ...savedCamera, target: [...savedCamera.target] };
  const { width: previousWidth, height: previousHeight } = view;

  byId('followButton').setAttribute('aria-pressed', false);
  showMessage('');
  showRaceControls(true);
  // Auf dem Handy füllt der Plan jetzt den ganzen Bildschirm.
  if (view.width !== previousWidth || view.height !== previousHeight) fitCamera();
  race.overviewCamera = { ...state.camera, target: [...state.camera.target] };
  cancelAnimationFrame(raceFrame);
  raceFrame = requestAnimationFrame(updateRace);
}

function stopRace() {
  if (!race) return;
  state.camera = race.savedCamera;
  race = null;
  cancelAnimationFrame(raceFrame);
  setSound(false);
  showRaceControls(false);
  paint();
  scheduleAnalysis();
}

function showRaceControls(isRacing) {
  byId('app').classList.toggle('racing', isRacing);
  for (const id of ['raceHud', 'raceActions']) byId(id).hidden = !isRacing;
  for (const id of ['statusBar', 'focusBar', 'viewButtons', 'mainActions', 'pieceActions']) {
    byId(id).hidden = isRacing;
  }
  if (!isRacing) updateFocus();
  resizeCanvas();
}

/** Ein Bild des Rennens. now kommt von requestAnimationFrame. */
function updateRace(now) {
  if (!race) return;
  const elapsed = clamp((now - race.lastFrameAt) / 1000, 0, 0.05); // nach einer Pause nicht vorspulen
  race.lastFrameAt = now;

  if (race.countdown > 0) {
    race.countdown -= elapsed;
  } else {
    const substeps = 4; // kleine Schritte, damit schnelle Autos keine Kurve überspringen
    const timeStep = (elapsed * RACE_SPEED) / substeps;
    for (let i = 0; i < substeps; i++) for (const car of race.cars) updateCar(car, timeStep);
  }

  if (race.isCameraFollowing) followCar(race.cars[0], elapsed * RACE_SPEED);
  updateSound();
  if (now - race.hudUpdatedAt > 90) {
    race.hudUpdatedAt = now;
    updateHud();
  }
  paint();
  raceFrame = requestAnimationFrame(updateRace);
}

function updateCar(car, timeStep) {
  const { lanes, lapGoal } = race;
  const hasFinished = car.laps >= lapGoal;
  const skillSpeed = currentSample(car, lanes).targetSpeed * car.skill * car.form;
  const wantedSpeed = hasFinished ? 0.5 : skillSpeed; // nach dem Ziel gemütlich ausrollen
  const lapsBefore = car.laps;
  driveCar(car, car.speed < wantedSpeed, timeStep, lanes);

  if (car.laps > lapsBefore) {
    car.form = 1 - Math.random() * FORM_VARIATION;
    if (car.laps >= lapGoal) race.winner ||= car;
  }
}

/** Wo das Auto gezeichnet wird */
function carPose(car, lanes) {
  const sample = currentSample(car, lanes);
  const next = laneSample(lanes, car.side, car.sampleIndex + 1);
  const progress = Math.min(1, car.sampleOffset / sample.stepLength);
  const position = blend(sample.position, 1 - progress, next.position, progress);
  return {
    position: addScaled(position, sample.up, CAR_HEIGHT),
    forward: sample.forward,
    up: sample.up,
  };
}

/** Kamera weich hinter dem Auto herziehen */
function followCar(car, elapsed) {
  const { camera } = state;
  const { position, forward } = carPose(car, race.lanes);
  const moveShare = 1 - Math.exp(-elapsed * 7);
  camera.target = camera.target.map((value, axis) => value + (position[axis] - value) * moveShare);

  // Nur waagerecht mitdrehen, im Looping würde einem sonst schlecht.
  if (Math.hypot(forward[0], forward[1]) > 0.5) {
    const wantedYaw = Math.atan2(-forward[0], -forward[1]) / DEGREES;
    const difference = modulo(wantedYaw - camera.yaw + 180, 360) - 180; // kürzester Weg
    camera.yaw = modulo(camera.yaw + difference * (1 - Math.exp(-elapsed * 3)), 360);
  }
}

/* ---------- Anzeige ---------- */

function raceAnnouncement() {
  const { countdown, winner } = race;
  if (countdown > 1.6) return 'Auf die Plätze';
  if (countdown > 0.8) return 'Fertig';
  if (countdown > 0) return 'Los gleich';
  return winner ? `${winner.name} gewinnt!` : '';
}

function updateHud() {
  const { cars, lapGoal } = race;
  const carInfo = (car, cssClass) => {
    const strength = Math.round(car.skill * 100);
    const lap = Math.min(lapGoal, car.laps + 1);
    const best = car.bestLap ? `, beste ${formatNumber(car.bestLap, 2)} s` : '';
    return `<span class="${cssClass}">${car.name} (Stärke ${strength}): Runde ${lap}/${lapGoal}${best}</span>`;
  };
  const announcement = raceAnnouncement();
  byId('raceHud').innerHTML =
    carInfo(cars[0], 'red-car') +
    carInfo(cars[1], 'yellow-car') +
    (announcement ? `<span class="announcement">${announcement}</span>` : '');
}

/* ---------- Ton ---------- */

/** Der Browser erlaubt Ton nur nach einem Tipp, deshalb entsteht er erst beim Einschalten. */
function setSound(isOn) {
  if (engineSound) {
    engineSound.context.close();
    engineSound = null;
  }
  if (isOn) {
    try {
      const context = new AudioContext();
      const voices = [0, 1].map(() => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = 'sawtooth';
        gain.gain.value = 0;
        oscillator.connect(gain).connect(context.destination);
        oscillator.start();
        return { oscillator, gain };
      });
      engineSound = { context, voices };
    } catch {
      // Kein Ton auf diesem Gerät. Das Rennen läuft auch stumm.
    }
  }
  byId('soundButton').setAttribute('aria-pressed', Boolean(engineSound));
}

function updateSound() {
  if (!engineSound) return;
  race.cars.forEach((car, i) => {
    const { oscillator, gain } = engineSound.voices[i];
    const isSilent = race.countdown > 0;
    oscillator.frequency.value = 60 + car.speed * 130 + i * 9; // leicht verstimmt, damit man beide hört
    gain.gain.value = isSilent ? 0 : 0.02 + car.speed * 0.008;
  });
}

/* ---------- Bedienung ---------- */

function toggleFollowCamera() {
  race.isCameraFollowing = !race.isCameraFollowing;
  byId('followButton').setAttribute('aria-pressed', race.isCameraFollowing);
  const { camera } = state;
  if (race.isCameraFollowing) {
    camera.zoom = Math.max(camera.zoom, Math.min(view.width, view.height) / 750);
    camera.tilt = 38;
  } else {
    state.camera = { ...race.overviewCamera, target: [...race.overviewCamera.target] };
  }
}

function setUpRaceControls() {
  byId('driveButton').onclick = startRace;
  byId('startRaceButton').onclick = startRace;
  byId('restartButton').onclick = startRace;
  byId('endRaceButton').onclick = stopRace;
  byId('followButton').onclick = toggleFollowCamera;
  byId('soundButton').onclick = () => setSound(!engineSound);
  addEventListener('keydown', (event) => {
    if (race && event.key === 'Escape') stopRace();
  });
}
