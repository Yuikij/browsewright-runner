import { useCallback, useEffect, useRef, useState } from "react"
import { resolveUrl, resolveWebSocketUrl } from "../utils"
import { t } from "../../i18n/index.js"
import type { LiveViewportState } from "@browsewright/shared"
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card"

export type BrowserFrameProps = {
  title: string
  url?: string
  viewport?: string
  replayVideoUrl?: string
  replayVideos?: Array<{ url: string; name: string; primary?: boolean; merged?: boolean }>
  liveViewport?: LiveViewportState
  emptyText: string
  noCard?: boolean
  className?: string
  contentClassName?: string
  imageClassName?: string
  onImageClick?: (e: React.MouseEvent<HTMLImageElement>) => void
  /** 全屏视图里悬浮在画面上方的内容（如可折叠状态栏）。 */
  fullscreenExtras?: React.ReactNode
  /** 提供后，头部全屏按钮改为调用该回调（由外层容器接管全屏，例如沙盒整体全屏）。 */
  onRequestFullscreen?: () => void
  /** 当前回放视频播放结束时的回调（用于多步骤任务自动连播）。 */
  onReplayEnded?: () => void
  /** 实时画面首帧到达前的状态说明文字。 */
  liveStatusText?: string
}

export function BrowserFrame({
  title,
  url,
  viewport,
  replayVideoUrl,
  replayVideos,
  liveViewport,
  emptyText,
  noCard = false,
  className = "",
  contentClassName = "",
  imageClassName = "",
  onImageClick,
  fullscreenExtras,
  onRequestFullscreen,
  onReplayEnded,
  liveStatusText,
}: BrowserFrameProps) {
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [hasLiveFrame, setHasLiveFrame] = useState(false)
  const inlineCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const fullscreenCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const fullscreenContainerRef = useRef<HTMLDivElement | null>(null)
  const lastFrameRef = useRef<HTMLImageElement | null>(null)
  const frameSizeRef = useRef<{ width?: number; height?: number }>({})
  const replayVideoRef = useRef<HTMLVideoElement | null>(null)
  const playbackRateRef = useRef<number>(1)
  const [selectedVideoIndex, setSelectedVideoIndex] = useState(0)

  const videos = replayVideos && replayVideos.length > 0
    ? replayVideos
    : replayVideoUrl
      ? [{ url: replayVideoUrl, name: "", primary: true }]
      : []
  const videosKey = videos.map((v) => v.url).join("|")
  useEffect(() => {
    setSelectedVideoIndex(0)
  }, [videosKey])
  const safeVideoIndex = selectedVideoIndex < videos.length ? selectedVideoIndex : 0
  const activeReplayVideoUrl = videos[safeVideoIndex]?.url

  const handleVideoLoadedMetadata = useCallback((e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (playbackRateRef.current !== 1) {
      e.currentTarget.playbackRate = playbackRateRef.current
    }
  }, [])

  const handleVideoRateChange = useCallback((e: React.SyntheticEvent<HTMLVideoElement>) => {
    playbackRateRef.current = e.currentTarget.playbackRate
  }, [])

  const handleVideoEnded = useCallback(() => {
    const current = videos[safeVideoIndex]
    if (current?.merged) {
      onReplayEnded?.()
      return
    }
    if (safeVideoIndex + 1 < videos.length) {
      setSelectedVideoIndex(safeVideoIndex + 1)
      return
    }
    onReplayEnded?.()
  }, [videos, safeVideoIndex, onReplayEnded])

  useEffect(() => {
    if (!activeReplayVideoUrl || !replayVideoRef.current) return
    void replayVideoRef.current.play().catch(() => undefined)
  }, [activeReplayVideoUrl, isFullscreen])

  const drawFrame = useCallback((image: HTMLImageElement) => {
    for (const canvas of [inlineCanvasRef.current, fullscreenCanvasRef.current]) {
      if (!canvas) continue
      const context = canvas.getContext("2d")
      if (!context) continue
      canvas.width = frameSizeRef.current.width ?? image.width
      canvas.height = frameSizeRef.current.height ?? image.height
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
    }
  }, [])

  useEffect(() => {
    setHasLiveFrame(false)
    if (!liveViewport?.url || liveViewport.status === "unavailable") {
      return undefined
    }

    frameSizeRef.current = { width: liveViewport.width, height: liveViewport.height }

    let disposed = false
    const socket = new WebSocket(resolveWebSocketUrl(liveViewport.url))
    socket.binaryType = "arraybuffer"
    socket.onmessage = (event) => {
      if (disposed || !(event.data instanceof ArrayBuffer)) {
        return
      }

      const blob = new Blob([event.data], { type: liveViewport.mimeType })
      const frameUrl = URL.createObjectURL(blob)
      const image = new Image()
      image.onload = () => {
        if (!disposed) {
          lastFrameRef.current = image
          drawFrame(image)
          setHasLiveFrame(true)
        }
        URL.revokeObjectURL(frameUrl)
      }
      image.src = frameUrl
    }

    return () => {
      disposed = true
      setHasLiveFrame(false)
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close()
      }
      lastFrameRef.current = null
      for (const canvas of [inlineCanvasRef.current, fullscreenCanvasRef.current]) {
        const context = canvas?.getContext("2d")
        if (canvas && context) {
          context.clearRect(0, 0, canvas.width, canvas.height)
        }
      }
    }
  }, [liveViewport?.url, liveViewport?.status, liveViewport?.mimeType, liveViewport?.width, liveViewport?.height, drawFrame])

  // 进入全屏：调用浏览器原生 Fullscreen API 做真全屏；用户按 Esc 或浏览器退出时同步关闭。
  useEffect(() => {
    if (!isFullscreen) return undefined

    const element = fullscreenContainerRef.current
    if (element && !document.fullscreenElement) {
      element.requestFullscreen?.().catch(() => undefined)
    }
    // 全屏画布刚挂载时补画最后一帧，避免切换瞬间黑屏。
    if (lastFrameRef.current) {
      drawFrame(lastFrameRef.current)
    }

    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      // 原生全屏失败回落为固定浮层时，仍支持 Esc 退出。
      if (e.key === "Escape") {
        setIsFullscreen(false)
      }
    }
    document.addEventListener("fullscreenchange", handleFullscreenChange)
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange)
      window.removeEventListener("keydown", handleKeyDown)
      if (document.fullscreenElement === element) {
        void document.exitFullscreen().catch(() => undefined)
      }
    }
  }, [isFullscreen, drawFrame])

  const handleImageClick = (e: React.MouseEvent<HTMLImageElement>) => {
    if (onImageClick) {
      onImageClick(e)
    } else {
      setIsFullscreen(true)
    }
  }

  const handleFullscreenButton = () => {
    if (onRequestFullscreen) {
      onRequestFullscreen()
    } else {
      setIsFullscreen(true)
    }
  }

  const hasLiveVideo = Boolean(liveViewport?.status === "live" || liveViewport?.status === "connecting")
  const hasReplayVideo = Boolean(activeReplayVideoUrl)
  const hasViewportImage = Boolean(viewport)

  const videoSwitcher = !hasLiveVideo && videos.length > 1 ? (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 bg-secondary/20 px-4 py-2 text-xs">
      <span className="text-[11px] text-muted-foreground mr-1">
        {t("frame.videoCount", { count: videos.length })}
      </span>
      {videos.map((video, idx) => {
        const selected = idx === safeVideoIndex
        const tabIdx = videos.slice(0, idx).filter((v) => !v.merged).length
        const label = video.merged
          ? t("frame.videoMerged")
          : tabIdx === 0
            ? t("frame.videoMain")
            : t("frame.videoTab", { index: tabIdx + 1 })
        return (
          <button
            key={video.url}
            type="button"
            aria-pressed={selected}
            title={video.name || label}
            onClick={() => setSelectedVideoIndex(idx)}
            className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors cursor-pointer ${
              selected
                ? "border-primary bg-primary/10 text-primary font-semibold"
                : "border-border/60 bg-background text-muted-foreground hover:text-foreground hover:bg-secondary/40"
            }`}
          >
            {label}
          </button>
        )
      })}
    </div>
  ) : null

  const livePlaceholder = (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-10 text-center text-muted-foreground max-w-lg">
      <span className="h-7 w-7 rounded-full border-2 border-primary/70 border-t-transparent animate-spin" />
      <p className="text-sm font-medium text-foreground">
        {liveViewport?.status === "connecting" ? t("frame.connectingLive") : t("frame.waitingFirstFrame")}
      </p>
      <p className="text-xs leading-relaxed text-muted-foreground break-words">
        {liveStatusText || emptyText}
      </p>
    </div>
  )

  const content = (
    <div className={`overflow-hidden rounded-2xl border border-border/80 bg-background/80 ${className}`}>
      <div className="flex items-center gap-2 border-b border-border/80 px-4 py-3">
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="size-3 rounded-full bg-red-400/70" />
          <span className="size-3 rounded-full bg-amber-400/70" />
          <span className="size-3 rounded-full bg-emerald-400/70" />
        </div>
        <div className="ml-3 flex-1 truncate rounded-full bg-secondary px-3 py-1 text-xs text-muted-foreground">{url || "--"}</div>
        <button
          type="button"
          onClick={handleFullscreenButton}
          className="ml-2 flex items-center justify-center size-6 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-all cursor-pointer"
          title={t("frame.fullscreen")}
        >
          <span className="material-symbols-outlined text-sm">fullscreen</span>
        </button>
      </div>
      {videoSwitcher}
      <div className={`flex items-center justify-center bg-slate-100/80 dark:bg-slate-950/60 p-4 ${contentClassName || "min-h-[18rem]"}`}>
        {hasLiveVideo ? (
          <>
            <canvas
              ref={inlineCanvasRef}
              className={
                hasLiveFrame
                  ? `rounded-xl border border-border transition-all duration-200 ${imageClassName || "max-h-[22rem] w-full object-contain"}`
                  : "hidden"
              }
            />
            {!hasLiveFrame ? livePlaceholder : null}
          </>
        ) : hasReplayVideo ? (
          isFullscreen ? null : (
            <video
              key={activeReplayVideoUrl}
              ref={replayVideoRef}
              autoPlay
              controls
              playsInline
              onEnded={handleVideoEnded}
              onLoadedMetadata={handleVideoLoadedMetadata}
              onRateChange={handleVideoRateChange}
              className={`rounded-xl border border-border transition-all duration-200 ${imageClassName || "max-h-[22rem] w-full object-contain"}`}
              src={resolveUrl(activeReplayVideoUrl)}
            />
          )
        ) : hasViewportImage ? (
          <img
            alt={title}
            className={`rounded-xl border border-border transition-all duration-200 ${
              onImageClick ? "cursor-pointer" : "cursor-zoom-in hover:brightness-110 hover:shadow-md"
            } ${imageClassName || "max-h-[22rem] w-full object-cover"}`}
            src={resolveUrl(viewport)}
            onClick={handleImageClick}
          />
        ) : (
          <div className="flex flex-col items-center gap-3 text-center text-muted-foreground">
            <span className="material-symbols-outlined text-4xl">web_asset</span>
            <p className="text-sm">{emptyText}</p>
          </div>
        )}
      </div>
    </div>
  )

  const fullscreenOverlay = isFullscreen ? (
    <div
      ref={fullscreenContainerRef}
      className="fixed inset-0 z-[100] flex flex-col bg-background dark:bg-slate-950 p-4 select-none animate-in fade-in duration-200"
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-border/40 mb-3 shrink-0">
        <div className="flex items-center gap-3">
          <span className="material-symbols-outlined text-primary text-xl">desktop_windows</span>
          <div>
            <h3 className="text-sm font-semibold text-foreground">{t("frame.fullscreenTitle", { title })}</h3>
            <p className="text-xs text-muted-foreground font-mono truncate max-w-xl">{url || "--"}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsFullscreen(false)}
            className="flex items-center justify-center size-8 rounded-full bg-secondary/80 border border-border/60 text-muted-foreground hover:text-foreground hover:bg-secondary transition-all cursor-pointer"
            title={t("frame.exitFullscreen")}
          >
            <span className="material-symbols-outlined text-lg">close</span>
          </button>
        </div>
      </div>

      {/* Content area: maximized view */}
      {!hasLiveVideo && videos.length > 1 ? (
        <div className="mb-3 shrink-0 overflow-hidden rounded-xl border border-border/40">
          {videoSwitcher}
        </div>
      ) : null}
      <div className="flex-1 flex items-center justify-center overflow-auto min-h-0 relative p-4 bg-slate-100/50 dark:bg-slate-900/30 rounded-2xl border border-border/40">
        {fullscreenExtras ? (
          <div className="absolute top-4 left-4 right-4 z-10 flex justify-center pointer-events-none">
            {fullscreenExtras}
          </div>
        ) : null}
        {hasLiveVideo ? (
          <>
            <canvas
              ref={fullscreenCanvasRef}
              className={
                hasLiveFrame
                  ? "max-h-full max-w-full object-contain rounded-xl border border-border/60"
                  : "hidden"
              }
            />
            {!hasLiveFrame ? livePlaceholder : null}
          </>
        ) : hasReplayVideo ? (
          <video
            key={activeReplayVideoUrl}
            ref={replayVideoRef}
            autoPlay
            controls
            playsInline
            onEnded={handleVideoEnded}
            onLoadedMetadata={handleVideoLoadedMetadata}
            onRateChange={handleVideoRateChange}
            className="max-h-full max-w-full object-contain rounded-xl border border-border/60"
            src={resolveUrl(activeReplayVideoUrl)}
          />
        ) : hasViewportImage ? (
          <img
            alt={title}
            className={`max-h-full max-w-full object-contain rounded-xl border border-border/60 ${
              onImageClick ? "cursor-pointer" : "cursor-zoom-out"
            }`}
            src={resolveUrl(viewport)}
            onClick={onImageClick ? handleImageClick : () => setIsFullscreen(false)}
          />
        ) : (
          <div className="flex flex-col items-center gap-3 text-muted-foreground">
            <span className="material-symbols-outlined text-4xl">web_asset</span>
            <p className="text-sm">{emptyText}</p>
          </div>
        )}
      </div>
    </div>
  ) : null

  if (noCard) {
    return (
      <>
        {content}
        {fullscreenOverlay}
      </>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {content}
      </CardContent>
      {fullscreenOverlay}
    </Card>
  )
}
