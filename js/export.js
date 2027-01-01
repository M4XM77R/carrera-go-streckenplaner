/*
 * Export: Auftrag für Claude (Markdown mit JSON), 3D-Modell (STL) und das Speichern von Dateien.
 */
const round = (value, factor = 1) => Math.round(value * factor) / factor;
const roundVector = (vector, factor) => vector.map((value) => round(value, factor));

/** Ein Teil im JSON-Abschnitt. Die Schlüssel sind deutsch, weil der ganze Auftrag es ist. */
function describePieceForExport(piece, index) {
  const { poses } = scene.layout;
  return {
    nr: index + 1,
    art: pieceName(piece),
    von: roundVector(poses[index].position),
    nach: roundVector(poses[index + 1].position),
    richtung: roundVector(poses[index].forward, 1000),
    normale: roundVector(poses[index].up, 1000),
    laenge: Math.round(pieceLength(piece)),
  };
}

function describeSupportForExport({ label, kind, pieceIndex, pose, feet, piecesBelow, clearance }) {
  const { position, forward, up } = pose;
  const description = {
    nr: label,
    art: SUPPORT_NAMES[kind],
    an_teil: pieceIndex + 1,
    punkt: roundVector(position),
    hoehe: Math.round(position[2]),
    fahrtrichtung: roundVector(forward, 1000),
    normale: roundVector(up, 1000),
  };
  if (feet) {
    description.laengsneigung_grad = round(Math.asin(clamp(forward[2], -1, 1)) / DEGREES, 10);
    description.fuesse_xy = feet.map((foot) => roundVector(foot));
  }
  if (kind === 'portal') {
    description.darunter_teile = piecesBelow.map((index) => index + 1);
    description.abstand_zur_unteren_schiene = Math.round(clearance);
  }
  if (kind === 'wedge') {
    description.querneigung_grad = round(Math.acos(Math.min(1, up[2])) / DEGREES, 10);
    description.hinweis = 'Neigung ist nur geschätzt, echte Steilkurve messen';
  }
  return description;
}

/** Der komplette Auftrag, mit dem Claude Stützen entwerfen kann */
function createSupportBrief() {
  const { layout, supports } = scene;
  const needs = Object.entries(countSupportKinds(supports))
    .map(([kind, count]) => `- ${count} × ${SUPPORT_NAMES[kind]}`)
    .join('\n');
  const toJsonLines = (items) => items.map((item) => JSON.stringify(item)).join(',\n');

  return `# Stützen für meine Carrera-GO-Strecke

Bitte entwirf mir druckbare 3D-Stützen für diese Autorennbahn (Maßstab 1:43). Die Strecke ist ${layout.isClosed ? 'geschlossen' : 'noch offen'}, hat ${layout.track.length} Teile und ist ${round(totalLength(layout.track) / 1000, 10)} m lang.

## Was ich brauche
${needs || '- Nach der Planung hängt nichts in der Luft.'}

Jede Stelle steht unten unter "stuetzen", mit Nummer wie im Streckenplaner.

## Frag mich zuerst
1. Breite, Dicke und Unterseite der Schiene, und wie Stützen einrasten (Foto oder Messschieber-Maße).
2. Bauraum des Druckers und Material.
3. Ob an der Wand geschraubt oder geklebt werden darf oder ob ein freistehender Rahmen nötig ist.

## So sind die Daten zu lesen
- Alles in Millimetern. x und y liegen in der Bodenebene, z zeigt nach oben, z = 0 ist der Boden.
- "punkt" liegt mittig auf der Unterseite der Schiene. "normale" zeigt zur Fahrbahn, also gehört die Stütze auf die Gegenseite.
- "fahrtrichtung" ist die Längsachse der Schiene. Die Auflage muss quer dazu stehen.
- Die Schiene ist ${TRACK_WIDTH} mm breit. Die Schienendicke ist NICHT eingerechnet.
- "Pfeiler": zwei Füße unter der Schiene, Oberseite passend zur Längsneigung.
- "Portal über Fahrbahn": darunter verläuft eine andere Schiene. Die Füße stehen neben ihr, "fuesse_xy" ist ein Vorschlag. Gibt es dort weniger als zwei Füße, ist eine Auslegerstütze nötig.
- "Wandhalter", "Looping-Halter" und "Überkopf-Halter" greifen von der Rückseite und müssen auch Zug aushalten, nicht nur Gewicht.

## Regeln für die Konstruktion
- Kein Teil darf in die Fahrbahn ragen. Über jeder Fahrbahn etwa 60 mm frei lassen und die Fahrzeughöhe bei mir nachfragen.
- Gleiche Höhen zu einem Modell zusammenfassen und die Stückzahl nennen. Ein parametrisches Modell ist ideal.
- Breiter Fuß gegen Kippen. Zuerst einen kleinen Passtest für den Schienenclip drucken lassen.
- Liefere STL oder 3MF und eine Liste, welche Stütze an welche Nummer gehört.

## Annahmen im Plan
- Looping-Radius ${state.measures.v90} mm und seitlicher Versatz ${state.measures.loop} mm sind Einstellwerte, bitte vor dem Druck bestätigen lassen.
- Brücken haben ${BRIDGE_CLEARANCE} mm Abstand von Schiene zu Schiene.
- Rampen sind mit höchstens ${RAMP_STYLES[0].maxSlope * 100} % Steigung und ${RAMP_STYLES[0].minRadius / 1000} m Biegeradius geplant, bei Platznot auch steiler. Das sind Schätzwerte.${
    layout.overbentPieces.length
      ? `\n- ACHTUNG: Diese Teile sind im Plan zu stark gebogen: ${layout.overbentPieces.map((i) => i + 1).join(', ')}. Weis mich darauf hin, bevor du Stützen dafür entwirfst.`
      : ''
  }
- Die Stützenstellen folgen festen Regeln (Schienenstöße und Mitte langer Teile). Statik und Fliehkraft sind nicht berechnet.

## Daten
\`\`\`json
{"einheit":"mm","schienenbreite":${TRACK_WIDTH},
"stuetzen":[
${toJsonLines(supports.map(describeSupportForExport))}
],
"teile":[
${toJsonLines(state.track.map(describePieceForExport))}
]}
\`\`\`
`;
}

