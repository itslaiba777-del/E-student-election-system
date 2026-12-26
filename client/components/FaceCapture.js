'use client';
import { useState, useRef, useEffect } from 'react';
import { Camera, CheckCircle2, RefreshCw, AlertCircle, Video, Loader2 } from 'lucide-react';

let faceApiModulePromise = null;
let modelsLoadedPromise = null;

async function loadFaceApiModels() {
  if (!faceApiModulePromise) {
    faceApiModulePromise = import('@vladmandic/face-api');
  }
  const faceapi = await faceApiModulePromise;

  if (!modelsLoadedPromise) {
    modelsLoadedPromise = (async () => {
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri('/models'),
        faceapi.nets.faceLandmark68Net.loadFromUri('/models'),
        faceapi.nets.faceRecognitionNet.loadFromUri('/models'),
      ]);
      return faceapi;
    })().catch((err) => {
      modelsLoadedPromise = null;
      throw err;
    });
  }

  return modelsLoadedPromise;
}

export default function FaceCapture({ onCapture, label = 'Capture Facial Biometrics' }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const mountedRef = useRef(true);

  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [capturedImage, setCapturedImage] = useState(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [error, setError] = useState(null);
  const [captureHint, setCaptureHint] = useState(null);

  const stopWebcam = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (mountedRef.current) {
      setIsVideoReady(false);
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopWebcam();
    };
  }, []);

  // Attach active stream once <video> element mounts
  useEffect(() => {
    if (isCameraOpen && videoRef.current && streamRef.current && !videoRef.current.srcObject) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [isCameraOpen]);

  const startWebcam = async () => {
    setError(null);
    setCaptureHint(null);
    setIsVideoReady(false);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('Camera API is unavailable in this browser or insecure connection (use HTTPS or localhost).');
      return;
    }

    try {
      setIsLoadingModels(true);
      await loadFaceApiModels();
      if (!mountedRef.current) return;

      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });

      if (!mountedRef.current) {
        mediaStream.getTracks().forEach((track) => track.stop());
        return;
      }

      stopWebcam();
      streamRef.current = mediaStream;
      setIsCameraOpen(true);

      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
      }
    } catch (err) {
      console.error('Face capture initialization error:', err);
      if (mountedRef.current) {
        const msg = err?.name === 'NotAllowedError'
          ? 'Camera permission denied. Please allow camera access in your browser settings.'
          : err?.name === 'NotFoundError'
          ? 'No camera device detected. Please connect a webcam and try again.'
          : 'Unable to start facial recognition camera or load AI models. Please ensure /models files exist and reload.';
        setError(msg);
        setIsCameraOpen(false);
      }
    } finally {
      if (mountedRef.current) {
        setIsLoadingModels(false);
      }
    }
  };

  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      setCaptureHint('Camera frame is still warming up. Please wait a second and try again.');
      return;
    }

    setCaptureHint(null);
    setError(null);
    setIsCapturing(true);

    try {
      const faceapi = await loadFaceApiModels();

      // Use natural aspect ratio, capped at 640px wide for speed & compact JPEG payload
      const maxWidth = 640;
      const scale = video.videoWidth > maxWidth ? maxWidth / video.videoWidth : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const detections = await faceapi
        .detectAllFaces(canvas, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }))
        .withFaceLandmarks()
        .withFaceDescriptors();

      if (!detections || detections.length === 0) {
        setCaptureHint('No face detected. Move closer, face the camera directly, and ensure good lighting.');
        if (onCapture) onCapture(null);
        return;
      }

      if (detections.length > 1) {
        setCaptureHint('Multiple faces detected. Only one person should be visible in the camera frame.');
        if (onCapture) onCapture(null);
        return;
      }

      const realDescriptor = Array.from(detections[0].descriptor);
      if (realDescriptor.length !== 128 || realDescriptor.some((v) => !Number.isFinite(v))) {
        setCaptureHint('Could not extract valid facial features. Please try capturing again.');
        if (onCapture) onCapture(null);
        return;
      }

      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      setCapturedImage(dataUrl);
      stopWebcam();
      setIsCameraOpen(false);

      if (onCapture) {
        onCapture({ image: dataUrl, descriptor: realDescriptor });
      }
    } catch (err) {
      console.error('Face detection error:', err);
      setCaptureHint('Facial detection failed. Please ensure your face is clearly visible and retry.');
      if (onCapture) onCapture(null);
    } finally {
      if (mountedRef.current) {
        setIsCapturing(false);
      }
    }
  };

  const handleReset = () => {
    setCapturedImage(null);
    setCaptureHint(null);
    setError(null);
    if (onCapture) onCapture(null);
    startWebcam();
  };

  return (
    <div className="bg-white rounded-2xl border border-[#c0c9bb] p-6 shadow-sm text-center">
      <h3 className="font-bold text-[#00450d] text-base mb-2 flex items-center justify-center space-x-2">
        <Camera className="w-5 h-5 text-[#006017]" />
        <span>{label}</span>
      </h3>

      {error ? (
        <div className="space-y-3 my-3">
          <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-xl text-xs flex items-center justify-center space-x-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={startWebcam}
            className="text-xs font-bold text-[#00450d] hover:underline inline-flex items-center space-x-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Camera</span>
          </button>
        </div>
      ) : capturedImage ? (
        <div className="space-y-4 my-3">
          <div className="relative inline-block rounded-2xl overflow-hidden border-4 border-[#00450d] shadow-lg">
            <img src={capturedImage} alt="Captured Face" className="w-72 h-56 object-cover" />
            <div className="absolute top-2 right-2 bg-[#00450d] text-white text-[10px] font-bold px-2.5 py-1 rounded-md flex items-center space-x-1 shadow">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#a0f399]" />
              <span>Face Detected (128-pt Scan)</span>
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={handleReset}
              className="text-xs font-bold text-[#00450d] hover:text-[#006017] inline-flex items-center space-x-1.5 underline"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retake Photo</span>
            </button>
          </div>
        </div>
      ) : !isCameraOpen ? (
        <div className="py-6 px-4 space-y-4">
          <div className="w-16 h-16 rounded-full bg-[#e8f5e9] text-[#00450d] flex items-center justify-center mx-auto border-2 border-[#a0f399]">
            {isLoadingModels ? (
              <Loader2 className="w-8 h-8 animate-spin" />
            ) : (
              <Video className="w-8 h-8" />
            )}
          </div>
          <div className="max-w-sm mx-auto space-y-1">
            <h4 className="text-sm font-bold text-[#1b1c1a]">Face Identity Verification</h4>
            <p className="text-xs text-[#717a6d] leading-relaxed">
              {isLoadingModels
                ? 'Loading facial recognition AI models...'
                : 'Turn on your camera and align a single face in good lighting to scan your biometric profile.'}
            </p>
          </div>
          <button
            type="button"
            onClick={startWebcam}
            disabled={isLoadingModels}
            className="w-full sm:w-auto px-6 py-3 bg-[#00450d] hover:bg-[#006017] disabled:opacity-60 text-white text-xs font-bold rounded-xl shadow-md transition-all inline-flex items-center justify-center space-x-2"
          >
            {isLoadingModels ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#a0f399]" />
            ) : (
              <Camera className="w-4 h-4 text-[#a0f399]" />
            )}
            <span>{isLoadingModels ? 'Loading Face Scanner...' : 'Open Camera & Scan Face'}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-4 my-3">
          {captureHint && (
            <div className="bg-amber-50 border border-amber-200 text-amber-800 p-3 rounded-xl text-xs flex items-start space-x-2 text-left">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{captureHint}</span>
            </div>
          )}

          <div className="relative inline-block rounded-2xl overflow-hidden border-2 border-[#00450d] bg-black w-72 h-56 shadow-md">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onLoadedData={() => setIsVideoReady(true)}
              className="w-full h-full object-cover"
              aria-label="Live webcam preview for facial verification"
            />
            <div className="absolute inset-0 border-2 border-dashed border-[#a0f399]/70 rounded-xl pointer-events-none m-3 flex items-center justify-center">
              <span className="text-[11px] font-bold text-white bg-black/60 px-2.5 py-1 rounded-md backdrop-blur">
                {isCapturing ? 'Scanning Face...' : isVideoReady ? 'Position Face in Center' : 'Starting Camera...'}
              </span>
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={handleCapture}
              disabled={isCapturing || !isVideoReady}
              className="bg-[#00450d] hover:bg-[#006017] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold px-6 py-2.5 rounded-xl shadow-md transition-all inline-flex items-center space-x-2"
            >
              {isCapturing ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#a0f399]" />
              ) : (
                <Camera className="w-4 h-4 text-[#a0f399]" />
              )}
              <span>{isCapturing ? 'Detecting Face...' : 'Scan & Capture Face'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
