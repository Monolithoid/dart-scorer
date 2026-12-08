import { HANDLES, moveLandmark, outlineProjection } from "./adjust";
import { calibrate, LANDMARKS } from "./calibration";
import { captureFileName, captureRecord } from "./capture";
import { drawBoard } from "./drawn-board";
import { gamePanel, type GamePanel } from "./games/panel";
import { drawGrid, drawHandles } from "./grid";
import { applyHomography, type Point } from "./homography";
import { LiveCheck, locate, locateAt, type LiveState } from "./live-check";
import { canvasPoint, showLoupe } from "./loupe";
import { realign, rimOf, type Realignment } from "./realign";
import { rectify, samplingMap } from "./rectify";
import { llmReading, type LlmReading } from "./llm-reading";
import type { Shot } from "./recorder";
import { loadCalibration, saveCalibration, type SavedCalibration } from "./storage";
import { startTabs, type Tab } from "./tabs";
import { VIEW_SIZE, viewToBoard } from "./view";
import { viewpointOf, type Viewpoint } from "./viewpoint";

/** Delay between two refreshes of the rectified view. */
const REFRESH_MS = 100;
/** Pause between two live checks of the calibration. */
const LIVE_MS = 700;
/** Longer while the board is lost: those searches freeze a phone for a while. */
const LOST_MS = 2000;
/** Pause between two checks during a game, leaving time to the detection. */
const GAME_MS = 2000;
const GAME_LOST = "Board not found: open the Camera tab and tap its bull.";
const LIVE_MESSAGES: Record<LiveState, string> = {
  ok: "OK: the calibration fits the board.",
  checking: "Checking the calibration…",
  moved: "The camera moved: calibration realigned.",
  poor: "Not OK: the outline does not fit well. Drag its yellow points, or calibrate again.",
  lost: "Not OK: board lost. Tap its bull on the camera image, or go back to where you calibrated.",
};
/** Distance within which a press grabs a calibration point, in screen pixels. */
const GRAB_PX = 32;

function element<T extends HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

const statusLine = element<HTMLParagraphElement>("#status");
const startButton = element<HTMLButtonElement>("#start");
const calibrateButton = element<HTMLButtonElement>("#calibrate");
const realignButton = element<HTMLButtonElement>("#realign");
const undoRealignButton = element<HTMLButtonElement>("#undo-realign");
const undoButton = element<HTMLButtonElement>("#undo");
const cancelButton = element<HTMLButtonElement>("#cancel");
const captureButton = element<HTMLButtonElement>("#capture");
const noteInput = element<HTMLInputElement>("#note");
const liveBox = element<HTMLInputElement>("#live");
const liveLine = element<HTMLParagraphElement>("#live-state");
const cameraSection = element<HTMLElement>("#tab-camera");
const gameSection = element<HTMLElement>("#tab-game");
const gameRealignButton = element<HTMLButtonElement>("#game-realign");
const gameNote = element<HTMLParagraphElement>("#game-realign-state");
const cameraSelect = element<HTMLSelectElement>("#camera");
const cameraCanvas = element<HTMLCanvasElement>("#frame");
const viewCanvas = element<HTMLCanvasElement>("#view");
const previewCanvas = element<HTMLCanvasElement>("#preview");
const loupeCanvas = element<HTMLCanvasElement>("#loupe");
const cameraOffNote = element<HTMLParagraphElement>("#camera-off");
const cameraTab = element<HTMLAnchorElement>('nav [data-tab="camera"]');
const gameTab = element<HTMLAnchorElement>('nav [data-tab="game"]');

const cameraContext = cameraCanvas.getContext("2d", { willReadFrequently: true })!;
const viewContext = viewCanvas.getContext("2d")!;
viewCanvas.width = viewCanvas.height = VIEW_SIZE;
const previewContext = previewCanvas.getContext("2d")!;
previewCanvas.width = previewCanvas.height = VIEW_SIZE;

const video = document.createElement("video");
video.muted = true;
video.playsInline = true;

/** Points clicked so far on the still frame; null when not picking points. */
let clicks: Point[] | null = null;
/** Still frame being clicked on. */
let still: ImageData | null = null;
/**
 * Calibration point being dragged on the preview. The offset from the pointer
 * to the point is kept, so that grabbing it does not move it.
 */
