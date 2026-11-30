import { calibrate, LANDMARKS } from "./calibration";
import { drawGrid } from "./grid";
import type { Point } from "./homography";
import { rectify, samplingMap } from "./rectify";
import { loadCalibration, saveCalibration } from "./storage";
import { VIEW_SIZE } from "./view";

/** Delay between two refreshes of the rectified view. */
const REFRESH_MS = 100;
const LOUPE_ZOOM = 4;

function element<T extends HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

const statusLine = element<HTMLParagraphElement>("#status");
const startButton = element<HTMLButtonElement>("#start");
const calibrateButton = element<HTMLButtonElement>("#calibrate");
const undoButton = element<HTMLButtonElement>("#undo");
const cancelButton = element<HTMLButtonElement>("#cancel");
const cameraSelect = element<HTMLSelectElement>("#camera");
const cameraCanvas = element<HTMLCanvasElement>("#frame");
const viewCanvas = element<HTMLCanvasElement>("#view");
const loupeCanvas = element<HTMLCanvasElement>("#loupe");

const cameraContext = cameraCanvas.getContext("2d", { willReadFrequently: true })!;
const viewContext = viewCanvas.getContext("2d")!;
const loupeContext = loupeCanvas.getContext("2d")!;
viewCanvas.width = viewCanvas.height = VIEW_SIZE;

const video = document.createElement("video");
video.muted = true;
video.playsInline = true;

/** Points clicked so far while calibrating; null when not calibrating. */
let clicks: Point[] | null = null;
/** Still frame being calibrated on. */
let still: ImageData | null = null;
/** Sampling map of the current calibration. */
let map: Float32Array | null = null;
const viewPixels = viewContext.createImageData(VIEW_SIZE, VIEW_SIZE);
/** Bumped by every camera stop; a start still pending from before is dropped. */
let generation = 0;
/** Whether the camera is running or being started. */
let cameraOn = false;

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
  endCalibration();
  const { videoWidth: width, videoHeight: height } = video;
  cameraCanvas.width = width;
  cameraCanvas.height = height;
  // Keeps the whole frame on screen, so that every point can be clicked.
  cameraCanvas.style.maxWidth = `min(100%, calc((100vh - 15rem) * ${width / height}))`;

  map = null;
  const saved = loadCalibration(videoTrack().label, width, height);
  if (saved) {
    try {
      map = samplingMap(calibrate(saved.clicks));
    } catch {
      // Unusable saved points: calibrate again.
    }
  }
  calibrateButton.disabled = false;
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
  endCalibration();
  map = null;
  calibrateButton.disabled = true;
}

function endCalibration(): void {
  clicks = still = null;
  undoButton.disabled = cancelButton.disabled = true;
  loupeCanvas.hidden = true;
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

function startCalibration(): void {
  cameraContext.drawImage(video, 0, 0);
  still = cameraContext.getImageData(0, 0, cameraCanvas.width, cameraCanvas.height);
  clicks = [];
  showCalibrationStep();
}

function showCalibrationStep(): void {
  cameraContext.putImageData(still!, 0, 0);
  cameraContext.fillStyle = "#00e5ff";
  for (const { x, y } of clicks!) {
    cameraContext.beginPath();
    cameraContext.arc(x, y, cameraCanvas.width / 300, 0, 2 * Math.PI);
    cameraContext.fill();
  }
  undoButton.disabled = clicks!.length === 0;
  cancelButton.disabled = false;
  statusLine.textContent =
    `Point ${clicks!.length + 1} of ${LANDMARKS.length}: click where the wire ` +
    `between ${LANDMARKS[clicks!.length].label} meets the outer edge of the double ring.`;
}

function finishCalibration(): void {
  try {
    map = samplingMap(calibrate(clicks!));
  } catch (error) {
    clicks = [];
    showCalibrationStep();
    statusLine.textContent = `${(error as Error).message}. Start again from point 1.`;
    return;
  }
  saveCalibration({
    camera: videoTrack().label,
    width: cameraCanvas.width,
    height: cameraCanvas.height,
    clicks: clicks!,
  });
  endCalibration();
  statusLine.textContent = "Calibrated. Check that the grid matches the board.";
}

function cancelCalibration(): void {
  if (!clicks) return;
  endCalibration();
  statusLine.textContent = map
    ? "Calibration unchanged."
    : "Press “Calibrate” when the whole board is visible.";
}

/** Position of a pointer event in camera pixels. */
function framePoint(event: PointerEvent): Point {
  const box = cameraCanvas.getBoundingClientRect();
  return {
    x: ((event.clientX - box.left) * cameraCanvas.width) / box.width,
    y: ((event.clientY - box.top) * cameraCanvas.height) / box.height,
  };
}

/** Magnified view around the pointer, for precise clicks. */
function showLoupe(event: PointerEvent): void {
  if (!clicks) return;
  const { x, y } = framePoint(event);
  const { width, height } = loupeCanvas;
  const sourceWidth = width / LOUPE_ZOOM;
  const sourceHeight = height / LOUPE_ZOOM;
  loupeContext.imageSmoothingEnabled = false;
  loupeContext.clearRect(0, 0, width, height);
  loupeContext.drawImage(
    cameraCanvas,
    x - sourceWidth / 2,
    y - sourceHeight / 2,
    sourceWidth,
    sourceHeight,
    0,
    0,
    width,
    height,
  );
  loupeContext.strokeStyle = "#ff2d95";
  loupeContext.beginPath();
  loupeContext.moveTo(width / 2, 0);
  loupeContext.lineTo(width / 2, height);
  loupeContext.moveTo(0, height / 2);
  loupeContext.lineTo(width, height / 2);
  loupeContext.stroke();
  // On the side away from the pointer, so that it never hides the target.
  loupeCanvas.classList.toggle("left", event.clientX > window.innerWidth / 2);
  loupeCanvas.hidden = false;
}

function refresh(): void {
  // While calibrating, the camera canvas holds the still frame.
  if (video.srcObject && !clicks && video.videoWidth) {
    cameraContext.drawImage(video, 0, 0);
    if (map) {
      const frame = cameraContext.getImageData(0, 0, cameraCanvas.width, cameraCanvas.height);
      rectify(frame, map, viewPixels);
      viewContext.putImageData(viewPixels, 0, 0);
      drawGrid(viewContext);
    }
  }
  viewCanvas.hidden = !map || clicks !== null;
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
calibrateButton.addEventListener("click", startCalibration);
undoButton.addEventListener("click", () => {
  clicks?.pop();
  if (clicks) showCalibrationStep();
});
cancelButton.addEventListener("click", cancelCalibration);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") cancelCalibration();
});
cameraCanvas.addEventListener("pointerdown", showLoupe);
cameraCanvas.addEventListener("pointermove", showLoupe);
cameraCanvas.addEventListener("pointerleave", () => (loupeCanvas.hidden = true));
// On release, so that a finger can be slid onto the target using the loupe.
cameraCanvas.addEventListener("pointerup", (event) => {
  if (!clicks || event.button !== 0) return;
  clicks.push(framePoint(event));
  if (clicks.length === LANDMARKS.length) finishCalibration();
  else showCalibrationStep();
});
// Fired when the frames change size, for example when a phone is turned.
video.addEventListener("resize", () => {
  const changed =
    video.videoWidth !== cameraCanvas.width || video.videoHeight !== cameraCanvas.height;
  if (video.srcObject && !calibrateButton.disabled && changed) setUpFrame();
});

void checkServer();
refresh();
