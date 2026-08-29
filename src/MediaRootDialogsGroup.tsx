import type { ComponentProps } from "react";

import { FolderAccessDialog } from "./FolderAccessDialog";
import {
  ExistingMediaRootDialog,
  MediaRootLabelDialog,
  MediaRootLocalPathDialogView,
} from "./MediaRootPromptDialogs";

type MediaRootDialogsGroupProps = {
  existingRoot: Omit<ComponentProps<typeof ExistingMediaRootDialog>, "isOpen"> | null;
  folderAccess: ComponentProps<typeof FolderAccessDialog>;
  label: Omit<ComponentProps<typeof MediaRootLabelDialog>, "isOpen"> | null;
  localPath: Omit<ComponentProps<typeof MediaRootLocalPathDialogView>, "isOpen"> | null;
};

export function MediaRootDialogsGroup({
  existingRoot,
  folderAccess,
  label,
  localPath,
}: MediaRootDialogsGroupProps) {
  return (
    <>
      <MediaRootLabelDialog
        isOpen={Boolean(label)}
        directoryName={label?.directoryName ?? ""}
        mediaKind={label?.mediaKind}
        value={label?.value ?? ""}
        onClose={label?.onClose ?? (() => undefined)}
        onSubmit={label?.onSubmit ?? (() => undefined)}
        onValueChange={label?.onValueChange ?? (() => undefined)}
      />
      <ExistingMediaRootDialog
        isOpen={Boolean(existingRoot)}
        directoryName={existingRoot?.directoryName ?? ""}
        mediaRootLabel={existingRoot?.mediaRootLabel ?? ""}
        mediaKind={existingRoot?.mediaKind}
        onCancel={existingRoot?.onCancel ?? (() => undefined)}
        onRescan={existingRoot?.onRescan ?? (() => undefined)}
      />
      <MediaRootLocalPathDialogView
        isOpen={Boolean(localPath)}
        root={localPath?.root ?? { id: "", label: "", basename: "", path: "" }}
        value={localPath?.value ?? ""}
        error={localPath?.error ?? ""}
        isSaving={localPath?.isSaving ?? false}
        onClose={localPath?.onClose ?? (() => undefined)}
        onSubmit={localPath?.onSubmit ?? (() => undefined)}
        onValueChange={localPath?.onValueChange ?? (() => undefined)}
      />
      <FolderAccessDialog {...folderAccess} />
    </>
  );
}
