import type { ComponentProps } from "react";

import { FolderAccessDialog } from "./FolderAccessDialog";
import {
  ExistingMediaRootDialog,
  MediaRootLabelDialog,
  MediaRootEditDialogView,
} from "./MediaRootPromptDialogs";

type MediaRootDialogsGroupProps = {
  existingRoot: Omit<ComponentProps<typeof ExistingMediaRootDialog>, "isOpen"> | null;
  folderAccess: ComponentProps<typeof FolderAccessDialog>;
  label: Omit<ComponentProps<typeof MediaRootLabelDialog>, "isOpen"> | null;
  edit: Omit<ComponentProps<typeof MediaRootEditDialogView>, "isOpen"> | null;
};

export function MediaRootDialogsGroup({
  existingRoot,
  folderAccess,
  label,
  edit,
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
      <MediaRootEditDialogView
        isOpen={Boolean(edit)}
        root={edit?.root ?? { id: "", label: "", basename: "", path: "" }}
        label={edit?.label ?? ""}
        serverPath={edit?.serverPath ?? ""}
        error={edit?.error ?? ""}
        isSaving={edit?.isSaving ?? false}
        onClose={edit?.onClose ?? (() => undefined)}
        onSubmit={edit?.onSubmit ?? (() => undefined)}
        onLabelChange={edit?.onLabelChange ?? (() => undefined)}
        onServerPathChange={edit?.onServerPathChange ?? (() => undefined)}
      />
      <FolderAccessDialog {...folderAccess} />
    </>
  );
}
