export const widescreenAspectRatio = 16 / 9;

export function getVideoDisplaySize(width?: number, height?: number) {
  if (!width || !height) return null;
  return { width, height };
}

export function getPlayerFrameAspectRatio(width?: number, height?: number) {
  if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height)) return widescreenAspectRatio;
  return width / height;
}

export function isCanvasNearlyBlack(
  context: Pick<CanvasRenderingContext2D, "getImageData">,
  width: number,
  height: number,
) {
  const pixels = context.getImageData(0, 0, width, height).data;
  let brightPixels = 0;

  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index] + pixels[index + 1] + pixels[index + 2] > 36) {
      brightPixels += 1;
    }
  }

  return brightPixels / (width * height) < 0.01;
}
