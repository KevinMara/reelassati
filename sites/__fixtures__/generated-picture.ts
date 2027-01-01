import { crc32, deflateSync, inflateSync } from "node:zlib";

// Real file containers at the requested dimensions, generated entirely offline.
function chunk(name: string, value: Buffer) {
  const block = Buffer.alloc(value.length + 12);
  block.writeUInt32BE(value.length);
  block.write(name, 4, "ascii");
  value.copy(block, 8);
  block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4);
  return block;
}

export function testPng(width: number, height: number) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // greyscale
  const pixels = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++)
    pixels.fill((y * 255) / height, y * (width + 1) + 1, (y + 1) * (width + 1));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
}

// One solid-color MJPEG frame from FFmpeg, color=0x1556bf:s=2048x2048, q=3.
export const testJpeg2K = inflateSync(
  Buffer.from(
    "eJztzD1KA1EQB/B5CewXu8luIEUqwQMETSF2FkJAySXEO1h6A1vPY+Eh/Gg8ic9FQTCp7H+/gTczf5iXX/JH9Nfbq22kSUQaK/Jn9Lubu9uzzXpzvj492UR+j8uoiqIsyupbXddN09Q/bdS2bfM7td2s67rxnc3n88ViGJbL5Wp1lJ9jF2n8/48iHUb9fhLDQZKfYqiqqGKajmMyxHSI/BbtNI3LOF/EQ7p/3D8CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD+q8yvX0dyGak=",
    "base64"
  )
).toString("base64");