let adjusting: {
  index: number;
  offset: Point;
  pointer: number;
  /** Calibration clicks if the pointer is released here. */
  clicks: Point[];
} | null = null;
/** Current calibration, and the sampling map computed from it. */
let calibration: SavedCalibration | null = null;
let map: Float32Array | null = null;
/** Where the camera is according to the calibration, for dart detection. */
let viewpoint: Viewpoint | null = null;
const liveCheck = new LiveCheck();
/** What the last live check found; null before the first one. */
let liveState: LiveState | null = null;
let nextLiveCheck = 0;
/** The calibration the last realignment replaced, until it can no longer apply. */
let beforeRealign: SavedCalibration | null = null;
const viewPixels = viewContext.createImageData(VIEW_SIZE, VIEW_SIZE);
/** Bumped by every camera stop; a start still pending from before is dropped. */
let generation = 0;
/** Whether the camera is running or being started. */
let cameraOn = false;
/** Whether frames of the running camera are available. */
let frameReady = false;
// `var`: drawView reads them while they are being created.
var opinion: LlmReading | undefined;
var game: GamePanel | undefined = gamePanel(
  viewCanvas,
  loupeCanvas,
  drawView,
  shoot,
  () => frameReady && map !== null,
  () => viewJpeg(),
);

/**
 * What was seen on the board no longer fits the view.
 * @param realigned whether the calibration only followed a move of the camera.
 */
function viewChanged(realigned = false): void {
  viewpoint = calibration
    ? viewpointOf(calibrate(calibration.clicks), calibration.width, calibration.height)
    : null;
  liveCheck.reset();
  liveState = null;
  if (realigned) game?.cameraRealigned();
  else game?.restartDetection();
  opinion?.clear();
}

async function startCamera(deviceId?: string): Promise<void> {
  if (!navigator.mediaDevices) {
    statusLine.textContent = "The camera needs HTTPS (or localhost).";
    return;
  }
  stopCamera();
  const start = generation;
  setCameraOn(true);
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        // On a phone or a tablet, the rear camera unless one was chosen.
        facingMode: deviceId ? undefined : { ideal: "environment" },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
    });
    if (start !== generation) {
      stopTracks(stream);
      return;
    }
    video.srcObject = stream;
    await video.play();
    await listCameras();
    // Stopped while the camera was starting.
    if (start !== generation) return;
  } catch (error) {
    if (start !== generation) return;
    stopCamera();
    // The chosen camera may be gone: the next start takes the default one.
    cameraSelect.selectedIndex = -1;
    statusLine.textContent = `Camera unavailable: ${(error as Error).message}`;
    return;
  }
  setUpFrame();
}

/** Adapts to the size of the camera frames and restores a matching calibration. */
function setUpFrame(): void {
  endPicking();
  const { videoWidth: width, videoHeight: height } = video;
  cameraCanvas.width = width;
  cameraCanvas.height = height;
  // Keeps the whole frame on screen, so that every point can be clicked; on a
  // low screen, such as a phone held sideways, it may take most of the height.
  const room = "max(100vh - 21rem, min(80vh, 20rem))";
  cameraCanvas.style.maxWidth = `min(100%, calc(${room} * ${width / height}))`;
  gameNote.textContent = "";

  calibration = map = beforeRealign = null;
  const saved = loadCalibration(videoTrack().label, width, height);
  if (saved) {
    try {
      map = samplingMap(calibrate(saved.clicks));
      calibration = saved;
    } catch {
      // Unusable saved points: calibrate again.
    }
  }
  frameReady = true;
  viewChanged();
  updateControls();
  statusLine.textContent = map
    ? "Calibration restored. Check the grid; drag its yellow points to adjust it."
    : "Press “Calibrate” when the whole board is visible.";
}

function videoTrack(): MediaStreamTrack {
  return (video.srcObject as MediaStream).getVideoTracks()[0];
}

