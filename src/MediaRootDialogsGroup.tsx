import type { ComponentProps } from "react";

import { FolderAccessDialog } from "./FolderAccessDialog";
import {
  AmbiguousMediaRootDialog,
  ExistingMediaRootDialog,
  MediaRootLabelDialog,
  MediaRootEditDialogView,
} from "./MediaRootPromptDialogs";

type MediaRootDialogsGroupProps = {
  ambiguousRoot: Omit<ComponentProps<typeof AmbiguousMediaRootDialog>, "isOpen"> | null;
  existingRoot: Omit<ComponentProps<typeof ExistingMediaRootDialog>, "isOpen"> | null;
  folderAccess: ComponentProps<typeof FolderAccessDialog>;
  label: Omit<ComponentProps<typeof MediaRootLabelDialog>, "isOpen"> | null;
  edit: Omit<ComponentProps<typeof MediaRootEditDialogView>, "isOpen"> | null;
};

export function MediaRootDialogsGroup({
  ambiguousRoot,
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
      <AmbiguousMediaRootDialog
        isOpen={Boolean(ambiguousRoot)}
        directoryName={ambiguousRoot?.directoryName ?? ""}
        candidates={ambiguousRoot?.candidates ?? []}
        onCancel={ambiguousRoot?.onCancel ?? (() => undefined)}
        onRescanExisting={ambiguousRoot?.onRescanExisting ?? (() => undefined)}
        onAddNew={ambiguousRoot?.onAddNew ?? (() => undefined)}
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
