/*
 * Bereiche wechseln (Kiste, Bauen, Ideen, Rennen, Mehr) und den Plan groß zeigen.
 */
const tabButtons = [...document.querySelectorAll('[data-tab]')];

function showTab(name) {
  for (const button of tabButtons) {
    const isActive = button.dataset.tab === name;
    button.setAttribute('aria-selected', isActive);
    button.tabIndex = isActive ? 0 : -1;
    byId(`panel-${button.dataset.tab}`).hidden = !isActive;
  }
  byId('panels').scrollTop = 0;
  setPlanExpanded(false);
}

/** Kamera vor dem Vergrößern, damit Verkleinern dieselbe Ansicht zurückbringt */
let cameraBeforeExpanding = null;

/** Blendet das Bedienfeld aus, damit der Plan auf kleinen Bildschirmen mehr Platz hat. */
function setPlanExpanded(isExpanded) {
  if (byId('app').classList.contains('plan-expanded') === isExpanded) return;
  const showedWholeTrack = isWholeTrackVisible();
  if (isExpanded) cameraBeforeExpanding = { ...state.camera, target: [...state.camera.target] };

  byId('app').classList.toggle('plan-expanded', isExpanded);
  labelIconButton('expandButton', isExpanded ? 'Bedienfeld zeigen' : 'Plan groß anzeigen', isExpanded);
  resizeCanvas();

  // War nur ein Ausschnitt zu sehen, bleibt es dabei.
  if (!showedWholeTrack) return;
  if (isExpanded) return fitCamera();
  // Blickwinkel behalten, falls inzwischen gedreht wurde
  const { yaw, tilt } = state.camera;
  state.camera = { ...cameraBeforeExpanding, yaw, tilt };
  updateProjection();
  paint();
  saveToBrowser();
}

function setUpTabs() {
  const tabBar = byId('tabBar');
  tabBar.onclick = (event) => {
    const button = event.target.closest('[data-tab]');
    if (!button) return;
    if (race) stopRace();
    showTab(button.dataset.tab);
  };
  // Pfeiltasten wechseln den Bereich, wie man es von Reitern kennt.
  tabBar.onkeydown = (event) => {
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!direction) return;
    const index = tabButtons.indexOf(document.activeElement);
    const next = tabButtons[modulo(index + direction, tabButtons.length)];
    showTab(next.dataset.tab);
    next.focus();
  };
  byId('expandButton').onclick = () =>
    setPlanExpanded(!byId('app').classList.contains('plan-expanded'));
}
