/*
 * Aufbau Schritt für Schritt: blendet die Strecke Teil für Teil ein.
 */
function updateBuildGuide() {
  const count = state.track.length;
  const { buildStep } = editor;
  const slider = byId('buildSlider');
  slider.max = count;
  slider.value = buildStep ?? count;
  slider.disabled = !count;
  byId('nextStepButton').disabled = !count;
  byId('previousStepButton').disabled = !count || buildStep === 0;
  byId('wholeTrackButton').disabled = buildStep == null;
  byId('buildText').textContent = describeBuildStep();
}

function describeBuildStep() {
  const { buildStep } = editor;
  if (buildStep == null) return 'Geh die Strecke Teil für Teil durch. Der Plan zeigt, was schon liegt.';
  if (buildStep === 0) return 'Leerer Boden. Los geht es mit dem ersten Teil.';
  const pieceIndex = buildStep - 1;
  const labels = scene.supports
    .filter((support) => support.pieceIndex === pieceIndex)
    .map((support) => support.label);
  const supportHint = labels.length
    ? ` ${labels.length > 1 ? 'Stützen' : 'Stütze'} ${labels.join(', ')} ${labels.length > 1 ? 'gehören' : 'gehört'} darunter oder dahinter.`
    : '';
  return `${buildStep} von ${state.track.length}: ${pieceName(scene.layout.track[pieceIndex])}.${supportHint}`;
}

/** step = Anzahl sichtbarer Teile, null = ganze Strecke */
function setBuildStep(step) {
  if (editor.isBusy || race) return;
  editor.buildStep = step == null ? null : clamp(step, 0, state.track.length);
  editor.selectedIndex = -1;
  updateBuildGuide();
  paint();
}

function setUpBuildGuide() {
  const shownPieces = () => editor.buildStep ?? state.track.length;
  byId('buildSlider').oninput = (event) => setBuildStep(Number(event.target.value));
  byId('previousStepButton').onclick = () => setBuildStep(shownPieces() - 1);
  // Nach dem letzten Teil geht es wieder von vorn los.
  byId('nextStepButton').onclick = () =>
    setBuildStep(shownPieces() >= state.track.length ? 1 : shownPieces() + 1);
  byId('wholeTrackButton').onclick = () => setBuildStep(null);
}
