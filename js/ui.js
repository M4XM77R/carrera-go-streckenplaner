/*
 * Oberfläche rund um den Plan: Kiste, Kacheln, Karten, Knöpfe und Textanzeigen.
 */

const isTypingIn = (element) => /INPUT|TEXTAREA/.test(element.tagName);

/* ---------- Einmalig aufbauen ---------- */

function partIcon(part, side = 1) {
  const path = side < 0 && part.iconDown ? part.iconDown : part.icon;
  const isMirrored = side < 0 && !part.iconDown;
  return `<svg viewBox="0 0 40 40"${part.thinIcon ? ' style="stroke-width:5"' : ''}><path d="${path}"${isMirrored ? ' transform="matrix(-1 0 0 1 40 0)"' : ''}/></svg>`;
}

function directionName(part, side) {
  if (part.isVertical) return side > 0 ? 'nach oben' : 'nach unten';
  return side > 0 ? 'rechts' : 'links';
}

/** Zeile in der Kiste: Wie viele hast du? */
function stockRowHtml(part) {
  const { id, name } = part;
  return `<div class="stock-row">
      ${partIcon(part)}
      <div><strong>${name}</strong><span class="soft" id="note-${id}">${part.note || ''}</span></div>
      <div class="stepper">
        <button data-stock="${id}" data-change="-1" aria-label="${name}: einer weniger">−</button>
        <input id="stock-${id}" data-stock-input="${id}" type="number" min="0" max="${MAX_STOCK}" inputmode="numeric" aria-label="${name}: Anzahl">
        <button data-stock="${id}" data-change="1" aria-label="${name}: einer mehr">+</button>
      </div>
    </div>`;
}

/** Kachel zum Anbauen. Teile mit zwei Richtungen bekommen zwei Knöpfe. */
function createPartTile(part) {
  const { id, name } = part;
  // Kurven zeigen „links“ links. Bei Looping-Teilen kommt „nach oben“ zuerst.
  const twoSides = part.isVertical ? [1, -1] : [-1, 1];
  const sides = hasTwoDirections(part) ? twoSides : [1];
  const buttons = sides.map((side) => {
    const direction = sides.length > 1 ? ` ${directionName(part, side)}` : '';
    return `<button data-add="${id}" data-side="${side}" aria-label="${name}${direction} anbauen">${partIcon(part, side)}</button>`;
  });
  const tile = document.createElement('div');
  tile.className = 'part-tile';
  tile.id = `tile-${id}`;
  tile.innerHTML = `<strong>${name}</strong><span class="remaining" id="remaining-${id}"></span><div>${buttons.join('')}</div>`;
  return tile;
}

const partCountsText = (counts) =>
  Object.entries(counts)
    .map(([id, count]) => countLabel(count, id))
    .join(', ');

/** Füllt einen Bereich mit Karten und meldet, welche angetippt wurde. */
function renderCards(containerId, cards, onSelect) {
  const container = byId(containerId);
  container.innerHTML = cards
    .map(
      ({ name, note, contents }, index) =>
        `<button data-card="${index}">${name}<small>${note}</small><small>${partCountsText(contents)}</small></button>`,
    )
    .join('');
  container.onclick = (event) => {
    const button = event.target.closest('[data-card]');
    if (button && !editor.isBusy) onSelect(cards[button.dataset.card]);
  };
}

function renderStaticLists() {
  byId('stockRows').innerHTML = STOCK_PARTS.map(stockRowHtml).join('');
  byId('otherParts').append(...PARTS.map(createPartTile));
  byId('measureInputs').innerHTML = Object.entries(MEASURE_LABELS)
    .map(
      ([key, label]) =>
        `<label class="field" for="measure-${key}">${label} mm <input id="measure-${key}" data-measure="${key}" type="number" inputmode="numeric" min="0" max="1500"></label>`,
    )
    .join('');
  renderCards('packCards', PACKS, addPack);
  renderCards(
    'stuntCards',
    STUNTS.map((stunt) => ({ ...stunt, contents: usedParts(stunt.pieces) })),
    insertStunt,
  );
  renderCards(
    'fullTrackCards',
    FULL_TRACKS.map(({ name, note, pieces }) => {
      const track = withStartAndCounter(pieces);
      return { name, note, track, contents: usedParts(track) };
    }),
    openFullTrack,
  );
}

/* ---------- Nach jeder Änderung aktualisieren ---------- */