function stopTracks(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

function setCameraOn(on: boolean): void {
  cameraOn = on;
  startButton.textContent = on ? "Stop camera" : "Start camera";
}

/** Releases the camera, so that other applications can use it. */
function stopCamera(): void {
  generation++;
  setCameraOn(false);
  stopTracks(video.srcObject as MediaStream | null);
  video.srcObject = null;
  frameReady = false;
  calibration = map = beforeRealign = null;
  viewChanged();
  endPicking();
}

function endPicking(): void {
  adjusting = null;
  clicks = still = null;
  loupeCanvas.hidden = true;
  updateControls();
}

/** Enables the buttons that make sense in the current state. */
function updateControls(): void {
  const picked = clicks !== null;
  const ready = frameReady && !picked && calibration !== null;
  calibrateButton.disabled = !frameReady;
  // The frame is touched to pick points; otherwise a finger may scroll over it.
  cameraCanvas.style.touchAction = picked ? "none" : "pan-x pan-y";
  undoButton.disabled = !clicks?.length;
  cancelButton.disabled = !picked;
  captureButton.disabled = !ready;
  realignButton.disabled = !ready;
  undoRealignButton.disabled = !ready || beforeRealign === null;
}

async function listCameras(): Promise<void> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  if (!video.srcObject) return;
  cameraSelect.replaceChildren(
    ...devices
      .filter((device) => device.kind === "videoinput")
      .map((device, i) => new Option(device.label || `Camera ${i + 1}`, device.deviceId)),
  );
  cameraSelect.value = videoTrack().getSettings().deviceId ?? "";
  cameraSelect.hidden = false;
}

/** The frame the camera shows now. */
function currentFrame(): ImageData {
  cameraContext.drawImage(video, 0, 0);
  return cameraContext.getImageData(0, 0, cameraCanvas.width, cameraCanvas.height);
}

/** Freezes the current frame to click points on it. */
function startPicking(): void {
  still = currentFrame();
  adjusting = null;
  clicks = [];
  showPickingStep();
  // The instructions and the whole frame on screen, ready to be clicked.
  cameraCanvas.hidden = false;
  statusLine.scrollIntoView();
}

function showPickingStep(): void {
  cameraContext.putImageData(still!, 0, 0);
  cameraContext.fillStyle = "#00e5ff";
  for (const { x, y } of clicks!) {
    cameraContext.beginPath();
    cameraContext.arc(x, y, cameraCanvas.width / 300, 0, 2 * Math.PI);
    cameraContext.fill();
  }
  updateControls();
  const step = clicks!.length;
  statusLine.textContent =
    `Point ${step + 1} of ${LANDMARKS.length}: click where the wire ` +
    `between ${LANDMARKS[step].label} meets the outer edge of the double ring.`;
}

function addPoint(point: Point): void {
  clicks!.push(point);
  if (clicks!.length < LANDMARKS.length) showPickingStep();
  else finishCalibration();
}

function finishCalibration(): void {
  try {
    map = samplingMap(calibrate(clicks!));
  } catch (error) {
    clicks = [];
    showPickingStep();
    statusLine.textContent = `${(error as Error).message}. Start again from point 1.`;
    return;
  }
  beforeRealign = null;
  calibration = {
    camera: videoTrack().label,
    width: cameraCanvas.width,
    height: cameraCanvas.height,
    clicks: clicks!,
    home: clicks!,
    rim: rimOf(still!, clicks!) ?? undefined,
  };
  saveCalibration(calibration);
  viewChanged();
  endPicking();
  statusLine.textContent = "Calibrated. Check the grid; drag its yellow points to adjust it.";
}

/** Moves the dragged calibration point to follow the pointer. */
function adjust(event: PointerEvent): void {
  const { x, y } = canvasPoint(previewCanvas, event);
  const { index, offset } = adjusting!;
  const target = { x: x + offset.x, y: y + offset.y };
  try {
    adjusting!.clicks = moveLandmark(calibration!.clicks, index, target);
  } catch {
    // Not a possible view of the board: the point stays where it last was.
  }
  drawPreview();
  showLoupe(loupeCanvas, previewCanvas, event, target);
}

function finishAdjusting(): void {
  const { clicks: moved } = adjusting!;
  cancelAdjusting();
  map = samplingMap(calibrate(moved));
  // The former numbers still serve if they are now partly out of view.
  const rim = rimOf(currentFrame(), moved) ?? calibration!.rim;
  beforeRealign = null;
  // Adjusted where it was made, not after the camera has been moved.
  const atHome = JSON.stringify(calibration!.clicks) === JSON.stringify(calibration!.home);
  calibration = { ...calibration!, clicks: moved, rim, ...(atHome ? { home: moved } : {}) };
  saveCalibration(calibration);
  viewChanged();
  updateControls();
  statusLine.textContent = "Calibration adjusted. Check that the grid matches the board.";
}

/**
 * Moves the calibration to where the board now is, if the camera has moved a
 * little. Returns what the player should know, if anything.
 */
