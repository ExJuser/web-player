import { Images, Search, X } from "lucide-react";
import type { KeyboardEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";

import { moveListboxIndex, type ListboxNavigationKey } from "./listboxNavigation";
import type { PhotoAlbum } from "./playerTypes";

export type PhotoAlbumSearchResult = {
  album: PhotoAlbum;
  coverImageUrl: string;
  tags: string[];
};

type PhotoAlbumSearchRowProps = {
  query: string;
  resultCount: number;
  results: PhotoAlbumSearchResult[];
  onChange: (query: string) => void;
  onClear: () => void;
  onSubmit: () => void;
  onSelect: (album: PhotoAlbum) => void;
};

export function PhotoAlbumSearchRow({ query, resultCount, results, onChange, onClear, onSubmit, onSelect }: PhotoAlbumSearchRowProps) {
  const [isFocused, setIsFocused] = useState(false);
  const [activeSearchIndex, setActiveSearchIndex] = useState(-1);
  const isComposingRef = useRef(false);
  const searchOptionIdPrefix = `photo-search-option-${useId().replace(/:/g, "")}`;
  const hasQuery = Boolean(query.trim());
  const resultIds = results.map(({ album }) => album.id).join("\u0000");
  const activeSearchOptionId = activeSearchIndex >= 0 && activeSearchIndex < results.length
    ? `${searchOptionIdPrefix}-${activeSearchIndex}`
    : undefined;

  useEffect(() => {
    setActiveSearchIndex(-1);
  }, [query, resultCount, resultIds]);

  useEffect(() => {
    if (!activeSearchOptionId) return;
    document.getElementById(activeSearchOptionId)?.scrollIntoView({ block: "nearest" });
  }, [activeSearchOptionId]);

  const selectSearchResult = (album: PhotoAlbum) => {
    setActiveSearchIndex(-1);
    setIsFocused(false);
    onSelect(album);
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || isComposingRef.current || event.key === "Process") return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (results.length) {
        event.preventDefault();
        setActiveSearchIndex(moveListboxIndex(activeSearchIndex, results.length, event.key as ListboxNavigationKey));
      }
      return;
    }
    if ((event.key === "Home" || event.key === "End") && activeSearchIndex >= 0 && results.length) {
      event.preventDefault();
      setActiveSearchIndex(moveListboxIndex(activeSearchIndex, results.length, event.key as ListboxNavigationKey));
      return;
    }
    if (event.key === "Enter" && activeSearchIndex >= 0 && results[activeSearchIndex]) {
      event.preventDefault();
      selectSearchResult(results[activeSearchIndex].album);
      return;
    }
    if (event.key === "Escape" && isFocused && hasQuery) {
      event.preventDefault();
      setActiveSearchIndex(-1);
      setIsFocused(false);
    }
  };

  return (
    <form
      className="photo-search-row"
      role="search"
      aria-label="搜索图集"
      onFocus={() => setIsFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setActiveSearchIndex(-1);
          setIsFocused(false);
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
        setActiveSearchIndex(-1);
        setIsFocused(false);
        event.currentTarget.querySelector("input")?.blur();
      }}
    >
      <Search size={17} />
      <input
        type="search"
        value={query}
        placeholder="搜索图集、路径或标签"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleSearchKeyDown}
        onCompositionStart={() => { isComposingRef.current = true; }}
        onCompositionEnd={() => { isComposingRef.current = false; }}
        role="combobox"
        aria-autocomplete="list"
        aria-controls="photo-search-results"
        aria-expanded={isFocused && hasQuery}
        aria-activedescendant={activeSearchOptionId}
      />
      {hasQuery ? <div className="photo-search-actions"><span role="status" aria-live="polite" aria-label={`${resultCount} 个结果`}>{resultCount}</span><button className="icon-button" type="button" onMouseDown={(event) => event.preventDefault()} onClick={onClear} aria-label="清空看图搜索" title="清空搜索"><X size={16} /></button></div> : null}
      {isFocused && hasQuery ? (
        <div className="photo-search-results custom-scrollbar" id="photo-search-results" role="listbox" aria-label="图集搜索结果">
          {results.length ? results.map(({ album, coverImageUrl, tags }, index) => (
            <button className={`photo-search-result${activeSearchIndex === index ? " is-active" : ""}`} id={`${searchOptionIdPrefix}-${index}`} key={album.id} type="button" role="option" aria-selected={activeSearchIndex === index} tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setActiveSearchIndex(index)} onClick={() => selectSearchResult(album)}>
              <span className={`photo-search-thumbnail${coverImageUrl ? " has-image" : ""}`} aria-hidden="true">{coverImageUrl ? <img src={coverImageUrl} alt="" decoding="async" loading="lazy" draggable={false} /> : <Images size={24} />}</span>
              <span className="photo-search-result-body">
                <strong>{album.title}</strong>
                <small>{album.mediaRootLabel} · {album.relativePath || "根目录"}</small>
                <span className="photo-search-result-tags">{tags.slice(0, 5).map((tag) => <i key={normalizeKey(tag)}>{tag}</i>)}</span>
                <small>{album.imageCount} 张图片</small>
              </span>
            </button>
          )) : <div className="home-top-search-status" role="status" aria-live="polite">没有找到匹配图集</div>}
        </div>
      ) : null}
    </form>
  );
}

function normalizeKey(value: string) {
  return value.normalize("NFKC").trim().toLocaleLowerCase();
}
