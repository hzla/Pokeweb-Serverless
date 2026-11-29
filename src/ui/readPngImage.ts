/** Decode with the browser so indexed, RGB, RGBA, and interlaced PNGs all work. */
export async function readPngImage(file: File): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  if (file.size > 16 * 1024 * 1024) throw new Error("PNG imports are limited to 16 MiB.");
  const header = new Uint8Array(await file.slice(0, 33).arrayBuffer()), view = new DataView(header.buffer);
  if (header.length < 33 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a || view.getUint32(12) !== 0x49484452) throw new Error("Choose a valid PNG image.");
  const width = view.getUint32(16), height = view.getUint32(20);
  if (!width || !height || width > 8192 || height > 8192 || width * height > 16 * 1024 * 1024) throw new Error("PNG images are limited to 8192 pixels per side and 16 megapixels.");
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("PNG import requires canvas support.");
    context.drawImage(bitmap, 0, 0);
    return { width, height, rgba: context.getImageData(0, 0, width, height).data };
  } finally { bitmap.close(); }
}