function realignCalibration(): string {
  if (!calibration || !frameReady || clicks || adjusting) return "";
  if (!calibration.rim) {
    return "No realignment: it needs a calibration made with the numbers around the board in view.";
  }
  const frame = currentFrame();
  const found = realign(frame, calibration.clicks, calibration.rim);
  if (!found) {
    return "Board hidden or moved too far: check the grid, and calibrate again if it is off.";
  }
  if (!found.better) return "";
  beforeRealign = calibration;
  applyRealignment(frame, found);
  return `Calibration realigned by ${found.shiftMm.toFixed(1)} mm: check the grid.`;
}

/** Replaces the calibration by the one found in `frame`. */
function applyRealignment(frame: ImageData, found: Realignment): void {
  calibration = { ...calibration!, clicks: found.clicks };
  saveCalibration(calibration);
  map = samplingMap(calibrate(found.clicks));
  rectify(frame, map, viewPixels);
  viewChanged(true);
  updateControls();
}

/** Whether the calibration is to be checked against the camera now. */
function liveChecking(): boolean {
  return (
    liveBox.checked &&
    (!cameraSection.hidden || (!gameSection.hidden && game!.active())) &&
    frameReady &&
    !clicks &&
    !adjusting &&
    Boolean(calibration?.rim)
  );
}

/** Follows small moves of the camera, and says whether the calibration fits. */
function checkLive(): void {
  const frame = currentFrame();
  const found = locate(frame, calibration!, calibration!.rim!);
  const state = liveCheck.see(found);
  // During a game, a move must be seen twice: a hand or a dart in the way is
  // not to replace the calibration.
  const confirmed = !cameraSection.hidden || liveState === "moved";
  if (state === "moved" && confirmed) {
    // Undoing goes back to before the first of a run of live moves.
    beforeRealign ??= calibration;
    applyRealignment(frame, found!);
    gameNote.textContent = "The camera moved: calibration realigned.";
  } else if (state === "ok") {
    gameNote.textContent = "Calibration OK.";
  } else if (state === "lost") {
    gameNote.textContent = GAME_LOST;
  } else if (state === "poor") {
    gameNote.textContent = "Calibration doubtful: check it on the Camera tab.";
  }
  liveState = state;
}

/** Realigns at once, as asked during a game. */
function realignInGame(): void {
  if (!calibration?.rim) {
    gameNote.textContent = "Calibrate again on the Camera tab to allow realignment.";
    return;
  }
  const frame = currentFrame();
  const found = locate(frame, calibration, calibration.rim);
  if (!found) {
    gameNote.textContent = GAME_LOST;
  } else if (found.better) {
    beforeRealign ??= calibration;
    applyRealignment(frame, found);
    gameNote.textContent = "Calibration realigned.";
  } else {
    gameNote.textContent = "Calibration unchanged: no clear move seen.";
  }
}

/** Looks for the board where the player says its bull is. */
function pointAtBoard(bull: Point): void {
  const frame = currentFrame();
  const found = locateAt(frame, calibration!, calibration!.rim!, bull);
  if (!found) {
    statusLine.textContent = "No board found there: tap the centre of the bull, or calibrate again.";
    return;
  }
  beforeRealign ??= calibration;
  applyRealignment(frame, found);
  statusLine.textContent = "Board found where you tapped.";
}

/** Draws on the camera image where the calibration expects the board. */
function drawOutline(): void {
  // Lost: where to put the board back is where it was calibrated.
  const { clicks: last, home } = calibration!;
  const boardToCamera = calibrate(liveState === "lost" ? (home ?? last) : last);
  drawGrid(
    cameraContext,
    (point) => applyHomography(boardToCamera, viewToBoard(point)),
    liveState === "ok" ? "#3ddc84" : "#ffc93c",
    cameraCanvas.width / 640,
  );
}

function undoRealign(): void {
  // Otherwise the next live check would redo it.
  liveBox.checked = false;
  calibration = beforeRealign!;
  beforeRealign = null;
  saveCalibration(calibration);
  map = samplingMap(calibrate(calibration.clicks));
  viewChanged();
  updateControls();
  statusLine.textContent = "Calibration from before the realignment restored.";
}

function cancelAdjusting(): void {
  adjusting = null;
  loupeCanvas.hidden = true;
}

function cancelPicking(): void {
  if (!clicks) return;
  endPicking();
  statusLine.textContent = map
    ? "Calibration unchanged."
    : "Press “Calibrate” when the whole board is visible.";
}

