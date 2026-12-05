import type { FindingRecord, InspectionDetail } from '../types/inspection.ts';

function waitForAnimationFrames(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        window.setTimeout(resolve, 60);
      });
    });
  });
}

function isCanvasNearlyBlack(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): boolean {
  try {
    const sampleCols = 6;
    const sampleRows = 4;
    let totalLum = 0;
    let maxLum = 0;
    let count = 0;

    for (let r = 1; r <= sampleRows; r++) {
      for (let c = 1; c <= sampleCols; c++) {
        const x = Math.floor((c / (sampleCols + 1)) * width);
        const y = Math.floor((r / (sampleRows + 1)) * height);
        const pixel = ctx.getImageData(x, y, 1, 1).data;
        const lum = 0.299 * pixel[0] + 0.587 * pixel[1] + 0.114 * pixel[2];
        totalLum += lum;
        if (lum > maxLum) maxLum = lum;
        count += 1;
      }
    }

    const avgLum = count > 0 ? totalLum / count : 0;
    return avgLum < 6 && maxLum < 14;
  } catch {
    return false;
  }
}

export function drawVideoFrameToDataUrl(video: HTMLVideoElement): {
  dataUrl: string;
  isNearlyBlack: boolean;
} {
  const targetWidth = 640;
  const aspect =
    video.videoWidth > 0 && video.videoHeight > 0
      ? video.videoHeight / video.videoWidth
      : 9 / 16;
  const targetHeight = Math.max(180, Math.round(targetWidth * aspect));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable in this browser.');
  }

  ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
  const nearlyBlack = isCanvasNearlyBlack(ctx, targetWidth, targetHeight);
  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.82),
    isNearlyBlack: nearlyBlack,
  };
}

async function seekVideoToTime(
  video: HTMLVideoElement,
  targetTime: number
): Promise<void> {
  if (Math.abs(video.currentTime - targetTime) <= 0.08 && video.readyState >= 2) {
    await waitForAnimationFrames();
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', finish);
      resolve();
    };
    video.addEventListener('seeked', finish, { once: true });
    window.setTimeout(finish, 1800);
    try {
      video.currentTime = targetTime;
    } catch {
      finish();
    }
  });

  await waitForAnimationFrames();
}

export async function seekAndCaptureVideoFrame(
  video: HTMLVideoElement,
  targetSeconds: number
): Promise<string> {
  if (video.readyState < 2) {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const onReady = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const onErr = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Video frame data could not be loaded for capture.'));
      };
      const cleanup = () => {
        video.removeEventListener('loadeddata', onReady);
        video.removeEventListener('canplay', onReady);
        video.removeEventListener('error', onErr);
      };
      video.addEventListener('loadeddata', onReady);
      video.addEventListener('canplay', onReady);
      video.addEventListener('error', onErr);
      window.setTimeout(onReady, 4000);
    });
  }

  video.pause();

  const duration =
    Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : Math.max(targetSeconds + 5, 10);

  // Never seek to 0.00s where videos often have a black fade-in frame
  const minSeek = Math.min(0.6, duration * 0.25);
  const maxSeek = Math.max(minSeek, duration - 0.25);
  const clamped = Math.max(minSeek, Math.min(targetSeconds, maxSeek));

  await seekVideoToTime(video, clamped);
  const firstAttempt = drawVideoFrameToDataUrl(video);

  // If the exact timestamp landed on a black fade/transition frame, nudge +1.2s forward once
  if (firstAttempt.isNearlyBlack && clamped + 1.2 <= maxSeek) {
    await seekVideoToTime(video, clamped + 1.2);
    const secondAttempt = drawVideoFrameToDataUrl(video);
    if (!secondAttempt.isNearlyBlack) {
      return secondAttempt.dataUrl;
    }
  }

  return firstAttempt.dataUrl;
}

export async function captureFindingsThumbnailsFromFile(
  videoFile: File,
  findings: FindingRecord[],
  onFrameCaptured: (
    finding: FindingRecord,
    dataUrl: string,
    completedCount: number,
    totalCount: number
  ) => Promise<void>
): Promise<void> {
  const missing = findings.filter((f) => !f.thumbnailDataUrl);
  if (missing.length === 0) return;

  const objectUrl = URL.createObjectURL(videoFile);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.src = objectUrl;

  // Attach hidden offscreen video so browser hardware decoder renders frames reliably
  video.style.position = 'fixed';
  video.style.left = '-9999px';
  video.style.top = '-9999px';
  video.style.width = '320px';
  video.style.height = '180px';
  video.style.opacity = '0';
  video.style.pointerEvents = 'none';
  document.body.appendChild(video);

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const onLoaded = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const onError = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Unable to decode local video for frame capture.'));
      };
      const cleanup = () => {
        video.removeEventListener('loadeddata', onLoaded);
        video.removeEventListener('canplay', onLoaded);
        video.removeEventListener('error', onError);
      };
      video.addEventListener('loadeddata', onLoaded);
      video.addEventListener('canplay', onLoaded);
      video.addEventListener('error', onError);
      video.load();
      window.setTimeout(onLoaded, 6000);
    });

    for (let i = 0; i < missing.length; i++) {
      const finding = missing[i];
      try {
        const dataUrl = await seekAndCaptureVideoFrame(
          video,
          finding.timestampSeconds
        );
        await onFrameCaptured(finding, dataUrl, i + 1, missing.length);
      } catch {
        // Continue capturing remaining findings even if a single frame fails
      }
    }
  } finally {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
    } catch {
      // ignore
    }
    URL.revokeObjectURL(objectUrl);
  }
}

const FRENCH_INSPECTION_MARKERS =
  /\b(nous|avons|ici|une|dans|pour|avec|c'est|cette|les|des|sont|mais|sur|pas|plus|vérifier|électrique|panneau|couloir|escalier|sécurité|plafond|fenêtre|toiture|prise|fuite|voici|donc|aussi|très|tout|faire|comme|être|avoir)\b|[éèêàùçœ]/i;

export function looksLikeNonEnglishInspection(
  inspection: InspectionDetail
): boolean {
  let matches = 0;
  for (const seg of inspection.transcript) {
    if (FRENCH_INSPECTION_MARKERS.test(seg.text)) {
      matches += 1;
      if (matches >= 2) return true;
    }
  }
  for (const f of inspection.findings) {
    if (FRENCH_INSPECTION_MARKERS.test(f.audioTranscriptQuote)) {
      matches += 1;
      if (matches >= 2) return true;
    }
  }
  return false;
}
