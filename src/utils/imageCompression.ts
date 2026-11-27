export interface CompressedImageResult {
  blob: Blob;
  dataUrl: string;
  sizeKB: number;
  width: number;
  height: number;
}

interface CompressionConfig {
  maxWidth: number;
  initialQuality: number;
  targetMaxBytes: number;
}

const MAX_INPUT_FILE_BYTES = 25 * 1024 * 1024; // 25 MB safety limit

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  if (!file.type.startsWith('image/')) {
    return Promise.reject(new Error('El archivo seleccionado debe ser una imagen válida.'));
  }
  if (file.size > MAX_INPUT_FILE_BYTES) {
    return Promise.reject(new Error('La imagen supera el límite máximo permitido (25 MB).'));
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('No se pudo leer la imagen seleccionada.'));
    };
    img.src = objectUrl;
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('No se pudo comprimir la imagen.'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Error leyendo la imagen comprimida.'));
      }
    };
    reader.onerror = () => reject(new Error('Error leyendo la imagen comprimida.'));
    reader.readAsDataURL(blob);
  });
}

async function compressImageWithConfig(
  file: File,
  config: CompressionConfig
): Promise<CompressedImageResult> {
  const img = await loadImageFromFile(file);

  const scale = img.naturalWidth > config.maxWidth ? config.maxWidth / img.naturalWidth : 1;
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Tu navegador no soporta compresión por canvas.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  let quality = config.initialQuality;
  let blob = await canvasToJpegBlob(canvas, quality);

  while (blob.size > config.targetMaxBytes && quality > 0.42) {
    quality = Number((quality - 0.08).toFixed(2));
    blob = await canvasToJpegBlob(canvas, quality);
  }

  const dataUrl = await blobToDataUrl(blob);

  return {
    blob,
    dataUrl,
    sizeKB: Math.max(1, Math.round(blob.size / 1024)),
    width,
    height,
  };
}

export function compressFichaImage(file: File): Promise<CompressedImageResult> {
  return compressImageWithConfig(file, {
    maxWidth: 1200,
    initialQuality: 0.75,
    targetMaxBytes: 200 * 1024,
  });
}

export function compressSocioPhoto(file: File): Promise<CompressedImageResult> {
  return compressImageWithConfig(file, {
    maxWidth: 600,
    initialQuality: 0.72,
    targetMaxBytes: 120 * 1024,
  });
}

export async function compressGymLogo(file: File): Promise<CompressedImageResult> {
  const img = await loadImageFromFile(file);
  const maxWidth = 400;
  const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Tu navegador no soporta compresión por canvas.');
  }

  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (!b) {
          reject(new Error('No se pudo procesar el logo.'));
          return;
        }
        resolve(b);
      },
      'image/png',
      0.92
    );
  });

  const dataUrl = await blobToDataUrl(blob);
  return {
    blob,
    dataUrl,
    sizeKB: Math.max(1, Math.round(blob.size / 1024)),
    width,
    height,
  };
}