/** Rechnet die Strecke neu durch und bringt die ganze Seite auf den aktuellen Stand. */
function refresh() {
  if (race) stopRace();
  if (editor.selectedIndex >= state.track.length) editor.selectedIndex = -1;
  buildScene();
  if (view.width && !state.camera) fitCamera();

  updateStatusBar();
  updatePartList();
  updateSupportSummary();
  updateButtons();
  updateFocus();
  updateBuildGuide();
  updateShareCode();
  scheduleAnalysis();
  paint();
  saveToBrowser();
}

function updateStatusBar() {
  const { track } = state;
  const { points, rawPoses, raises, conflicts, isClosed, overbentPieces } = scene.layout;
  const end = rawPoses.at(-1);
  const gap = Math.hypot(end.x, end.y, end.z);

  let status = 'Geschlossen';
  if (!track.length) status = 'Leer';
  else if (!isClosed && gap <= CLOSING_TOLERANCE) status = 'Treffen sich, aber verdreht';
  else if (!isClosed) status = `Offen, Lücke ${formatNumber(gap / 10, 0)} cm`;

  // Schräg ins Zimmer gelegt braucht manche Strecke weniger Fläche.
  const straight = footprint(points, 0);
  const diagonal = footprint(points, 45);
  const isStraightSmaller = straight[0] * straight[1] <= diagonal[0] * diagonal[1] * 1.02;
  const [length, width] = isStraightSmaller ? straight : diagonal;
  const height = Math.max(0, ...points.map(({ position }) => position[2]));

  const fact = (value, unit) => `<span><b>${value}</b> ${unit}</span>`;
  const badge = (text, isProblem = true) => `<span class="badge${isProblem ? ' problem' : ''}">${text}</span>`;
  const entries = [
    badge(status, track.length > 0 && !isClosed),
    fact(formatNumber(totalLength(scene.layout.track) / 1000, 2), 'm Strecke'),
    fact(track.length, 'Teile'),
    fact(`${formatNumber(length / 10, 0)} × ${formatNumber(width / 10, 0)}`, 'cm Platz'),
  ];
  const missingCount = countMissingParts(remainingParts(track, state.stock));
  if (missingCount) {
    entries.push(`<button id="missingBadge">${missingCount} ${missingCount > 1 ? 'Teile fehlen' : 'Teil fehlt'}</button>`);
  }
  if (height > 20) entries.push(fact(formatNumber(height / 10, 0), 'cm hoch'));
  if (isBelowFloor(points)) entries.push(badge('Taucht in den Teppich'));
  if (raises.length) entries.push('<span>Brücke automatisch</span>');
  if (overbentPieces.length) {
    const numbers = overbentPieces.slice(0, 3).map((i) => i + 1);
    const more = overbentPieces.length > 3 ? ' und mehr' : '';
    entries.push(badge(`Zu stark gebogen: Teil ${numbers.join(', ')}${more}`));
  }
  if (conflicts.length) {
    entries.push(`<span>${conflicts.length} enge Stelle${conflicts.length > 1 ? 'n' : ''}</span>`);
  }
  if (!fitsRoom(points)) entries.push(badge('Passt nicht in deinen Platz'));
  if (track.length && !track.some(({ type }) => type === 'start')) entries.push(badge('Start-Ziel fehlt'));
  byId('statusBar').innerHTML = entries.join('');
}

/** Schreibt einen Wert ins Feld, außer es wird gerade darin getippt. */
function setInputValue(id, value) {
  const input = byId(id);
  if (document.activeElement !== input) input.value = value;
}

function updatePartList() {
  const { track, stock, measures } = state;
  const remaining = remainingParts(track, stock);

  for (const { id, isVertical } of STOCK_PARTS) {
    const left = remaining[id];
    let text = stock[id] ? 'Alle verbaut' : 'Hast du nicht';
    if (left < 0) text = `${-left} ${left < -1 ? 'fehlen' : 'fehlt'}`;
    else if (left > 0) text = `${left} übrig`;
    const label = byId(`remaining-${id}`);
    label.textContent = text;
    label.classList.toggle('missing', left < 0);
    setInputValue(`stock-${id}`, stock[id]);
    if (id in measures && !isVertical) byId(`note-${id}`).textContent = `${measures[id]} mm`;
  }
  const possibleLoops = Math.max(0, Math.floor(remaining.v90 / LOOP_PARTS_PER_LOOP));
  byId('remaining-loop').textContent = possibleLoops ? `Reicht für ${possibleLoops}` : 'Teile reichen nicht';
  sortTilesByStock();
  for (const key in measures) setInputValue(`measure-${key}`, measures[key]);

  updateNeededParts(remaining);
  byId('sampleHint').hidden = !state.isSample;

  byId('pieceList').innerHTML = track
    .map((piece, i) => `<li><button data-piece="${i}">${pieceName(piece)}</button></li>`)
    .join('');
}

