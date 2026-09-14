import { ArrowLeft, ArrowRight, ArrowUp, Copy, FolderOpen } from "lucide-react";

import type { CleanupBrowseResponse } from "./libraryCleanup";
import type { CleanupLocation, CleanupViewMode } from "./libraryCleanupLocation";

type Props = {
  browse: CleanupBrowseResponse | null;
  view: CleanupViewMode;
  canGoBack: boolean;
  canGoForward: boolean;
  currentPath: string;
  onNavigate: (location: CleanupLocation) => void;
  onBack: () => void;
  onForward: () => void;
  onUp: () => void;
  onViewChange: (view: CleanupViewMode) => void;
  onCopyPath: () => void;
  onOpenDirectory: () => void;
};

export function LibraryCleanupLocationBar(props: Props) {
  const { browse } = props;
  return (
    <div className="library-cleanup-location-bar" aria-label="目录导航">
      <div className="library-cleanup-history-actions">
        <button type="button" className="text-button" disabled={!props.canGoBack} title="后退" onClick={props.onBack}><ArrowLeft size={16} /></button>
        <button type="button" className="text-button" disabled={!props.canGoForward} title="前进" onClick={props.onForward}><ArrowRight size={16} /></button>
        <button type="button" className="text-button" disabled={!browse?.parent} title="上一级" onClick={props.onUp}><ArrowUp size={16} /></button>
      </div>
      <nav className="library-cleanup-breadcrumbs" aria-label="当前位置">
        {(browse?.breadcrumbs ?? []).map((crumb, index) => (
          <span key={`${crumb.label}-${index}`}>
            {index ? <span aria-hidden="true">›</span> : null}
            <button type="button" className="text-button" onClick={() => props.onNavigate(crumb.location)}>{crumb.label}</button>
          </span>
        ))}
      </nav>
      <div className="library-cleanup-location-actions">
        <div className="library-cleanup-view-switch" role="group" aria-label="清理视图">
          <button type="button" className={props.view === "folders" ? "is-active" : ""} onClick={() => props.onViewChange("folders")}>文件夹</button>
          <button type="button" className={props.view === "list" ? "is-active" : ""} onClick={() => props.onViewChange("list")}>清单</button>
        </div>
        <button type="button" className="text-button" disabled={!props.currentPath} title="复制当前路径" onClick={props.onCopyPath}><Copy size={15} />复制路径</button>
        <button type="button" className="text-button" disabled={!browse?.capabilities.canOpenDirectory} title={browse?.capabilities.openDirectoryDisabledReason ?? "打开当前文件夹"} onClick={props.onOpenDirectory}><FolderOpen size={15} />打开</button>
      </div>
    </div>
  );
}
