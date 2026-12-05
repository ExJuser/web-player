import { useEffect, useRef, useState } from "react";
import { readPhotoImageFile } from "./photoAlbumScan";
import { clearPhotoDecodeFailure } from "./photoFileStatus";
import { prunePhotoObjectUrlCache, type PhotoObjectUrlCacheMetadata } from "./photoObjectUrlCache";
import {
  buildPhotoViewerLoadPlan,
  getPhotoViewerDecodeIndexes,
  isPhotoViewerFastNavigation,
  type PhotoViewerPosition,
} from "./photoViewerPrefetch";
import type { ObjectUrlStore } from "./useObjectUrlStore";
import type { ActiveView, FileSystemDirectoryHandle, PhotoAlbum, PhotoAlbumImage } from "./playerTypes";

const photoViewerFileLoadConcurrency = 2;

type MutableRef<T> = {
  current: T;
};

type UsePhotoObjectUrlsParams = {
  activeView: ActiveView;
  currentPhotoIndex: number;
  decodedPhotoImageIdsRef: MutableRef<Set<string>>;
  pagedPhotoAlbums: PhotoAlbum[];
  /** 首页「最近在读」那几本的封面：首页不是看图视图，得单独让它们进预取。 */
  homeResumeAlbums: PhotoAlbum[];
  photoAlbumCoverPreferences: Record<string, string>;
  photoAlbumDirectoriesRef: MutableRef<Record<string, FileSystemDirectoryHandle>>;
  photoImageFilePromisesRef: MutableRef<Record<string, Promise<File | null>>>;
  photoObjectUrlAccessRef: MutableRef<Record<string, number>>;
  photoObjectUrlMetadataRef: MutableRef<PhotoObjectUrlCacheMetadata>;
  /** 对象 URL 表的唯一真相（ref 与 state 由它一起更新，见 useObjectUrlStore）。 */
  objectUrls: ObjectUrlStore;
  /** 每次自增都会重跑读取：用于"重新加载"这类重试，不必整页刷新。 */
  retryToken: number;
  isDoublePage?: boolean;
  selectedPhotoAlbum: PhotoAlbum | null;
  viewerScrollDirectionRef: MutableRef<-1 | 0 | 1>;
};