const countMissingParts = (remaining) =>
  Object.values(remaining).reduce((sum, left) => sum + Math.max(0, -left), 0);

/** Teileliste der Strecke: Was ist nötig, was ist da, was fehlt? */
function updateNeededParts(remaining) {
  const { track, stock } = state;
  const used = usedParts(track);
  const missingCount = countMissingParts(remaining);

  byId('neededParts').hidden = !track.length;
  byId('neededPartsRows').innerHTML = STOCK_PARTS.filter(({ id }) => used[id])
    .map(({ id, name }) => {
      const missing = Math.max(0, -remaining[id]);
      const missingCell = missing ? `<td class="missing">${missing}</td>` : '<td>–</td>';
      return `<tr><th scope="row">${name}</th><td>${used[id]}</td><td>${stock[id]}</td>${missingCell}</tr>`;
    })
    .join('');

  let summary = 'Du hast alles, was du dafür brauchst.';
  if (missingCount) summary = `Dir ${missingCount > 1 ? 'fehlen' : 'fehlt'} noch ${missingCount} ${missingCount > 1 ? 'Teile' : 'Teil'}.`;
  else if (!Object.values(remaining).some((left) => left > 0)) summary = 'Alles verbaut. Kiste leer, Ehre voll.';
  byId('stockSummary').textContent = summary;
  byId('stockSummary').classList.toggle('missing', missingCount > 0);
  byId('stockMissingButton').hidden = !missingCount;
  byId('partsText').hidden = true; // gehört zur vorigen Strecke
}

/** Die Teileliste als Text, zum Einkaufen oder Verschicken */
function createPartsText() {
  const used = usedParts(state.track);
  const remaining = remainingParts(state.track, state.stock);
  const needed = STOCK_PARTS.filter(({ id }) => used[id]).map(({ id }) => countLabel(used[id], id));
  const missing = STOCK_PARTS.filter(({ id }) => remaining[id] < 0).map(({ id }) => countLabel(-remaining[id], id));
  const sections = [`Carrera GO Strecke, nötige Teile:\n${needed.join('\n')}`];
  if (missing.length) sections.push(`Davon fehlen mir:\n${missing.join('\n')}`);
  return sections.join('\n\n');
}

async function copyPartsList() {
  const text = createPartsText();
  if (await copyText(text)) {
    showMessage('Teileliste kopiert.');
    return;
  }
  const textarea = byId('partsText');
  textarea.value = text;
  textarea.hidden = false;
  textarea.select();
  showMessage('Kopieren klappt hier nicht automatisch. Der Text ist markiert.');
}

/** Trägt alles in die Kiste ein, was der Strecke laut Liste fehlt. */
function stockMissingParts() {
  if (editor.isBusy) return;
  const remaining = remainingParts(state.track, state.stock);
  applyChange(() => {
    for (const id in remaining) if (remaining[id] < 0) state.stock[id] = validCount(state.stock[id] - remaining[id]);
    state.isSample = false;
  }, 'Liegt jetzt alles in deiner Kiste.');
}

/** Springt vom Hinweis im Plan zur Teileliste. */
function showNeededParts() {
  showTab('build');
  byId('neededParts').scrollIntoView();
}

/** Teile aus der eigenen Kiste stehen vorn, alle anderen darunter. Bauen geht mit beiden. */
function sortTilesByStock() {
  const { stock } = state;
  for (const { id } of PARTS) {
    const isOwned = id === 'loop' ? stock.v90 >= LOOP_PARTS_PER_LOOP : stock[id] > 0;
    const container = byId(isOwned ? 'ownedParts' : 'otherParts');
    const tile = byId(`tile-${id}`);
    if (tile.parentElement === container) continue;
    // An die Stelle aus dem Katalog einsortieren
    const catalogIndex = (element) => PARTS.findIndex((part) => element.id === `tile-${part.id}`);
    const nextTile = [...container.children].find((other) => catalogIndex(other) > catalogIndex(tile));
    container.insertBefore(tile, nextTile || null);
  }
  byId('otherPartsGroup').hidden = !byId('otherParts').children.length;
}

function updateSupportSummary() {
  const { supports } = scene;
  const kinds = Object.entries(countSupportKinds(supports))
    .map(([kind, count]) => `${count} × ${SUPPORT_NAMES[kind]}`)
    .join(', ');
  byId('supportSummary').textContent = supports.length
    ? `Diese Strecke braucht ${supports.length} ${supports.length > 1 ? 'Stützen' : 'Stütze'}: ${kinds}.`
    : 'Gerade liegt alles flach auf dem Boden. Nichts zu stützen, nichts zu drucken.';
  byId('briefText').hidden = true; // gehört zur vorigen Strecke
}

