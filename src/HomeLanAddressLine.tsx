/**
 * 首页侧栏底部那行"局域网地址"。
 *
 * 存在的理由很朴素：每次要在手机上打开都得先查一次本机 IP。这里把服务端算好的
 * 地址原样列出来，点一下复制就能发到别的设备上。
 *
 * 三条降落规则：接口拿不到就整行不渲染（它只是省事用的，不能成为首页的噪音）；
 * 复制失败就地提示、不弹窗；`--local` 时如实说"仅本机可访问"，不列一堆连不上的地址。
 */
import { Check, Copy, Wifi } from "lucide-react";
import { useEffect, useState } from "react";

import { writeClipboardText } from "./clipboardText";
import { fetchLocalNetworkInfo, localNetworkUrls, type LocalNetworkInfo } from "./localNetworkClient";

type CopyState = "idle" | "copied" | "failed";

export function HomeLanAddressLine() {
  const [info, setInfo] = useState<LocalNetworkInfo | null>(null);
  const [copyState, setCopyState] = useState<CopyState>("idle");

  useEffect(() => {
    const controller = new AbortController();
    fetchLocalNetworkInfo(controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setInfo(next);
      })
      .catch(() => {
        // 接口挂了/还没起来：这行直接不出现，首页其它部分照旧。
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (copyState === "idle") return;
    const timer = window.setTimeout(() => setCopyState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  if (!info) return null;

  const urls = localNetworkUrls(info);
  const copyTarget = urls.length > 0 ? urls.join("\n") : info.localUrl;

  async function handleCopy() {
    if (!copyTarget) return;
    setCopyState((await writeClipboardText(copyTarget)) ? "copied" : "failed");
  }

  return (
    <div className="home-lan-address">
      <span className="home-lan-address-icon" aria-hidden="true">
        <Wifi size={13} />
      </span>
      {info.lanEnabled ? (
        urls.length > 0 ? (
          <button
            className="home-lan-address-button"
            type="button"
            onClick={() => void handleCopy()}
            title={`点击复制：${urls.join("  ")}`}
          >
            <span className="home-lan-address-text">{urls.join("  ")}</span>
            <span className="home-lan-address-action" aria-hidden="true">
              {copyState === "copied" ? <Check size={12} /> : <Copy size={12} />}
            </span>
          </button>
        ) : (
          <span className="home-lan-address-text">未发现局域网地址</span>
        )
      ) : (
        <span className="home-lan-address-text">仅本机可访问 {info.localUrl}</span>
      )}
      {copyState === "copied" ? <span className="home-lan-address-hint">已复制</span> : null}
      {copyState === "failed" ? <span className="home-lan-address-hint">复制失败，请手动选中地址</span> : null}
    </div>
  );
}
