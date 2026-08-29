import { Link2, Unlink } from "lucide-react";
import { useEffect, useState } from "react";

import type { VideoItem, VideoVersionRelationGroup, VideoVersionRelationMember, VideoVersionRole } from "./playerTypes";

type VideoVersionRelationDialogProps = {
  group: VideoVersionRelationGroup | null;
  videosById: ReadonlyMap<string, VideoItem>;
  isSaving: boolean;
  error: string;
  onClose: () => void;
  onRemove: (videoId: string) => void;
  onSave: (group: VideoVersionRelationGroup) => void;
};

const roleOptions: Array<{ value: VideoVersionRole; label: string }> = [
  { value: "original", label: "原版" },
  { value: "edit", label: "剪辑版" },
  { value: "restored", label: "修复版" },
];

function roleLabel(role: VideoVersionRole) {
  return roleOptions.find((option) => option.value === role)?.label ?? role;
}

export function VideoVersionRelationDialog({ group, videosById, isSaving, error, onClose, onRemove, onSave }: VideoVersionRelationDialogProps) {
  const [members, setMembers] = useState<VideoVersionRelationMember[]>([]);
  const [sourceVideoId, setSourceVideoId] = useState<string | null>(null);

  useEffect(() => {
    setMembers(group?.members.map((member) => ({ ...member })) ?? []);
    setSourceVideoId(group?.sourceVideoId ?? null);
  }, [group]);

  if (!group) return null;

  const updateRole = (videoId: string, role: VideoVersionRole) => {
    setMembers((current) => current.map((member) => member.videoId === videoId ? { ...member, role, source: "manual" } : member));
    if (role === "original") setSourceVideoId(videoId);
  };

  const save = () => onSave({
    ...group,
    confidence: "manual",
    sourceVideoId,
    members: members.map((member) => ({ ...member, source: "manual" })),
    updatedAt: Date.now(),
  });

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="compatible-media-dialog video-version-relation-dialog" role="dialog" aria-modal="true" aria-labelledby="video-version-relation-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="dialog-icon"><Link2 size={28} /></div>
        <div className="dialog-copy">
          <h2 id="video-version-relation-title">管理影片版本关系</h2>
          <p>关系组优先使用人工设置；每个版本仍保留独立的播放进度、评分和标签。</p>
        </div>
        <div className="video-version-relation-list">
          {members.map((member) => {
            const video = videosById.get(member.videoId);
            return (
              <div className="video-version-relation-row" key={member.videoId}>
                <div>
                  <strong>{video?.name ?? "未扫描到的视频"}</strong>
                  <small>{video?.relativePath ?? member.videoId}</small>
                </div>
                <label>
                  <select aria-label={`${video?.name ?? "此影片"}的角色`} value={member.role} onChange={(event) => updateRole(member.videoId, event.target.value as VideoVersionRole)}>
                    {roleOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                {member.role === "original" ? (
                  sourceVideoId === member.videoId ? (
                    <span className="video-version-source-indicator" title="当前来源原版" aria-label="当前来源原版">
                      <Link2 size={15} aria-hidden="true" />来源
                    </span>
                  ) : (
                    <button className="icon-button video-version-source-button" type="button" title="设为来源原版" aria-label={`将${video?.name ?? "此影片"}设为来源原版`} onClick={() => setSourceVideoId(member.videoId)}>
                      <Link2 size={16} />
                    </button>
                  )
                ) : null}
                <button className="icon-button danger" type="button" title="移除关系成员" aria-label={`移除${video?.name ?? "此影片"}`} onClick={() => onRemove(member.videoId)}>
                  <Unlink size={16} />
                </button>
              </div>
            );
          })}
        </div>
        <small className="video-version-relation-confidence">当前来源：{group.confidence === "manual" ? "人工" : group.confidence === "explicit" ? "任务生成" : "文件名推断"}；{members.length} 个成员</small>
        {error ? <div className="lada-options-error" role="alert">{error}</div> : null}
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={onClose} disabled={isSaving}>取消</button>
          <button className="primary-button" type="button" onClick={save} disabled={isSaving || members.length < 2}>保存关系</button>
        </div>
      </section>
    </div>
  );
}

export function getVideoVersionRoleLabel(role: VideoVersionRole) {
  return roleLabel(role);
}