/** Das gewählte Teil, ohne Auswahl das letzte */
const activeIndex = () => (editor.selectedIndex >= 0 ? editor.selectedIndex : state.track.length - 1);

function updateButtons() {
  const { track } = state;
  const { isBusy, selectedIndex, closingVariants } = editor;
  const { isClosed, rawPoses } = scene.layout;
  const isEmpty = !track.length;
  const disable = (id, isDisabled) => (byId(id).disabled = isDisabled);

  disable('undoButton', !undoStack.length);
  disable('redoButton', !redoStack.length);
  disable('removeLastButton', isEmpty);
  disable('clearButton', isEmpty);
  disable('mirrorButton', isEmpty);

  const selectedPiece = track[selectedIndex];
  const canLift = selectedPiece && rawPoses[selectedIndex].isFlat && !isLoopPiece(selectedPiece);
  disable('flipButton', !selectedPiece || !hasTwoDirections(PART_BY_ID[selectedPiece.type]));
  disable('raiseButton', !canLift || selectedPiece.lift >= MAX_LIFT);
  disable('lowerButton', !canLift || selectedPiece.lift <= -MAX_LIFT);

  // Unten im Plan steht immer der nächste sinnvolle Schritt.
  const canClose = !isEmpty && (!isClosed || closingVariants);
  byId('startButton').hidden = !isEmpty;
  byId('closeButton').hidden = !canClose;
  byId('driveButton').hidden = !isClosed;
  byId('driveButton').classList.toggle('primary', !canClose);
  byId('driveButton').textContent = canClose ? 'Rennen' : 'Rennen ansehen';
  byId('closeButton').textContent = closingVariants ? 'Andere Variante' : 'Strecke schließen';
  disable('startButton', isBusy);
  disable('closeButton', isBusy);
  disable('suggestButton', isBusy);
  disable('extendButton', isBusy || !isClosed);
  disable('shoppingButton', isBusy || !isClosed);
  disable('driveButton', isBusy || !isClosed);
  disable('startRaceButton', isBusy || !isClosed);
  for (const id of ['exportBriefButton', 'exportStlButton', 'copyBriefButton', 'photoButton']) disable(id, isEmpty);
  updateViewButton();
}

/** Beschriftet einen Knopf, der nur ein Symbol zeigt. */
function labelIconButton(id, label, isPressed) {
  const button = byId(id);
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-pressed', isPressed);
  button.title = label;
}

const updateViewButton = () =>
  labelIconButton('viewButton', isTopView() ? 'Schräg ansehen' : 'Von oben ansehen', isTopView());

/** Zeigt oben im Plan, woran gerade gearbeitet wird: gewähltes Teil oder Aufbauschritt. */
function updateFocus() {
  const { selectedIndex, buildStep } = editor;
  const { track } = state;
  const selectedPiece = track[selectedIndex];
  const isBuilding = buildStep != null;
  const hasFocus = Boolean(selectedPiece) || isBuilding;

  byId('focusBar').hidden = !hasFocus;
  byId('statusBar').hidden = hasFocus;
  byId('pieceActions').hidden = !selectedPiece;
  byId('mainActions').hidden = Boolean(selectedPiece);
  if (selectedPiece) {
    byId('focusLabel').textContent = `Teil ${selectedIndex + 1}: ${pieceName(selectedPiece)}`;
  } else if (isBuilding) {
    byId('focusLabel').textContent = `Aufbau: ${buildStep} von ${track.length} Teilen`;
  }
  byId('insertHint').textContent = selectedPiece
    ? `Es kommt direkt hinter Teil ${selectedIndex + 1}.`
    : 'Es kommt ans Ende, dort zeigt der gelbe Pfeil hin. Für eine andere Stelle tipp im Plan auf ein Teil.';
}

function endFocus() {
  if (editor.isBusy) return;
  editor.selectedIndex = -1;
  editor.buildStep = null;
  refresh();
}

/** Wechselt zum Nachbarteil. Nach dem letzten kommt wieder das erste. */
const selectNeighbour = (offset) =>
  selectPiece(modulo(editor.selectedIndex + offset, state.track.length));

const updateShareCode = () => setInputValue('shareCode', createShareCode());

function showRoomInputs() {
  byId('roomLength').value = state.room[0];
  byId('roomWidth').value = state.room[1];
}

