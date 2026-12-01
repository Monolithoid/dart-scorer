import { calibrate, LANDMARKS } from "./calibration";
import { captureFileName, captureRecord, dartsInView } from "./capture";
import { drawBoard } from "./drawn-board";
import { gamePanel, type GamePanel } from "./games/panel";
import { drawDarts, drawGrid } from "./grid";
import type { Point } from "./homography";
import { canvasPoint, showLoupe } from "./loupe";
import { rectify, samplingMap } from "./rectify";
import { loadCalibration, saveCalibration, type SavedCalibration } from "./storage";
import { startTabs, type Tab } from "./tabs";
import { VIEW_SIZE } from "./view";

/** Delay between two refreshes of the rectified view. */
const REFRESH_MS = 100;
const MAX_DARTS = 3;

function element<T extends HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

const statusLine = element<HTMLParagraphElement>("#status");
const startButton = element<HTMLButtonElement>("#start");
const calibrateButton = element<HTMLButtonElement>("#calibrate");
const undoButton = element<HTMLButtonElement>("#undo");
const cancelButton = element<HTMLButtonElement>("#cancel");
const addDartButton = element<HTMLButtonElement>("#add-dart");
const clearDartsButton = element<HTMLButtonElement>("#clear-darts");
const captureButton = element<HTMLButtonElement>("#capture");
const noteInput = element<HTMLInputElement>("#note");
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
/** What the points being clicked are for. */
let picking: "board" | "dart" = "board";
/** Still frame being clicked on. */
let still: ImageData | null = null;
/** Current calibration, and the sampling map computed from it. */
let calibration: SavedCalibration | null = null;
let map: Float32Array | null = null;
const viewPixels = viewContext.createImageData(VIEW_SIZE, VIEW_SIZE);
/** Bumped by every camera stop; a start still pending from before is dropped. */
let generation = 0;
/** Whether the camera is running or being started. */
let cameraOn = false;
/** Whether frames of the running camera are available. */
let frameReady = false;
// `var`: drawView reads it while it is being created.
var game: GamePanel | undefined = gamePanel(viewCanvas, loupeCanvas, drawView);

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
  // Keeps the whole frame on screen, so that every point can be clicked.
  cameraCanvas.style.maxWidth = `min(100%, calc((100vh - 21rem) * ${width / height}))`;

  calibration = map = null;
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
  game!.restartDetection();
  updateControls();
  statusLine.textContent = map
    ? "Calibration restored. Check that the grid matches the board."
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
  calibration = map = null;
  game?.restartDetection();
  endPicking();
}

function endPicking(): void {
  clicks = still = null;
  loupeCanvas.hidden = true;
  updateControls();
}