/** The frame the camera shows now and its rectified view, as images. */
function snapshot(type: "image/png" | "image/jpeg"): { camera: string; view: string } {
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(video, 0, 0);
  const camera = canvas.toDataURL(type, 0.95);
  const pixels = context.createImageData(VIEW_SIZE, VIEW_SIZE);
  rectify(context.getImageData(0, 0, canvas.width, canvas.height), map!, pixels);
  canvas.width = canvas.height = VIEW_SIZE;
  context.putImageData(pixels, 0, 0);
  return { camera, view: canvas.toDataURL(type, 0.95) };
}

/** What a recorded volley keeps of the camera; null without a calibrated one. */
function shoot(): Shot | null {
  if (!map || !frameReady || !calibration) return null;
  const { camera, view } = snapshot("image/jpeg");
  return {
    time: new Date().toISOString(),
    camera: camera.split(",")[1],
    view: view.split(",")[1],
    calibration,
    boardToCamera: [...calibrate(calibration.clicks)],
  };
}

/** Downloads the current frame, its rectified view and the calibration. */
function capture(): void {
  const images = snapshot("image/png");
  const time = new Date();
  const record = captureRecord(time, calibration!, noteInput.value.trim(), images);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(record)], { type: "application/json" }),
  );
  link.download = captureFileName(time);
  link.click();
  // Left to the browser for a while: revoking at once can cancel the download.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  noteInput.value = "";
  statusLine.textContent = `Saved ${link.download}.`;
}

/** Paints the last rectified frame, with the outline of the board over it. */
function drawRectified(
  context: CanvasRenderingContext2D,
  project?: (point: Point) => Point,
): void {
  context.putImageData(viewPixels, 0, 0);
  drawGrid(context, project);
}

/** The calibration check, with the points that can be dragged on it. */
function drawPreview(): void {
  const project = adjusting
    ? outlineProjection(calibration!.clicks, adjusting.clicks)
    : undefined;
  drawRectified(previewContext, project);
  drawHandles(previewContext, project ? HANDLES.map(project) : HANDLES);
}

/**
 * Paints the board of the game and what is drawn over it: the view of a
 * calibrated camera, otherwise a drawing of a board.
 */
function drawView(): void {
  if (map) {
    drawRectified(viewContext);
  } else {
    drawBoard(viewContext);
  }
  // Under the darts of the game. Both are absent while the panel, which asks for
  // a first drawing, is being created.
  if (map) opinion?.draw(viewContext);
  game?.draw(viewContext);
}

function refresh(): void {
  // While picking points, the camera canvas holds the still frame.
  if (video.srcObject && !clicks && video.videoWidth) {
    cameraContext.drawImage(video, 0, 0);
    if (map) {
      const frame = cameraContext.getImageData(0, 0, cameraCanvas.width, cameraCanvas.height);
      rectify(frame, map, viewPixels);
      game!.watch(viewPixels, viewpoint);
    }
    if (liveChecking() && performance.now() >= nextLiveCheck) {
      checkLive();
      // Counted from the end of the check, which is slow on a small device.
      const pause =
        liveState === "lost" ? LOST_MS : cameraSection.hidden && liveState !== "moved" ? GAME_MS : LIVE_MS;
      nextLiveCheck = performance.now() + pause;
    }
    // After the frame has been read, so that nothing reads the outline.
    if (liveChecking() && !cameraSection.hidden) {
      cameraContext.drawImage(video, 0, 0);
      drawOutline();
    }
  }
  gameRealignButton.hidden = !map || !frameReady;
  gameNote.hidden = gameRealignButton.hidden || !gameNote.textContent;
  liveLine.hidden = !liveChecking() || liveState === null;
  if (!liveLine.hidden) liveLine.textContent = LIVE_MESSAGES[liveState!];
  drawView();
  // The whole width is for the frame while points are picked on it.
  previewCanvas.hidden = !map || clicks !== null;
  if (!previewCanvas.hidden) drawPreview();
  cameraCanvas.hidden = !video.srcObject;
  cameraOffNote.hidden = Boolean(video.srcObject);
  cameraTab.dataset.state = !video.srcObject ? "off" : map ? "calibrated" : "uncalibrated";
  gameTab.dataset.state = game!.active() ? "playing" : "off";
  setTimeout(refresh, REFRESH_MS);
}

async function checkServer(): Promise<void> {
  const serverLine = element<HTMLParagraphElement>("#server");
  try {
    const response = await fetch("/api/health");
    serverLine.textContent = response.ok ? "Server is up." : `Server error: ${response.status}`;
  } catch {
    serverLine.textContent = "Server unreachable.";
  }
}

