import { normalizeMediaRoots } from "./mediaRoots.mjs";

export const defaultAppConfig = { server: { port: 3001 }, media: { roots: [] }, photoAlbums: { roots: [] } };

export function createPublicLocalConfig(config, tools, env = {}, ladaAvailable = false) {
  const roots = normalizeMediaRoots(config).map((root) => ({
    id: root.id,
    label: root.label,
    basename: root.basename,
    path: root.path,
    source: root.source,
    localPath: root.localPath,
    homeMode: root.homeMode,
  }));
  return {
    mediaRoots: roots,
    ffmpeg: tools,
    lada: { available: Boolean(ladaAvailable) },
    ai: {
      configured: Boolean(env.DEEPSEEK_API_KEY),
      model: env.DEEPSEEK_MODEL || "deepseek-chat",
    },
    bangumi: {
      configured: Boolean(env.BANGUMI_USER_AGENT && env.BANGUMI_ACCESS_TOKEN),
      proxyConfigured: Boolean(env.BANGUMI_LENS_PROXY),
    },
  };
}