/** Enables the buttons that make sense in the current state. */
function updateControls(): void {
  const picked = clicks !== null;
  const ready = frameReady && !picked && calibration !== null;
  calibrateButton.disabled = !frameReady;
  undoButton.disabled = !clicks?.length;
  cancelButton.disabled = !picked;
  addDartButton.disabled = !ready || calibration!.darts.length >= MAX_DARTS;
  clearDartsButton.disabled = !ready || calibration!.darts.length === 0;
  captureButton.disabled = !ready;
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

/** Freezes the current frame to click points on it. */
function startPicking(what: "board" | "dart"): void {
  cameraContext.drawImage(video, 0, 0);
  still = cameraContext.getImageData(0, 0, cameraCanvas.width, cameraCanvas.height);
  picking = what;
  clicks = [];
  showPickingStep();
  // The instructions and the whole frame on screen, ready to be clicked.
  cameraCanvas.hidden = false;
  statusLine.scrollIntoView();
}

function pointsNeeded(): number {
  return picking === "board" ? LANDMARKS.length : 2;
}

function showPickingStep(): void {
  cameraContext.putImageData(still!, 0, 0);
  cameraContext.fillStyle = picking === "board" ? "#00e5ff" : "#ff2d95";
  for (const { x, y } of clicks!) {
    cameraContext.beginPath();
    cameraContext.arc(x, y, cameraCanvas.width / 300, 0, 2 * Math.PI);
    cameraContext.fill();
  }
  updateControls();
  const step = clicks!.length;
  if (picking === "board") {
    statusLine.textContent =
      `Point ${step + 1} of ${LANDMARKS.length}: click where the wire ` +
      `between ${LANDMARKS[step].label} meets the outer edge of the double ring.`;
  } else {
    statusLine.textContent =
      step === 0
        ? "Click the tip of a planted dart, where it enters the board."
        : "Now click the back end of the same dart.";
  }
}

function addPoint(point: Point): void {
  clicks!.push(point);
  if (clicks!.length < pointsNeeded()) showPickingStep();
  else if (picking === "board") finishCalibration();
  else finishDart();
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
  calibration = {
    camera: videoTrack().label,
    width: cameraCanvas.width,
    height: cameraCanvas.height,
    clicks: clicks!,
    darts: [],
  };
  saveCalibration(calibration);
  game!.restartDetection();
  endPicking();
  statusLine.textContent = "Calibrated. Check that the grid matches the board.";
}

function finishDart(): void {
  const [tip, tail] = clicks!;
  calibration = { ...calibration!, darts: [...calibration!.darts, { tip, tail }] };
  saveCalibration(calibration);
  endPicking();
  statusLine.textContent = `Dart direction added (${calibration.darts.length} of ${MAX_DARTS}).`;
}

function clearDarts(): void {
  calibration = { ...calibration!, darts: [] };
  saveCalibration(calibration);
  updateControls();
  statusLine.textContent = "Dart directions cleared.";
}

function cancelPicking(): void {
  if (!clicks) return;
  endPicking();
  statusLine.textContent = map
    ? "Calibration unchanged."
    : "Press “Calibrate” when the whole board is visible.";
}

/** Downloads the current frame, its rectified view and the calibration. */
function capture(): void {
  const canvas = document.createElement("canvas");
  canvas.width = cameraCanvas.width;
  canvas.height = cameraCanvas.height;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(video, 0, 0);
  const camera = canvas.toDataURL("image/png");
  rectify(context.getImageData(0, 0, canvas.width, canvas.height), map!, viewPixels);
  canvas.width = canvas.height = VIEW_SIZE;
  context.putImageData(viewPixels, 0, 0);
  const view = canvas.toDataURL("image/png");

  const time = new Date();
  const record = captureRecord(time, calibration!, noteInput.value.trim(), { camera, view });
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
function drawRectified(context: CanvasRenderingContext2D): void {
  context.putImageData(viewPixels, 0, 0);
  drawGrid(context);
  drawDarts(context, dartsInView(calibration!));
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
  // Absent while the panel, which asks for a first drawing, is being created.
  game?.draw(viewContext);
}

function refresh(): void {
  // While picking points, the camera canvas holds the still frame.
  if (video.srcObject && !clicks && video.videoWidth) {
    cameraContext.drawImage(video, 0, 0);
    if (map) {
      const frame = cameraContext.getImageData(0, 0, cameraCanvas.width, cameraCanvas.height);
      rectify(frame, map, viewPixels);
      game!.watch(viewPixels, dartsInView(calibration!));
    }
  }
  drawView();
  // The whole width is for the frame while points are picked on it.
  previewCanvas.hidden = !map || clicks !== null;
  if (!previewCanvas.hidden) drawRectified(previewContext);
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
calibrateButton.addEventListener("click", () => startPicking("board"));
addDartButton.addEventListener("click", () => startPicking("dart"));
clearDartsButton.addEventListener("click", clearDarts);
captureButton.addEventListener("click", capture);
undoButton.addEventListener("click", () => {
  clicks?.pop();
  if (clicks) showPickingStep();
});
cancelButton.addEventListener("click", cancelPicking);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") cancelPicking();
});
function aimAtFrame(event: PointerEvent): void {
  if (clicks) showLoupe(loupeCanvas, cameraCanvas, event);
}
cameraCanvas.addEventListener("pointerdown", aimAtFrame);
cameraCanvas.addEventListener("pointermove", aimAtFrame);
cameraCanvas.addEventListener("pointerleave", () => (loupeCanvas.hidden = true));
// On release, so that a finger can be slid onto the target using the loupe.
cameraCanvas.addEventListener("pointerup", (event) => {
  if (!clicks || event.button !== 0) return;
  addPoint(canvasPoint(cameraCanvas, event));
});
// Fired when the frames change size, for example when a phone is turned.
video.addEventListener("resize", () => {
  const changed =
    video.videoWidth !== cameraCanvas.width || video.videoHeight !== cameraCanvas.height;
  if (video.srcObject && frameReady && changed) setUpFrame();
});

/** Points can only be picked while their frame is on screen. */
function leaveTab(tab: Tab): void {
  if (tab !== "camera") cancelPicking();
  loupeCanvas.hidden = true;
}

startTabs(game.active() ? "game" : "players", leaveTab);
void checkServer();
refresh();