function renderPlans() {
  const createButton = (text, onclick) =>
    Object.assign(document.createElement('button'), { textContent: text, onclick });
  const rows = savedPlans.map((plan) => {
    const row = document.createElement('div');
    row.className = 'plan';
    // textContent statt innerHTML, weil der Name frei eingegeben wird
    const name = Object.assign(document.createElement('span'), { textContent: plan.name });
    row.append(
      name,
      createButton('Öffnen', () => openPlan(plan)),
      createButton('Löschen', () => deletePlan(plan)),
    );
    return row;
  });
  byId('planList').replaceChildren(...rows);
}

/* ---------- Strecke bauen ---------- */

const keepTrackInView = () => keepInView(scene.outline);

function addPiece(partId, side) {
  if (state.track.length >= MAX_PIECES) {
    showMessage(`Bei ${MAX_PIECES} Teilen ist Schluss. Irgendwo muss ja noch jemand wohnen.`);
    return;
  }
  const wasClosed = scene.layout.isClosed;
  const message = wasClosed ? 'Jetzt ist die Strecke offen. „Strecke schließen“ macht sie wieder rund.' : '';
  applyChange(() => {
    const piece = makePiece(partId, side);
    if (editor.selectedIndex >= 0) state.track.splice(++editor.selectedIndex, 0, piece);
    else state.track.push(piece);
  }, message);
  if (scene.arrow) keepInView(scene.arrow);
}

function removePiece() {
  if (!state.track.length || editor.isBusy) return;
  applyChange(() => {
    state.track.splice(activeIndex(), 1);
    if (editor.selectedIndex >= 0) editor.selectedIndex--;
  });
}

function flipPiece() {
  if (editor.isBusy || editor.selectedIndex < 0) return;
  applyChange(() => {
    const piece = state.track[editor.selectedIndex];
    piece.side *= -1;
    delete piece.order; // umgebaut zählt als neu gebaut
  });
}

function liftPiece(change) {
  const piece = state.track[editor.selectedIndex];
  if (editor.isBusy || !piece) return;
  applyChange(() => {
    piece.lift = clamp(piece.lift + change, -MAX_LIFT, MAX_LIFT);
    delete piece.order;
  }, 'Alles dahinter geht mit. Ein späteres Teil in die andere Richtung bringt die Strecke zurück auf den Boden.');
}

function mirrorTrack() {
  if (editor.isBusy) return;
  applyChange(() => {
    for (const piece of state.track) if (!isQuarterLoop(piece)) piece.side *= -1;
  }, 'Gespiegelt. Aus links wird rechts.');
  keepTrackInView();
}

function clearTrack() {
  if (editor.isBusy) return;
  applyChange(
    () => setTrack([]),
    'Abgebaut, und niemand ist auf ein Teil getreten. Mit „Rückgängig“ ist alles wieder da.',
  );
}

/** Tauscht die ganze Strecke aus. Kopiert sie, damit Vorlagen unverändert bleiben. */
function setTrack(track) {
  state.track = structuredClone(track);
  editor.selectedIndex = -1;
}

/* ---------- Bestand ---------- */

const setStock = (partId, count) =>
  applyChange(() => {
    state.stock[partId] = validCount(count);
    state.isSample = false;
  });

function addPack({ name, contents }) {
  applyChange(() => {
    for (const id in contents) state.stock[id] = validCount(state.stock[id] + contents[id]);
    state.isSample = false;
  }, `„${name}“ liegt jetzt in deiner Kiste.`);
}

function emptyStock() {
  if (editor.isBusy) return;
  applyChange(() => {
    for (const id in state.stock) state.stock[id] = 0;
    state.isSample = false;
  });
}

/* ---------- Rechnen lassen ---------- */

/** Führt eine längere Suche aus und sperrt so lange die Eingaben. */
async function runSolver(message, search) {
  if (editor.isBusy) return;
  editor.isBusy = true;
  editor.buildStep = null;
  showMessage(message);
  refresh();
  await new Promise((resolve) => setTimeout(resolve, 40)); // Meldung erst zeichnen, dann rechnen
  try {
    await search();
  } catch (error) {
    console.error(error);
    showMessage('Da hat es den Planer aus der Kurve getragen. Versuch es noch einmal.');
  }
  editor.isBusy = false;
  refresh();
  keepTrackInView();
}

