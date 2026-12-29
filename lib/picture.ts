const limit = 200 * 1024;
const refused = 'This file could not be opened as a picture. Choose a PNG or JPEG image.';

/** Opens the chosen file as a picture and makes a small fresh copy, so its name, type and size do not matter. */
export async function smallPicture(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    try { await picture.decode(); } catch { throw new Error(refused); }
    const { naturalWidth: width, naturalHeight: height } = picture;
    if (!width || !height) throw new Error(refused);
    for (const size of [512, 256, 128]) {
      const scale = Math.min(1, size / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const copy = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/png'));
      if (!copy || copy.size > limit) continue;
      const bytes = new Uint8Array(await copy.arrayBuffer());
      let text = '';
      for (const byte of bytes) text += String.fromCharCode(byte);
      return { mime: 'image/png' as const, data: btoa(text) };
    }
    throw new Error(refused);
  } finally { URL.revokeObjectURL(url); }
}
