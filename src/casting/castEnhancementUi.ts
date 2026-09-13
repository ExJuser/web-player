import type { CastEnhancementCapabilities, CastSession } from "./castTypes";

const reasonLabels: Record<string, string> = {
  alreadyAtTarget: "片源已达到目标分辨率",
  capabilityProbeFailed: "无法完成本机能力检测",
  deviceRejected: "电视拒绝了当前增强编码组合",
  enhanceBusy: "另一投屏会话正在使用显卡增强",
  enhanceUnsupported: "当前环境不支持实时增强",
  hdrUnsupported: "HDR 或 10-bit 片源暂不启用增强",
  idleContinuousRequired: "挂机连续流不可用，无法启用增强",
  mediaProbeRequired: "无法读取片源分辨率",
  noEligibleSegments: "队列里没有可以进入增强流的片段",
  nvencUnavailable: "未检测到可用的 NVIDIA 硬件编码器",
  receiverStalled: "接收端持续拥塞，播放位置停止推进",
  shaderUnavailable: "增强着色器无法运行",
  transcodeFailed: "实时增强转码异常",
  transcodeTooSlow: "显卡处理速度持续低于实时播放需求",
  vulkanUnavailable: "未检测到可用的 Vulkan 图形能力",
};

export function describeCastEnhancementReason(reason?: string | null) {
  if (!reason) return "未知原因";
  return reasonLabels[reason] ?? reason;
}

export function describeCastEnhancementCapability(capabilities: CastEnhancementCapabilities | null) {
  if (!capabilities) return "正在检测本机显卡能力…";
  if (capabilities.available) return "由本机 NVIDIA 显卡实时处理，仅影响 DLNA 投屏。";
  return `当前不可用：${describeCastEnhancementReason(capabilities.reason)}`;
}

export function formatCastEnhancementStatus(enhance: CastSession["enhance"]) {
  if (!enhance || enhance.requestedMode === "off") return "增强已关闭";
  if (!enhance.active) return `已降级为原画 · ${describeCastEnhancementReason(enhance.degradedReason)}`;
  const details = ["增强中"];
  if (enhance.targetHeight) details.push(enhance.targetHeight >= 2160 ? "4K" : `${enhance.targetHeight}p`);
  // 挂机口径：实时播放没有"总量"，用"已切好的段数 / 可增强段数"表达进展，再给出本段编码速度。
  // 分母必须是**可增强**的段数：被 HDR/10-bit 排除的段永远切不出来，拿队列总数当分母就是一个到不了的数字。
  if (Number.isFinite(enhance.preparedSegments) && Number.isFinite(enhance.plannedSegments)) {
    const total = Number.isFinite(enhance.eligibleSegments) ? enhance.eligibleSegments : enhance.plannedSegments;
    details.push(`已备 ${enhance.preparedSegments}/${total} 段`);
    if (Number.isFinite(enhance.segmentSeconds)) details.push(`本段 ${Math.max(0, Math.round(enhance.segmentSeconds ?? 0))}s`);
  } else if (Number.isFinite(enhance.speed)) {
    details.push(`${enhance.speed?.toFixed(1)}x`);
  }
  if (Number.isFinite(enhance.bitrate)) details.push(`${enhance.bitrate?.toFixed(1)} Mbps`);
  if (Number.isFinite(enhance.elapsedSeconds)) details.push(`运行 ${Math.max(0, Math.floor(enhance.elapsedSeconds ?? 0))}s`);
  if (Number.isFinite(enhance.ineligibleSegments) && (enhance.ineligibleSegments ?? 0) > 0) {
    details.push(`跳过 ${enhance.ineligibleSegments} 段`);
  }
  if (enhance.degradedReason) details.push(`已降档：${describeCastEnhancementReason(enhance.degradedReason)}`);
  return details.join(" · ");
}