function insertStunt(stunt) {
  runSolver(`Ich baue „${stunt.name}“ ein …`, () => {
    const { track } = state;
    const poses = trackPoses(track);
    const wasClosed = isClosedTrack(poses);

    const fitted = wasClosed && fitStunt(stunt);
    if (fitted) {
      const purchaseHint = fitted.needsPurchase
        ? ' Ein paar Teile fehlen dir dafür, sie stehen in der Teileliste.'
        : '';
      applyChange(
        () => setTrack(fitted.track),
        `„${stunt.name}“ ist drin und die Strecke bleibt geschlossen.${purchaseHint}`,
      );
      return;
    }

    const insertAt = activeIndex() + 1;
    if (!poses[insertAt].isFlat) {
      showMessage(
        'Hier hängt die Strecke gerade an der Wand. Bring sie erst wieder auf den Boden oder wähl eine flache Stelle.',
      );
      return;
    }
    applyChange(
      () => {
        track.splice(insertAt, 0, ...structuredClone(stunt.pieces));
        if (editor.selectedIndex >= 0) editor.selectedIndex += stunt.pieces.length;
      },
      wasClosed
        ? `„${stunt.name}“ ist drin, aber die Strecke geht dadurch auf. Bau den Rest um oder mach es rückgängig.`
        : `„${stunt.name}“ ist drin.`,
    );
  });
}

function openFullTrack({ name, track }) {
  applyChange(() => setTrack(track), `„${name}“ steht. Was dir fehlt, steht in der Teileliste.`);
  keepTrackInView();
}

/** Schließt die Strecke. Weitere Tipps blättern durch die gefundenen Varianten. */
function closeOrShowNextVariant() {
  runSolver('Ich suche den Weg zurück zum Start …', () => {
    if (!editor.closingVariants) {
      // Erst nur mit eigenen Teilen, dann mit Zukauf. Jeweils zur Not mit bis zu zwei Kreuzungen.
      const attempts = [[false, 0], [false, 2], [true, 0], [true, 2]];
      let variants = [];
      for (const [allowPurchase, extraConflicts] of attempts) {
        variants = findClosings(allowPurchase, extraConflicts);
        if (variants.length) break;
      }
      if (!variants.length) {
        const roomHint = state.room.some(Boolean) ? ' oder gib mehr Platz frei.' : '.';
        showMessage(
          `Von hier finde ich keinen Weg zurück, auch nicht mit Zukauf. Nimm ein, zwei Teile weg${roomHint}`,
        );
        return;
      }
      rememberForUndo();
      editor.closingVariants = variants;
      editor.variantIndex = -1;
    }

    const variants = editor.closingVariants;
    editor.variantIndex = (editor.variantIndex + 1) % variants.length;
    setTrack(variants[editor.variantIndex].track);

    const result = hasMissingParts(remainingParts(state.track, state.stock))
      ? 'Mit deinen Teilen allein geht es nicht auf. So ginge es, die fehlenden Teile stehen in der Teileliste.'
      : 'Geschlossen, nur mit Teilen aus deiner Kiste.';
    const counter = variants.length > 1 ? ` Variante ${editor.variantIndex + 1} von ${variants.length}.` : '';
    showMessage(result + counter);
    if (variants.length < 2) editor.closingVariants = null;
  });
}

function suggestTrack() {
  runSolver('Ich schiebe und stapele Schienen …', async () => {
    const circle = buildCircle(state.stock);
    if (!circle) {
      showMessage('Für eine Runde brauchst du Kurven für 360°, also zum Beispiel 4 × 90° oder 8 × 45°.');
      return;
    }
    if (rateTrack(circle) == null) {
      showMessage('In den Platz passt nicht mal ein Kreis. Der kleinste braucht 46 × 46 cm.');
      return;
    }
    const track = await improveTrack(circle, state.stock, 4000, false);
    rememberForUndo();
    setTrack(track);
    const sum = (counts) => Object.values(counts).reduce((total, count) => total + count, 0);
    showMessage(
      `${sum(usedParts(track))} von ${sum(state.stock)} Teilen verbaut, auf ${formatNumber(floorArea(track), 1)} m². Gefällt nicht? Nochmal tippen, ich bin nicht beleidigt.`,
    );
  });
}

function extendWithLeftovers() {
  runSolver('Ich stopfe die Reste rein …', async () => {
    const track = await improveTrack(state.track, state.stock, 2200, true);
    const added = track.length - state.track.length;
    if (added < 1) {
      showMessage('Mehr passt nicht rein, ohne dass die Strecke aufgeht. Probier „Was lohnt sich dazu?“.');
      return;
    }
    rememberForUndo();
    setTrack(track);
    showMessage(`${added} ${added > 1 ? 'Teile' : 'Teil'} mehr verbaut, die Strecke bleibt geschlossen.`);
  });
}