export function usePhotoObjectUrls({
  activeView,
  currentPhotoIndex,
  decodedPhotoImageIdsRef,
  pagedPhotoAlbums,
  homeResumeAlbums,
  photoAlbumCoverPreferences,
  photoAlbumDirectoriesRef,
  photoImageFilePromisesRef,
  photoObjectUrlAccessRef,
  photoObjectUrlMetadataRef,
  objectUrls,
  retryToken,
  isDoublePage = false,
  selectedPhotoAlbum,
  viewerScrollDirectionRef,
}: UsePhotoObjectUrlsParams) {
  const viewerPositionRef = useRef<PhotoViewerPosition | null>(null);
  const viewerObjectUrlIdsRef = useRef<{ albumId: string; imageIds: Set<string> } | null>(null);
  const loadRunIdRef = useRef(0);
  const { apply: applyPhotoObjectUrls, read: readPhotoObjectUrls, urls: photoObjectUrls } = objectUrls;
  // 读取失败的图片 id：阅读页/单页舞台据此把"加载中…"换成如实的"暂时无法读取"，
  // 而不是永远转圈，也不是把"读不到"说成"没有可显示的图片"。
  const [photoImageLoadFailures, setPhotoImageLoadFailures] = useState<ReadonlySet<string>>(() => new Set());
  const [isPageVisible, setIsPageVisible] = useState(() => document.visibilityState !== "hidden");

  useEffect(() => {
    const handleVisibilityChange = () => setIsPageVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  useEffect(() => {
    const runId = ++loadRunIdRef.current;
    const neededImages = new Map<string, PhotoAlbumImage>();
    const rememberNeededImage = (image?: PhotoAlbumImage | null) => {
      // 压缩包里的页没有 file、也没有可用的目录路径，靠 archiveFile + archiveEntryName 现取。
      if (image && !image.url && (image.file || image.archiveFile || photoAlbumDirectoriesRef.current[image.mediaRootId])) {
        neededImages.set(image.id, image);
      }
    };

    if (activeView === "photos") {
      if (isPageVisible) {
        pagedPhotoAlbums.forEach((album) => {
          rememberNeededImage(album.images.find((image) => image.id === photoAlbumCoverPreferences[album.id]) ?? album.images[0]);
        });
      }
    } else if (activeView === "home") {
      // 首页「最近在读」的书也要有封面：远程库直接吃 url，浏览器句柄库与压缩包靠这里现读。
      if (isPageVisible) {
        homeResumeAlbums.forEach((album) => {
          rememberNeededImage(album.images.find((image) => image.id === photoAlbumCoverPreferences[album.id]) ?? album.images[0]);
        });
      }
    } else if (activeView === "photoViewer" && selectedPhotoAlbum) {
      const loadPlan = buildPhotoViewerLoadPlan({
        albumId: selectedPhotoAlbum.id,
        currentIndex: currentPhotoIndex,
        imageCount: selectedPhotoAlbum.images.length,
        isDoublePage,
        isPageVisible,
        now: performance.now(),
        previousPosition: viewerPositionRef.current,
        scrollDirection: viewerScrollDirectionRef.current,
      });
      viewerPositionRef.current = loadPlan.position;
      for (const index of loadPlan.warmIndexes) {
        rememberNeededImage(selectedPhotoAlbum.images[index]);
      }
    } else {
      viewerPositionRef.current = null;
    }

    const nextUrls = { ...readPhotoObjectUrls() };
    let didChange = false;
    const missingImages: PhotoAlbumImage[] = [];
    const previousViewerUrls = viewerObjectUrlIdsRef.current;
    const isSameViewerAlbum = activeView === "photoViewer"
      && selectedPhotoAlbum?.id === previousViewerUrls?.albumId;
    if (previousViewerUrls && !isSameViewerAlbum) {
      previousViewerUrls.imageIds.forEach((id) => {
        if (!nextUrls[id] || neededImages.has(id)) return;
        URL.revokeObjectURL(nextUrls[id]);
        delete nextUrls[id];
        delete photoObjectUrlAccessRef.current[id];
        delete photoObjectUrlMetadataRef.current[id];
        decodedPhotoImageIdsRef.current.delete(id);
        didChange = true;
      });
    }
    if (activeView === "photoViewer" && selectedPhotoAlbum) {
      const imageIds = isSameViewerAlbum && previousViewerUrls
        ? previousViewerUrls.imageIds
        : new Set<string>();
      neededImages.forEach((_, id) => imageIds.add(id));
      viewerObjectUrlIdsRef.current = { albumId: selectedPhotoAlbum.id, imageIds };
    } else {
      viewerObjectUrlIdsRef.current = null;
    }

    neededImages.forEach((image, id) => {
      if (nextUrls[id]) {
        const now = Date.now();
        photoObjectUrlAccessRef.current[id] = now;
        const previousMetadata = photoObjectUrlMetadataRef.current[id];
        photoObjectUrlMetadataRef.current[id] = previousMetadata
          ? { ...previousMetadata, lastAccessedAt: now }
          : { bytes: image.file?.size ?? image.size, createdAt: now, decoded: false, lastAccessedAt: now };
        return;
      }
      if (image.file) {
        nextUrls[id] = URL.createObjectURL(image.file);
        // 又有可用的 URL 了：清掉旧的解码失败标记，让它重新获得一次解码机会。
        clearPhotoDecodeFailure(image);
        setPhotoImageLoadFailures((current) => {
          if (!current.has(image.id)) return current;
          const next = new Set(current);
          next.delete(image.id);
          return next;
        });
        const now = Date.now();
        photoObjectUrlAccessRef.current[id] = now;
        photoObjectUrlMetadataRef.current[id] = { bytes: image.file.size, createdAt: now, decoded: false, lastAccessedAt: now };
        didChange = true;
      } else if (image.archiveFile || photoAlbumDirectoriesRef.current[image.mediaRootId]) {
        missingImages.push(image);
      }
    });

    const prunedUrls = prunePhotoObjectUrlCache(
      nextUrls,
      photoObjectUrlAccessRef.current,
      photoObjectUrlMetadataRef.current,
      new Set(neededImages.keys()),
      decodedPhotoImageIdsRef.current,
    );
    if (prunedUrls !== nextUrls) didChange = true;

    if (didChange) {
      applyPhotoObjectUrls(prunedUrls);
    }

    if (!missingImages.length) return;

    let isCancelled = false;
    const isStaleRun = () => isCancelled || loadRunIdRef.current !== runId;
    const loadMissingImage = async (image: PhotoAlbumImage) => {
      const directory = photoAlbumDirectoriesRef.current[image.mediaRootId] ?? null;
      if (!directory && !image.archiveFile) return;
      let filePromise = photoImageFilePromisesRef.current[image.id];
      if (!filePromise) {
        // 压缩包里的页走「切片 + 解压 + CRC 校验」，文件夹里的页走目录句柄取 File，出口统一。
        filePromise = readPhotoImageFile(image, directory).catch(() => null);
        photoImageFilePromisesRef.current[image.id] = filePromise;
      }
      const file = await filePromise;
      if (photoImageFilePromisesRef.current[image.id] === filePromise) {
        delete photoImageFilePromisesRef.current[image.id];
      }
      if (isStaleRun()) return;
      if (!file) {
        // 读不到就如实记下来：以前这里直接 return，界面只能一直显示"加载中…"。
        setPhotoImageLoadFailures((current) => {
          if (current.has(image.id)) return current;
          const next = new Set(current);
          next.add(image.id);
          return next;
        });
        return;
      }
      if (readPhotoObjectUrls()[image.id]) return;
      const url = URL.createObjectURL(file);
      clearPhotoDecodeFailure(image);
      setPhotoImageLoadFailures((current) => {
        if (!current.has(image.id)) return current;
        const next = new Set(current);
        next.delete(image.id);
        return next;
      });
      if (isStaleRun()) {
        URL.revokeObjectURL(url);
        return;
      }
      const now = Date.now();
      photoObjectUrlAccessRef.current[image.id] = now;
      photoObjectUrlMetadataRef.current[image.id] = { bytes: file.size, createdAt: now, decoded: false, lastAccessedAt: now };
      const cachedUrls = prunePhotoObjectUrlCache(
        {
          ...readPhotoObjectUrls(),
          [image.id]: url,
        },
        photoObjectUrlAccessRef.current,
        photoObjectUrlMetadataRef.current,
        new Set(neededImages.keys()),
        decodedPhotoImageIdsRef.current,
      );
      applyPhotoObjectUrls(cachedUrls);
    };
    const loadQueue = async () => {
      let nextIndex = 0;
      const worker = async () => {
        while (!isStaleRun() && nextIndex < missingImages.length) {
          const image = missingImages[nextIndex];
          nextIndex += 1;
          await loadMissingImage(image);
        }
      };
      await Promise.all(Array.from(
        { length: Math.min(photoViewerFileLoadConcurrency, missingImages.length) },
        () => worker(),
      ));
    };
    void loadQueue();

    return () => {
      isCancelled = true;
    };
  }, [
    activeView,
    currentPhotoIndex,
    decodedPhotoImageIdsRef,
    pagedPhotoAlbums,
    homeResumeAlbums,
    photoAlbumCoverPreferences,
    photoAlbumDirectoriesRef,
    photoImageFilePromisesRef,
    photoObjectUrlAccessRef,
    photoObjectUrlMetadataRef,
    isDoublePage,
    isPageVisible,
    retryToken,
    selectedPhotoAlbum,
    viewerScrollDirectionRef,
  ]);

  useEffect(() => {
    if (activeView !== "photoViewer" || !selectedPhotoAlbum || !isPageVisible) return;

    const position = viewerPositionRef.current?.albumId === selectedPhotoAlbum.id
      ? viewerPositionRef.current
      : null;
    const direction = position?.direction ?? 0;
    const isFastNavigation = isPhotoViewerFastNavigation(position?.averageStepMs ?? 0);
    for (const index of getPhotoViewerDecodeIndexes(currentPhotoIndex, selectedPhotoAlbum.images.length, direction, isFastNavigation, { isDoublePage })) {
      const image = selectedPhotoAlbum.images[index];
      const url = image?.url || photoObjectUrls[image?.id ?? ""];
      if (!image || !url || decodedPhotoImageIdsRef.current.has(image.id)) continue;

      const preloadImage = new Image();
      preloadImage.decoding = "async";
      preloadImage.src = url;
      if (preloadImage.decode) {
        void preloadImage.decode()
          .then(() => {
            decodedPhotoImageIdsRef.current.add(image.id);
            const metadata = photoObjectUrlMetadataRef.current[image.id];
            if (metadata) metadata.decoded = true;
          })
          .catch(() => undefined);
      } else {
        preloadImage.onload = () => {
          decodedPhotoImageIdsRef.current.add(image.id);
          const metadata = photoObjectUrlMetadataRef.current[image.id];
          if (metadata) metadata.decoded = true;
        };
      }
    }
  }, [activeView, currentPhotoIndex, decodedPhotoImageIdsRef, isDoublePage, isPageVisible, photoObjectUrlMetadataRef, photoObjectUrls, selectedPhotoAlbum]);

  useEffect(() => {
    return () => {
      Object.values(readPhotoObjectUrls()).forEach((url) => URL.revokeObjectURL(url));
      applyPhotoObjectUrls({});
      photoObjectUrlAccessRef.current = {};
      photoObjectUrlMetadataRef.current = {};
      decodedPhotoImageIdsRef.current.clear();
    };
    // 依赖必须全是稳定引用：这里放任何"每次写入都换身份"的东西，清理函数就会在每次
    // URL 表变化时执行一次（把整张表释放掉），而不是只在卸载时执行。
  }, [applyPhotoObjectUrls, decodedPhotoImageIdsRef, photoObjectUrlAccessRef, photoObjectUrlMetadataRef, readPhotoObjectUrls]);

  return { photoImageLoadFailures };
}
