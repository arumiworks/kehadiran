import { useCallback, useEffect, useId, useRef, useState } from "react";
import { SelectField } from "@/components/form-fields";
import { Camera01Icon, StopIcon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { InlineSpinner } from "@/components/ui/spinner";
import {
  buildCameraErrorInfo,
  type CameraErrorInfo,
  classifyCameraError,
  inspectCameraEnvironment,
  listVideoInputDevices,
  loadQrBarcodeDetector,
  type QrBarcodeDetector,
  releaseMediaStream,
  type VideoCameraOption,
} from "@/lib/scanner";
import { cn } from "@/lib/utils";

interface CameraScannerPanelProps {
  disabled: boolean;
  onQrDetected: (rawValue: string) => void;
}

type CameraLifecycleState = "idle" | "starting" | "active" | "error";

const DETECT_INTERVAL_MS = 170;

export function CameraScannerPanel({ disabled, onQrDetected }: CameraScannerPanelProps) {
  const baseId = useId();
  const headingId = `${baseId}-camera-heading`;
  const selectId = `${baseId}-camera-select`;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const loopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRunIdRef = useRef(0);
  const onQrDetectedRef = useRef(onQrDetected);
  onQrDetectedRef.current = onQrDetected;

  const [cameraState, setCameraState] = useState<CameraLifecycleState>("idle");
  const [cameraError, setCameraError] = useState<CameraErrorInfo | null>(null);
  const [cameras, setCameras] = useState<VideoCameraOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");

  const stopCamera = useCallback(() => {
    activeRunIdRef.current += 1;
    if (loopTimerRef.current !== null) {
      clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    releaseMediaStream(streamRef.current, videoRef.current);
    streamRef.current = null;
    setCameraState("idle");
  }, []);

  const startCamera = useCallback(
    async (preferredDeviceId?: string) => {
      if (disabled) {
        return;
      }

      // Pastikan stream lama dilepas sepenuhnya sebelum membuka kamera baru
      activeRunIdRef.current += 1;
      const runId = activeRunIdRef.current;

      if (loopTimerRef.current !== null) {
        clearTimeout(loopTimerRef.current);
        loopTimerRef.current = null;
      }
      releaseMediaStream(streamRef.current, videoRef.current);
      streamRef.current = null;

      const envIssue = inspectCameraEnvironment();
      if (envIssue) {
        setCameraError(envIssue);
        setCameraState("error");
        return;
      }

      setCameraError(null);
      setCameraState("starting");

      let detector: QrBarcodeDetector;
      try {
        detector = await loadQrBarcodeDetector();
      } catch {
        if (activeRunIdRef.current !== runId) {
          return;
        }
        setCameraError(buildCameraErrorInfo("DETECTOR_LOAD_FAILED"));
        setCameraState("error");
        return;
      }

      if (activeRunIdRef.current !== runId) {
        return;
      }

      const targetDeviceId = (preferredDeviceId ?? selectedDeviceId).trim();
      const videoConstraints: MediaTrackConstraints = targetDeviceId
        ? {
            deviceId: { exact: targetDeviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          }
        : {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          };

      let mediaStream: MediaStream;
      try {
        mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: videoConstraints,
        });
      } catch (error) {
        if (activeRunIdRef.current !== runId) {
          return;
        }
        setCameraError(classifyCameraError(error));
        setCameraState("error");
        return;
      }

      if (activeRunIdRef.current !== runId) {
        releaseMediaStream(mediaStream, null);
        return;
      }

      streamRef.current = mediaStream;
      const videoElement = videoRef.current;
      if (!videoElement) {
        releaseMediaStream(mediaStream, null);
        streamRef.current = null;
        return;
      }

      videoElement.srcObject = mediaStream;
      try {
        await videoElement.play();
      } catch (playError) {
        if (activeRunIdRef.current !== runId) {
          releaseMediaStream(mediaStream, videoElement);
          return;
        }
        releaseMediaStream(mediaStream, videoElement);
        streamRef.current = null;
        setCameraError(classifyCameraError(playError));
        setCameraState("error");
        return;
      }

      const availableCameras = await listVideoInputDevices();
      if (activeRunIdRef.current !== runId) {
        releaseMediaStream(mediaStream, videoElement);
        return;
      }
      setCameras(availableCameras);

      const activeTrackSettings = mediaStream.getVideoTracks()[0]?.getSettings();
      if (activeTrackSettings?.deviceId) {
        setSelectedDeviceId(activeTrackSettings.deviceId);
      }

      setCameraState("active");

      const runDetectionTick = async () => {
        if (activeRunIdRef.current !== runId) {
          return;
        }

        const currentVideo = videoRef.current;
        if (
          currentVideo &&
          currentVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
          currentVideo.videoWidth > 0 &&
          !currentVideo.paused
        ) {
          try {
            const barcodes = await detector.detect(currentVideo);
            if (activeRunIdRef.current !== runId) {
              return;
            }
            for (const barcode of barcodes) {
              if (typeof barcode.rawValue === "string" && barcode.rawValue.length > 0) {
                onQrDetectedRef.current(barcode.rawValue);
                break;
              }
            }
          } catch {
            // Abaikan kegagalan baca satu frame video dan lanjutkan frame berikutnya
          }
        }

        if (activeRunIdRef.current === runId) {
          loopTimerRef.current = setTimeout(() => {
            void runDetectionTick();
          }, DETECT_INTERVAL_MS);
        }
      };

      loopTimerRef.current = setTimeout(() => {
        void runDetectionTick();
      }, DETECT_INTERVAL_MS);
    },
    [disabled, selectedDeviceId],
  );

  // Lepaskan kamera otomatis saat hari ditutup (libur / luar hari efektif)
  useEffect(() => {
    if (disabled && (cameraState === "active" || cameraState === "starting")) {
      stopCamera();
    }
  }, [disabled, cameraState, stopCamera]);

  // Wajib melepas seluruh track MediaStream saat tab disembunyikan atau halaman di-unmount
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        stopCamera();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      stopCamera();
    };
  }, [stopCamera]);

  const isRunning = cameraState === "active" || cameraState === "starting";

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <h2 id={headingId} className="type-section">
        Kamera
      </h2>

      <div className="relative aspect-4/3 w-full overflow-hidden rounded-lg bg-inverse text-inverse-foreground">
        <video
          ref={videoRef}
          playsInline
          muted
          aria-label="Gambar dari kamera"
          className={cn(
            "h-full w-full object-cover",
            cameraState === "active" ? "opacity-100" : "opacity-0",
          )}
        />

        {cameraState === "active" ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center p-6"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 220 220"
              className="size-52 max-h-full max-w-full"
              fill="none"
              stroke="currentColor"
              strokeWidth="4"
            >
              <path d="M16 56V16H56M164 16H204V56M16 164V204H56M164 204H204V164" />
            </svg>
          </div>
        ) : null}

        {cameraState === "idle" ? (
          <p className="type-body absolute inset-0 flex items-center justify-center px-6 text-center">
            {disabled
              ? "Kamera tidak dipakai hari ini."
              : "Mulai kamera, lalu arahkan kartu QR siswa ke dalam bingkai."}
          </p>
        ) : null}

        {cameraState === "error" && cameraError?.code === "PERMISSION_DENIED" ? (
          <img
            src="/illustrations/camera-denied.png"
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : null}
      </div>

      {cameraState === "error" && cameraError ? (
        <Notice kind="error" title={cameraError.title}>
          {cameraError.recoveryHint}
        </Notice>
      ) : null}

      {cameras.length > 1 ? (
        <SelectField
          id={selectId}
          name="cameraDevice"
          label="Kamera yang dipakai"
          value={selectedDeviceId}
          disabled={disabled || cameraState === "starting"}
          onChange={(event) => {
            const nextId = event.target.value;
            setSelectedDeviceId(nextId);
            if (cameraState === "active" || cameraState === "error") {
              void startCamera(nextId);
            }
          }}
        >
          {cameras.map((camera) => (
            <option key={camera.deviceId} value={camera.deviceId}>
              {camera.label}
            </option>
          ))}
        </SelectField>
      ) : null}

      <div className="flex flex-wrap items-center gap-4">
        {isRunning ? (
          <Button variant="outline" onClick={stopCamera}>
            <StopIcon aria-hidden="true" />
            Hentikan kamera
          </Button>
        ) : (
          <Button disabled={disabled} onClick={() => void startCamera()}>
            <Camera01Icon aria-hidden="true" />
            {cameraState === "error" ? "Coba mulai lagi" : "Mulai kamera"}
          </Button>
        )}
        {cameraState === "starting" ? <InlineSpinner description="Menyiapkan kamera…" /> : null}
      </div>
    </section>
  );
}
