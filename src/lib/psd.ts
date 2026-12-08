// The merged image of a Photoshop file (8-bit greyscale or RGB, raw or PackBits-compressed), as RGBA rows from the
// top, which is all a texture needs; layers are skipped.

export interface DecodedImage {
  width: number;
  height: number;
  data: Uint8Array;
}

export function decodePsd(buffer: ArrayBuffer): DecodedImage {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  if (view.getUint32(0) !== 0x38425053 || view.getUint16(4) !== 1) throw new Error("not a Photoshop file");
  const channels = view.getUint16(12);
  const height = view.getUint32(14);
  const width = view.getUint32(18);
  const depth = view.getUint16(22);
  const mode = view.getUint16(24);
  if (depth !== 8 || (mode !== 1 && mode !== 3)) throw new Error(`Photoshop file of depth ${depth}, mode ${mode}`);
  let p = 26;
  for (let section = 0; section < 3; section++) p += 4 + view.getUint32(p);
  const compression = view.getUint16(p);
  p += 2;

  const planes = Array.from({ length: channels }, () => new Uint8Array(width * height));
  if (compression === 0) {
    for (const plane of planes) {
      plane.set(bytes.subarray(p, p + plane.length));
      p += plane.length;
    }
  } else if (compression === 1) {
    const counts: number[] = [];
    for (let i = 0; i < channels * height; i++) counts.push(view.getUint16(p + i * 2));
    p += channels * height * 2;
    let row = 0;
    for (const plane of planes) {
      for (let y = 0; y < height; y++, row++) {
        const end = p + counts[row];
        let x = y * width;
        while (p < end) {
          const n = (bytes[p++] << 24) >> 24;
          if (n >= 0) {
            plane.set(bytes.subarray(p, p + n + 1), x);
            p += n + 1;
            x += n + 1;
          } else if (n !== -128) {
            plane.fill(bytes[p++], x, x + 1 - n);
            x += 1 - n;
          }
        }
      }
    }
  } else {
    throw new Error(`Photoshop file compressed with method ${compression}`);
  }

  const colour = mode === 3 ? 3 : 1;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) data[i * 4 + c] = planes[colour === 3 ? c : 0][i];
    data[i * 4 + 3] = channels > colour ? planes[colour][i] : 255;
  }
  return { width, height, data };
}