/** Strecke als 2 mm dickes Band im binären STL-Format */
function createStl() {
  const thickness = 2;
  const triangles = [];
  const addQuad = (a, b, c, d) => triangles.push([a, b, c], [a, c, d]);
  for (const { middle, corners: bottom } of scene.segments) {
    const top = bottom.map((corner) => addScaled(corner, middle.up, thickness));
    addQuad(top[0], top[1], top[2], top[3]);
    addQuad(bottom[3], bottom[2], bottom[1], bottom[0]);
    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      addQuad(bottom[i], bottom[next], top[next], top[i]);
    }
  }

  // Aufbau: 80 Byte Kopf, Anzahl als uint32, dann je Dreieck 50 Byte
  // (Normale und 3 Ecken zu je 3 float32, dazu 2 Byte ohne Inhalt).
  const headerSize = 84;
  const triangleSize = 50;
  const buffer = new ArrayBuffer(headerSize + triangles.length * triangleSize);
  const data = new DataView(buffer);
  data.setUint32(80, triangles.length, true);
  triangles.forEach(([a, b, c], index) => {
    const normal = normalize(crossProduct(subtract(b, a), subtract(c, a)));
    let offset = headerSize + index * triangleSize;
    for (const value of [normal, a, b, c].flat()) {
      data.setFloat32(offset, value, true);
      offset += 4;
    }
  });
  return buffer;
}

/* ---------- Dateien speichern ----------
 * Als normale Webseite reicht ein Download-Link. Läuft die App als Artefakt in claude.ai,
 * sind solche Links gesperrt. Dort übernimmt die Schnittstelle window.claude.
 */
let claudeDownloads = null;
window.claude
  ?.use?.('downloads')
  .then((downloads) => (claudeDownloads = downloads))
  .catch(() => {});

/** Zeigt den Auftrag als Text, wenn Speichern oder Kopieren nicht klappt. */
function showBriefAsText(message) {
  const textarea = byId('briefText');
  textarea.value = createSupportBrief();
  textarea.hidden = false;
  textarea.focus({ preventScroll: true });
  textarea.select();
  showMessage(message);
}

function downloadViaLink(filename, data) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

async function saveFile(filename, data) {
  const isPhoto = filename.endsWith('.png');
  const reportFailure = () =>
    isPhoto
      ? showMessage('Das Foto lässt sich in dieser Ansicht nicht speichern. Ein Screenshot tut es auch.')
      : showBriefAsText('Speichern klappt hier nicht. Der Auftrag steht im Textfeld zum Kopieren.');

  if (!window.claude?.use) {
    downloadViaLink(filename, data);
  } else if (!claudeDownloads) {
    return reportFailure();
  } else {
    try {
      await claudeDownloads.save({ filename, data });
    } catch (error) {
      if (error?.code === 'declined') return showMessage('Nicht gespeichert.');
      if (error?.code === 'rate_limited') {
        return showMessage('Da ist noch eine Abfrage offen. Kurz warten, dann noch einmal.');
      }
      return reportFailure();
    }
  }
  showMessage(`„${filename}“ gespeichert.`);
}

/** Kopiert Text. false, wenn der Browser es nicht erlaubt. */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