/** Probiert ein und zwei zusätzliche Standardteile aus und zeigt die drei lohnendsten Zukäufe. */
function suggestPurchases() {
  runSolver('Ich gehe in Gedanken einkaufen …', async () => {
    const baseTrack = await improveTrack(state.track, state.stock, 700, true);
    const baseUsed = usedParts(baseTrack);
    const options = [];
    for (const id of ['c90', 'c45', 's342', 's114']) {
      for (const count of [1, 2]) {
        const stock = { ...state.stock, [id]: Math.max(state.stock[id], baseUsed[id] || 0) + count };
        const track = await improveTrack(baseTrack, stock, 450, true);
        const addedPieces = track.length - baseTrack.length;
        const addedMetres = (totalLength(track) - totalLength(baseTrack)) / 1000;
        if (addedPieces > 0) options.push({ id, count, track, addedPieces, addedMetres });
      }
    }
    // Am meisten verbaute Teile je gekauftem Teil
    options.sort((a, b) => b.addedPieces / b.count - a.addedPieces / a.count || b.addedMetres - a.addedMetres);
    const bestPerPart = options.filter(
      (option, index) => options.findIndex(({ id }) => id === option.id) === index,
    );
    showShoppingTips(bestPerPart.slice(0, 3));
  });
}

function showShoppingTips(tips) {
  const container = byId('shoppingTips');
  if (!tips.length) {
    container.innerHTML =
      '<p>Ein oder zwei Einzelteile bringen dieser Strecke nichts. Lass dir eine neue vorschlagen, oft ist da mehr drin.</p>';
    showMessage('Gute Nachricht für den Geldbeutel.');
    return;
  }
  const rows = tips.map(({ id, count, addedPieces, addedMetres }, index) => {
    const pieces = `${addedPieces} ${addedPieces > 1 ? 'Teile' : 'Teil'} mehr verbaut`;
    const metres = addedMetres.toLocaleString('de-DE', { maximumFractionDigits: 2 });
    return `<div class="plan"><span>${countLabel(count, id)} dazu: ${pieces}, ${metres} m länger</span><button data-tip="${index}">Ansehen</button></div>`;
  });
  container.innerHTML = `<p class="strong">Das bringt deiner Strecke am meisten:</p>${rows.join('')}`;
  container.onclick = (event) => {
    const tip = tips[event.target.dataset.tip];
    if (!tip || editor.isBusy) return;
    applyChange(() => setTrack(tip.track), 'So sähe es aus. Was du noch brauchst, steht in der Teileliste.');
    keepTrackInView();
  };
  showMessage('Die Einkaufstipps stehen unten bei den Ideen.');
}

/* ---------- Gespeicherte Strecken ---------- */

function savePlan(event) {
  event.preventDefault();
  if (!state.track.length) {
    showMessage('Erst bauen, dann speichern.');
    return;
  }
  const input = byId('planName');
  const name = input.value.trim() || `Strecke ${savedPlans.length + 1}`;
  savedPlans.push({ name, track: structuredClone(state.track), measures: { ...state.measures } });
  input.value = '';
  renderPlans();
  saveToBrowser();
  showMessage(`„${name}“ gespeichert.`);
}

function openPlan({ name, track, measures }) {
  if (editor.isBusy) return;
  applyChange(() => {
    Object.assign(state.measures, measures);
    setTrack(track);
  }, `„${name}“ geöffnet. Dein Bestand bleibt, wie er ist.`);
  keepTrackInView();
}

function deletePlan(plan) {
  savedPlans = savedPlans.filter((other) => other !== plan);
  renderPlans();
  saveToBrowser();
  showMessage(`„${plan.name}“ gelöscht.`);
}

function loadShareCode() {
  if (editor.isBusy) return;
  const loaded = readShareCode(byId('shareCode').value);
  if (!loaded) {
    showMessage('Der Code ist unvollständig. Kopier ihn noch einmal komplett.');
    return;
  }
  applyChange(() => {
    state = { ...loaded, camera: state.camera };
    editor.selectedIndex = -1;
  }, 'Strecke geladen.');
  showRoomInputs();
  keepTrackInView();
}

/* ---------- Bedienung verbinden ---------- */

