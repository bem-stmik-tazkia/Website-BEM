"use client";

import React, { useEffect, useRef, useState } from "react";
import type {
  CertificateDraggableBlockId,
  CertificateRenderData,
} from "@/types/certificate";
import {
  CERTIFICATE_CANVAS_HEIGHT,
  CERTIFICATE_CANVAS_WIDTH,
  renderCertificateToCanvas,
  type CertificateCanvasBlockBox,
} from "@/lib/certificate-canvas";

interface ActiveDragState {
  id: CertificateDraggableBlockId;
  label: string;
  origX: number;
  origY: number;
  origW: number;
  origH: number;
  origAnchorX: number;
  origAnchorY: number;
  startClientX: number;
  startClientY: number;
  deltaDomX: number;
  deltaDomY: number;
  rectW: number;
  rectH: number;
  snappedCenterX: boolean;
  lastEmitAt: number;
}

interface ActiveResizeState {
  id: CertificateDraggableBlockId;
  edge: "left" | "right";
  origAnchorX: number;
  origRawWidth: number;
  origScale: number;
  startClientX: number;
  rectW: number;
  currentWidth: number;
  lastEmitAt: number;
}

export default function CertificateCanvasPreview({
  data,
  scale = 0.5,
  className = "",
  bare = false,
  verificationWatermark,
  interactive = false,
  selectedBlockId = null,
  onSelectBlock,
  onBlockMove,
  onBlockResizeWidth,
  onLayoutBoxesChange,
}: {
  data: CertificateRenderData;
  scale?: number;
  className?: string;
  bare?: boolean;
  verificationWatermark?: string;
  interactive?: boolean;
  selectedBlockId?: CertificateDraggableBlockId | null;
  onSelectBlock?: (id: CertificateDraggableBlockId | null) => void;
  onBlockMove?: (id: CertificateDraggableBlockId, x: number, y: number) => void;
  onBlockResizeWidth?: (id: CertificateDraggableBlockId, width: number) => void;
  onLayoutBoxesChange?: (boxes: CertificateCanvasBlockBox[]) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hasRenderedOnceRef = useRef(false);
  const onLayoutBoxesChangeRef = useRef(onLayoutBoxesChange);

  useEffect(() => {
    onLayoutBoxesChangeRef.current = onLayoutBoxesChange;
  }, [onLayoutBoxesChange]);

  const [rendering, setRendering] = useState(true);
  const [layoutBoxes, setLayoutBoxes] = useState<CertificateCanvasBlockBox[]>([]);
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const [resizeState, setResizeState] = useState<ActiveResizeState | null>(null);

  useEffect(() => {
    let active = true;
    const delay = hasRenderedOnceRef.current ? 35 : 40;

    const timer = setTimeout(() => {
      if (!canvasRef.current) return;
      if (!hasRenderedOnceRef.current) {
        setRendering(true);
      }
      renderCertificateToCanvas(data, {
        scale,
        verificationWatermark,
        targetCanvas: canvasRef.current,
        onLayoutBoxes: (boxes) => {
          if (active) {
            setLayoutBoxes(boxes);
            onLayoutBoxesChangeRef.current?.(boxes);
          }
        },
      })
        .then(() => {
          hasRenderedOnceRef.current = true;
        })
        .catch((err) => {
          console.warn("[CertificateCanvasPreview] Render failed:", err);
        })
        .finally(() => {
          if (active) setRendering(false);
        });
    }, delay);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [data, scale, verificationWatermark]);

  const computeSnappedCoords = (
    state: ActiveDragState,
    rawDeltaDomX: number,
    rawDeltaDomY: number
  ) => {
    const scaleX = CERTIFICATE_CANVAS_WIDTH / Math.max(1, state.rectW);
    const scaleY = CERTIFICATE_CANVAS_HEIGHT / Math.max(1, state.rectH);
    let nextAnchorX = state.origAnchorX + rawDeltaDomX * scaleX;
    let nextAnchorY = state.origAnchorY + rawDeltaDomY * scaleY;

    nextAnchorX = Math.max(80, Math.min(CERTIFICATE_CANVAS_WIDTH - 80, nextAnchorX));
    nextAnchorY = Math.max(60, Math.min(CERTIFICATE_CANVAS_HEIGHT - 60, nextAnchorY));

    const centerX = CERTIFICATE_CANVAS_WIDTH / 2;
    const snappedCenterX =
      state.id !== "qr" && Math.abs(nextAnchorX - centerX) < 28;
    if (snappedCenterX) {
      nextAnchorX = centerX;
    }

    const effectiveDeltaDomX = (nextAnchorX - state.origAnchorX) / scaleX;
    const effectiveDeltaDomY = (nextAnchorY - state.origAnchorY) / scaleY;

    return {
      nextAnchorX: Math.round(nextAnchorX),
      nextAnchorY: Math.round(nextAnchorY),
      effectiveDeltaDomX,
      effectiveDeltaDomY,
      snappedCenterX,
    };
  };

  const handleBlockPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    box: CertificateCanvasBlockBox
  ) => {
    if (!interactive || !onBlockMove || !containerRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = containerRef.current.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    onSelectBlock?.(box.id);

    setDragState({
      id: box.id,
      label: box.label,
      origX: box.x,
      origY: box.y,
      origW: box.width,
      origH: box.height,
      origAnchorX: box.anchorX,
      origAnchorY: box.anchorY,
      startClientX: e.clientX,
      startClientY: e.clientY,
      deltaDomX: 0,
      deltaDomY: 0,
      rectW: rect.width,
      rectH: rect.height,
      snappedCenterX: false,
      lastEmitAt: 0,
    });
  };

  const handleBlockPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState || !onBlockMove) return;
    const rawDx = e.clientX - dragState.startClientX;
    const rawDy = e.clientY - dragState.startClientY;
    const computed = computeSnappedCoords(dragState, rawDx, rawDy);
    const now = Date.now();
    const shouldEmit = now - dragState.lastEmitAt >= 90;

    if (shouldEmit) {
      onBlockMove(dragState.id, computed.nextAnchorX, computed.nextAnchorY);
    }

    setDragState((prev) =>
      prev
        ? {
            ...prev,
            deltaDomX: computed.effectiveDeltaDomX,
            deltaDomY: computed.effectiveDeltaDomY,
            snappedCenterX: computed.snappedCenterX,
            lastEmitAt: shouldEmit ? now : prev.lastEmitAt,
          }
        : null
    );
  };

  const handleBlockPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState || !onBlockMove) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const rawDx = e.clientX - dragState.startClientX;
    const rawDy = e.clientY - dragState.startClientY;
    const computed = computeSnappedCoords(dragState, rawDx, rawDy);
    onBlockMove(dragState.id, computed.nextAnchorX, computed.nextAnchorY);
    setDragState(null);
  };

  const computeResizedWidth = (state: ActiveResizeState, clientX: number) => {
    const deltaDomX = clientX - state.startClientX;
    const deltaCanvasX =
      deltaDomX * (CERTIFICATE_CANVAS_WIDTH / Math.max(1, state.rectW));
    const signedDelta = state.edge === "right" ? deltaCanvasX : -deltaCanvasX;
    return Math.max(
      220,
      Math.min(
        1920,
        Math.round(state.origRawWidth + (signedDelta * 2) / Math.max(0.55, state.origScale))
      )
    );
  };

  const handleResizePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    box: CertificateCanvasBlockBox,
    edge: "left" | "right"
  ) => {
    if (!interactive || !onBlockResizeWidth || !containerRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = containerRef.current.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    onSelectBlock?.(box.id);

    setResizeState({
      id: box.id,
      edge,
      origAnchorX: box.anchorX,
      origRawWidth: box.rawWidth,
      origScale: box.scale,
      startClientX: e.clientX,
      rectW: rect.width,
      currentWidth: box.rawWidth,
      lastEmitAt: 0,
    });
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeState || !onBlockResizeWidth) return;
    e.stopPropagation();
    const nextWidth = computeResizedWidth(resizeState, e.clientX);
    const now = Date.now();
    const shouldEmit = now - resizeState.lastEmitAt >= 85;
    if (shouldEmit) {
      onBlockResizeWidth(resizeState.id, nextWidth);
    }
    setResizeState((prev) =>
      prev
        ? {
            ...prev,
            currentWidth: nextWidth,
            lastEmitAt: shouldEmit ? now : prev.lastEmitAt,
          }
        : null
    );
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeState || !onBlockResizeWidth) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const nextWidth = computeResizedWidth(resizeState, e.clientX);
    onBlockResizeWidth(resizeState.id, nextWidth);
    setResizeState(null);
  };

  return (
    <div
      ref={containerRef}
      onClick={() => {
        if (interactive) onSelectBlock?.(null);
      }}
      className={`relative w-full aspect-[2480/1754] overflow-hidden bg-slate-100 ${
        bare
          ? ""
          : "rounded-2xl border border-outline-variant/30 shadow-inner"
      } ${className}`}
    >
      <canvas
        ref={canvasRef}
        width={Math.round(CERTIFICATE_CANVAS_WIDTH * scale)}
        height={Math.round(CERTIFICATE_CANVAS_HEIGHT * scale)}
        className="w-full h-full block object-contain"
      />

      {interactive && (
        <div className="absolute inset-0 pointer-events-none">
          {dragState?.snappedCenterX && (
            <div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[1.5px] bg-primary/80 border-l border-dashed border-white shadow-xs" />
          )}

          {layoutBoxes.map((box) => {
            const isDraggingThis = dragState?.id === box.id;
            const isResizingThis = resizeState?.id === box.id;
            const isSelected = selectedBlockId === box.id;
            const canResizeWidth = box.id !== "qr" && Boolean(onBlockResizeWidth);

            const effectiveWidth = isResizingThis
              ? resizeState.currentWidth * resizeState.origScale
              : isDraggingThis
                ? dragState.origW
                : box.width;
            const effectiveX = isResizingThis
              ? resizeState.origAnchorX - effectiveWidth / 2
              : isDraggingThis
                ? dragState.origX
                : box.x;

            const leftPct = (effectiveX / CERTIFICATE_CANVAS_WIDTH) * 100;
            const topPct =
              ((isDraggingThis ? dragState.origY : box.y) / CERTIFICATE_CANVAS_HEIGHT) * 100;
            const widthPct = (effectiveWidth / CERTIFICATE_CANVAS_WIDTH) * 100;
            const heightPct =
              ((isDraggingThis ? dragState.origH : box.height) / CERTIFICATE_CANVAS_HEIGHT) * 100;

            return (
              <div
                key={box.id}
                role="button"
                tabIndex={0}
                title={`Geser ${box.label}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectBlock?.(box.id);
                }}
                onPointerDown={(e) => handleBlockPointerDown(e, box)}
                onPointerMove={isDraggingThis ? handleBlockPointerMove : undefined}
                onPointerUp={isDraggingThis ? handleBlockPointerUp : undefined}
                onPointerCancel={isDraggingThis ? handleBlockPointerUp : undefined}
                style={{
                  left: `${leftPct}%`,
                  top: `${topPct}%`,
                  width: `${widthPct}%`,
                  height: `${heightPct}%`,
                  transform: isDraggingThis
                    ? `translate3d(${dragState.deltaDomX}px, ${dragState.deltaDomY}px, 0)`
                    : undefined,
                }}
                className={`pointer-events-auto absolute group rounded-lg transition-colors touch-none select-none ${
                  isDraggingThis || isResizingThis
                    ? "cursor-grabbing border-2 border-dashed border-primary bg-primary/10 z-20"
                    : isSelected
                      ? "cursor-grab border-2 border-dashed border-primary bg-primary/5 z-10"
                      : "cursor-grab border border-dashed border-transparent hover:border-primary/70 hover:bg-primary/[0.04]"
                }`}
              >
                <span
                  className={`pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap px-2 py-0.5 rounded-md text-[10px] font-bold shadow-xs transition-opacity ${
                    isDraggingThis || isResizingThis || isSelected
                      ? "opacity-100 bg-primary text-white"
                      : "opacity-0 group-hover:opacity-100 bg-slate-900/85 text-white"
                  }`}
                >
                  ⠿ {box.label}
                </span>

                {canResizeWidth && isSelected && !isDraggingThis && (
                  <>
                    <div
                      onPointerDown={(e) => handleResizePointerDown(e, box, "left")}
                      onPointerMove={isResizingThis ? handleResizePointerMove : undefined}
                      onPointerUp={isResizingThis ? handleResizePointerUp : undefined}
                      onPointerCancel={isResizingThis ? handleResizePointerUp : undefined}
                      title="Tarik kiri/kanan untuk sempitkan/lebarkan area teks"
                      className="absolute top-1/2 -left-2 -translate-y-1/2 w-3.5 h-8 rounded-full bg-primary border-2 border-white shadow-md cursor-ew-resize z-30 touch-none"
                    />
                    <div
                      onPointerDown={(e) => handleResizePointerDown(e, box, "right")}
                      onPointerMove={isResizingThis ? handleResizePointerMove : undefined}
                      onPointerUp={isResizingThis ? handleResizePointerUp : undefined}
                      onPointerCancel={isResizingThis ? handleResizePointerUp : undefined}
                      title="Tarik kiri/kanan untuk sempitkan/lebarkan area teks"
                      className="absolute top-1/2 -right-2 -translate-y-1/2 w-3.5 h-8 rounded-full bg-primary border-2 border-white shadow-md cursor-ew-resize z-30 touch-none"
                    />
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {rendering && (
        <div className="absolute inset-0 bg-white/40 backdrop-blur-[1px] flex items-center justify-center">
          <span className="px-3 py-1.5 rounded-full bg-surface/90 border border-outline-variant/40 text-xs font-bold text-primary shadow-sm">
            Merender pratinjau...
          </span>
        </div>
      )}
    </div>
  );
}
