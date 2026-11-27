export interface CompressedImageResult {
  blob: Blob;
  dataUrl: string;
  sizeKB: number;
  width: number;
  height: number;
}

const MAX_WIDTH = 1200;
const INITIAL_QUALITY = 0.75;
const TARGET_MAX_BYTES = 200 * 1024;

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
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

export async function compressFichaImage(file: File): Promise<CompressedImageResult> {
  const img = await loadImageFromFile(file);

  const scale = img.naturalWidth > MAX_WIDTH ? MAX_WIDTH / img.naturalWidth : 1;
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Tu navegador no soporta compresión por canvas.');
  }

  // Fill white background so transparent PNGs convert cleanly to JPEG
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  let quality = INITIAL_QUALITY;
  let blob = await canvasToJpegBlob(canvas, quality);

  // If still above 200 KB on high-detail photos, gently lower JPEG quality
  while (blob.size > TARGET_MAX_BYTES && quality > 0.45) {
    quality = Number((quality - 0.1).toFixed(2));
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