startButton.addEventListener("click", () => {
  if (!cameraOn) {
    void startCamera(cameraSelect.value);
    return;
  }
  stopCamera();
  cameraContext.clearRect(0, 0, cameraCanvas.width, cameraCanvas.height);
  statusLine.textContent = "Camera stopped.";
});
cameraSelect.addEventListener("change", () => {
  if (cameraOn) void startCamera(cameraSelect.value);
});
calibrateButton.addEventListener("click", startPicking);
realignButton.addEventListener("click", () => {
  statusLine.textContent = realignCalibration() || "Calibration unchanged: no clear move seen.";
});
undoRealignButton.addEventListener("click", undoRealign);
gameRealignButton.addEventListener("click", realignInGame);
captureButton.addEventListener("click", capture);
undoButton.addEventListener("click", () => {
  clicks?.pop();
  if (clicks) showPickingStep();
});
cancelButton.addEventListener("click", cancelPicking);
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  cancelAdjusting();
  cancelPicking();
});
previewCanvas.addEventListener("pointerdown", (event) => {
  if (!calibration || adjusting || event.button !== 0) return;
  const point = canvasPoint(previewCanvas, event);
  // View pixels per screen pixel: a finger is as wide on a small screen.
  const scale = previewCanvas.width / previewCanvas.getBoundingClientRect().width;
  const distances = HANDLES.map((h) => Math.hypot(h.x - point.x, h.y - point.y));
  const index = distances.indexOf(Math.min(...distances));
  if (distances[index] > GRAB_PX * scale) return;
  const offset = { x: HANDLES[index].x - point.x, y: HANDLES[index].y - point.y };
  previewCanvas.setPointerCapture(event.pointerId);
  adjusting = { index, offset, pointer: event.pointerId, clicks: calibration.clicks };
  adjust(event);
});
previewCanvas.addEventListener("pointermove", (event) => {
  if (adjusting?.pointer === event.pointerId) adjust(event);
});
previewCanvas.addEventListener("pointerup", (event) => {
  if (adjusting?.pointer !== event.pointerId) return;
  adjust(event);
  finishAdjusting();
});
// The gesture was interrupted: pointer cancelled, or the preview hidden.
for (const type of ["pointercancel", "lostpointercapture"] as const) {
  previewCanvas.addEventListener(type, (event) => {
    if (adjusting?.pointer === event.pointerId) cancelAdjusting();
  });
}
function aimAtFrame(event: PointerEvent): void {
  if (clicks) showLoupe(loupeCanvas, cameraCanvas, event);
}
cameraCanvas.addEventListener("pointerdown", aimAtFrame);
cameraCanvas.addEventListener("pointermove", aimAtFrame);
cameraCanvas.addEventListener("pointerleave", () => (loupeCanvas.hidden = true));
// On release, so that a finger can be slid onto the target using the loupe.
cameraCanvas.addEventListener("pointerup", (event) => {
  if (event.button !== 0) return;
  if (clicks) addPoint(canvasPoint(cameraCanvas, event));
  else if (liveChecking()) pointAtBoard(canvasPoint(cameraCanvas, event));
});
// Fired when the frames change size, for example when a phone is turned.
video.addEventListener("resize", () => {
  const changed =
    video.videoWidth !== cameraCanvas.width || video.videoHeight !== cameraCanvas.height;
  if (video.srcObject && frameReady && changed) setUpFrame();
});

/** Points can only be picked while their frame is on screen. */
function leaveTab(tab: Tab): void {
  if (tab !== "camera") {
    cancelAdjusting();
    cancelPicking();
  }
  loupeCanvas.hidden = true;
}

/** The last rectified view, as a base64 JPEG. */
function viewJpeg(): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = VIEW_SIZE;
  canvas.getContext("2d")!.putImageData(viewPixels, 0, 0);
  return canvas.toDataURL("image/jpeg", 0.92).split(",")[1];
}

/**
 * The rectified view of the camera alone, as a base64 JPEG, realigned first if
 * the camera has moved; with what the player should know about that.
 */
function viewImage(): { image: string; note: string } | null {
  if (!map || !frameReady) return null;
  const note = realignCalibration();
  return { image: viewJpeg(), note };
}

startTabs(game.active() ? "game" : "players", leaveTab);
opinion = llmReading(viewImage, game);
void checkServer();
refresh();