function setUpToolbar() {
  const actions = {
    closeButton: closeOrShowNextVariant,
    undoButton: undo,
    redoButton: redo,
    raiseButton: () => liftPiece(LIFT_STEP),
    lowerButton: () => liftPiece(-LIFT_STEP),
    flipButton: flipPiece,
    removeButton: removePiece,
    removeLastButton: () => {
      editor.selectedIndex = -1;
      removePiece();
    },
    previousPieceButton: () => selectNeighbour(-1),
    nextPieceButton: () => selectNeighbour(1),
    endFocusButton: endFocus,
    goToBuildButton: () => showTab('build'),
    startButton: suggestTrack,
    mirrorButton: mirrorTrack,
    clearButton: clearTrack,
    emptyStockButton: emptyStock,
    suggestButton: suggestTrack,
    extendButton: extendWithLeftovers,
    shoppingButton: suggestPurchases,
    exportBriefButton: () => saveFile('carrera-stuetzen-auftrag.md', createSupportBrief()),
    exportStlButton: () => saveFile('carrera-strecke.stl', createStl()),
    loadCodeButton: loadShareCode,
  };
  for (const id in actions) byId(id).onclick = actions[id];

  byId('fitButton').onclick = () => {
    fitCamera();
    paint();
    saveToBrowser();
  };
  byId('viewButton').onclick = () => {
    state.camera.tilt = isTopView() ? DEFAULT_TILT : MAX_TILT;
    updateViewButton();
    paint();
    saveToBrowser();
  };
  byId('supportNumbersButton').onclick = (event) => {
    editor.showSupportNumbers = !editor.showSupportNumbers;
    const isOn = editor.showSupportNumbers;
    event.target.setAttribute('aria-pressed', isOn);
    const count = scene.supports.length;
    if (!isOn) showMessage('');
    else if (count) showMessage(`${count} Stützstellen, nummeriert wie im Export.`);
    else showMessage('Hier muss nichts gestützt werden.');
    paint();
  };
  byId('photoButton').onclick = async () => {
    const photo = await renderPhoto();
    if (photo) saveFile('carrera-strecke.png', photo);
    else showMessage('Für das Foto reicht der Speicher nicht. Ein Screenshot tut es auch.');
  };
  byId('copyBriefButton').onclick = async () => {
    if (await copyText(createSupportBrief())) {
      showMessage('Auftrag kopiert. Jetzt in einen Claude-Chat einfügen.');
    } else {
      showBriefAsText('Kopieren klappt hier nicht automatisch. Der Text ist markiert.');
    }
  };
  byId('statusBar').onclick = (event) => {
    if (event.target.id === 'missingBadge') showNeededParts();
  };
  byId('copyPartsButton').onclick = copyPartsList;
  byId('stockMissingButton').onclick = stockMissingParts;
  byId('copyCodeButton').onclick = async () => {
    const codeField = byId('shareCode');
    if (await copyText(codeField.value)) {
      showMessage('Code kopiert.');
    } else {
      codeField.select();
      showMessage('Kopieren klappt hier nicht automatisch. Der Code ist markiert, kopier ihn von Hand.');
    }
  };
}

function setUpForms() {
  for (const id of ['ownedParts', 'otherParts']) {
    byId(id).onclick = (event) => {
      const button = event.target.closest('[data-add]');
      if (button && !editor.isBusy) addPiece(button.dataset.add, Number(button.dataset.side));
    };
  }

  const stockRows = byId('stockRows');
  stockRows.onclick = (event) => {
    const button = event.target.closest('[data-stock]');
    if (!button || editor.isBusy) return;
    const { stock, change } = button.dataset;
    setStock(stock, state.stock[stock] + Number(change));
  };
  stockRows.onchange = (event) => {
    const partId = event.target.dataset.stockInput;
    if (!partId) return;
    if (!editor.isBusy) setStock(partId, event.target.value);
    event.target.value = state.stock[partId];
  };
  stockRows.addEventListener('focusin', (event) => {
    if (event.target.dataset.stockInput) event.target.select();
  });

  byId('measureInputs').onchange = (event) => {
    const key = event.target.dataset.measure;
    if (!editor.isBusy) applyChange(() => (state.measures[key] = validMeasure(key, event.target.value)));
    event.target.value = state.measures[key];
  };
  ['roomLength', 'roomWidth'].forEach((id, index) => {
    byId(id).oninput = (event) => {
      state.room[index] = validRoomSize(event.target.value);
      editor.closingVariants = null; // wurden für den alten Platz gesucht
      refresh();
    };
  });
  byId('pieceList').onclick = (event) => {
    const index = event.target.dataset.piece;
    if (index != null) selectPiece(Number(index));
  };
  byId('saveForm').onsubmit = savePlan;
}

function setUpShortcuts() {
  addEventListener('keydown', (event) => {
    if (isTypingIn(event.target) || editor.isBusy || race) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      removePiece();
    } else if (event.key === 'Escape') {
      endFocus();
    }
  });
}
