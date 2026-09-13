function targetRate(targetHeight) {
  return targetHeight === 1440
    ? { targetWidth: 2560, targetHeight: 1440, maxrate: "15M", bufsize: "30M" }
    : { targetWidth: 3840, targetHeight: 2160, maxrate: "25M", bufsize: "50M" };
}

export function nextCastEnhancementPlan(plan, reason, capabilities = {}) {
  if (!plan) return null;
  if (reason === "deviceRejected") {
    if (plan.encoder === "hevc" && capabilities.encoders?.h264) return { ...plan, encoder: "h264" };
    return null;
  }
  if (reason === "receiverStalled") {
    return plan.targetHeight > 1440 ? { ...plan, ...targetRate(1440) } : null;
  }
  if (reason === "transcodeTooSlow") {
    if (plan.targetHeight > 1440) return { ...plan, ...targetRate(1440) };
    if (plan.shaderPath) return { ...plan, shaderPath: null };
    return null;
  }
  return null;
}

export function castEnhancementBitrateBudgetKbps(plan) {
  const match = /^(\d+(?:\.\d+)?)M$/i.exec(String(plan?.maxrate || ""));
  return match ? Number(match[1]) * 1000 : 0;
}

export function shouldDegradeForReceiverStall({
  plan,
  receiverEverAdvanced,
  lastReceiverProgressAt,
  transfer,
  outputBitrateKbps,
  now,
  stallMs = 10_000,
  minimumBackpressureCount = 2,
  bitratePressureRatio = 0.8,
}) {
  const budget = castEnhancementBitrateBudgetKbps(plan);
  return Boolean(
    plan
    && receiverEverAdvanced
    && now - lastReceiverProgressAt >= stallMs
    && transfer?.backpressureCount >= minimumBackpressureCount
    && now - transfer.lastBackpressureAt <= stallMs
    && budget > 0
    && outputBitrateKbps >= budget * bitratePressureRatio,
  );
}
