// 与演员卡片的 2:3 竖幅一致：手动封面不再按影片缩略图的 16:9 裁切。
const actorCoverWidth = 480;
const actorCoverHeight = 720;
const maxActorCoverUploadBytes = 20 * 1024 * 1024;

/**
 * 竖幅裁切的纵向锚点。
 *
 * `center` 是原有行为，手动上传的封面保持居中；`top` 把取景框往上推，
 * 用来救横图/方图宣发照——人像居中时额头经常被切掉，往上留一点就能保住脸。
 * 数值是"可裁余量的比例"，0 会顶到图片上边缘，这里留一点余量避免裁出生硬的边。
 */
export type ActorCoverAnchor = "center" | "top";

export type ActorCoverCropOptions = {
  anchor?: ActorCoverAnchor;
};

const anchorOffsetRatio: Record<ActorCoverAnchor, number> = {
  center: 0.5,
  top: 0.2,
};

function resolveAnchorOffset(anchor: ActorCoverAnchor | undefined) {
  const ratio = anchorOffsetRatio[anchor ?? "center"] ?? anchorOffsetRatio.center;
  return Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : anchorOffsetRatio.center;
}

/** 把任意尺寸的位图裁成 480×720 竖幅 JPEG；上传与图库候选图共用这一份口径。 */
export async function createActorCoverBlobFromBitmap(bitmap: ImageBitmap, options: ActorCoverCropOptions = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = actorCoverWidth;
  canvas.height = actorCoverHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器无法处理封面图片。");

  const targetRatio = actorCoverWidth / actorCoverHeight;
  const sourceRatio = bitmap.width / bitmap.height;
  const sourceWidth = sourceRatio > targetRatio ? bitmap.height * targetRatio : bitmap.width;
  const sourceHeight = sourceRatio > targetRatio ? bitmap.height : bitmap.width / targetRatio;
  // 横向总是居中；纵向按锚点取，`top` 时把余量更多地留在下方。
  const sourceX = (bitmap.width - sourceWidth) / 2;
  const sourceY = (bitmap.height - sourceHeight) * resolveAnchorOffset(options.anchor);
  context.fillStyle = "#111827";
  context.fillRect(0, 0, actorCoverWidth, actorCoverHeight);
  context.drawImage(bitmap, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, actorCoverWidth, actorCoverHeight);

  return await new Promise<Blob>((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error("封面图片压缩失败。")),
    "image/jpeg",
    0.86,
  ));
}

async function decodeImageBlob(blob: Blob) {
  if (typeof createImageBitmap === "function") return await createImageBitmap(blob);
  // Safari 旧版没有 createImageBitmap(Blob)：退回 <img> 解码。
  const url = URL.createObjectURL(blob);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("封面图片解码失败。"));
      element.src = url;
    });
    return await createImageBitmap(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 本地上传的封面：体积与类型先校验，再裁成 2:3。 */
export async function createUploadedActorCoverBlob(file: File, options: ActorCoverCropOptions = {}) {
  if (!file.type.startsWith("image/")) throw new Error("请选择有效的图片文件。");
  if (file.size > maxActorCoverUploadBytes) throw new Error("封面图片不能超过 20 MB。");

  const bitmap = await decodeImageBlob(file);
  try {
    return await createActorCoverBlobFromBitmap(bitmap, options);
  } finally {
    bitmap.close();
  }
}

/**
 * 服务端图库（Amane 候选图、Gfriends 官图）的封面：同样走一次 2:3 裁切，
 * 保证落盘的封面和本地上传的产物完全同规格。
 */
export async function createRemoteActorCoverBlob(url: string, options: ActorCoverCropOptions = {}) {
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) throw new Error("候选图片读取失败。");
  const blob = await response.blob();
  if (!blob.size) throw new Error("候选图片为空。");
  if (blob.size > maxActorCoverUploadBytes) throw new Error("候选图片不能超过 20 MB。");
  return await createActorCoverBlob(blob, options);
}

/** 手头已有图片 Blob（例如影片缩略图）时的统一入口。 */
export async function createActorCoverBlob(source: Blob, options: ActorCoverCropOptions = {}) {
  const bitmap = await decodeImageBlob(source);
  try {
    return await createActorCoverBlobFromBitmap(bitmap, options);
  } finally {
    bitmap.close();
  }
}
