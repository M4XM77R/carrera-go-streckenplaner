/*
 * Start der App. Wird als letztes Skript geladen.
 */
function startApp(restored) {
  loadFromBrowser();
  if (restored) {
    loadPacked(restored);
    byId('planName').value = restored.planName || '';
  }

  showRoomInputs();
  renderPlans();
  updateCarpetColor();
  refresh();
  resizeCanvas();
  // Beim ersten Besuch zuerst die Kiste füllen, danach geht es gleich ans Bauen.
  showTab(state.isSample ? 'stock' : 'build');

  new ResizeObserver(resizeCanvas).observe(canvas);
  new MutationObserver(updateCarpetColor).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', updateCarpetColor);
}

renderStaticLists();
setUpToolbar();
setUpForms();
setUpTabs();
setUpShortcuts();
setUpGestures();
setUpBuildGuide();
setUpRaceControls();

// Als Artefakt in claude.ai reicht „hot“ den Stand über Aktualisierungen der Seite weiter.
// Auf einer normalen Webseite gibt es das nicht, dann startet die App direkt.
const hotReload = window.claude?.hot;
hotReload?.snapshot?.(() => ({ ...packAll(), planName: byId('planName').value }));
if (hotReload?.ready) hotReload.ready(startApp);
else startApp();
