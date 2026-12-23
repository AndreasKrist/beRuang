import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, RotateCcw, Smartphone, X } from 'lucide-react';
import type { Engine } from '../engine/engine';
import { hotspotsInFrame, screenFramesOf, stepPrototype, type PlayerState } from '../model/prototype';
import type { DesignDocument, Interaction } from '../model/types';
import { useSay, shownName } from '../strings';
import { IconButton } from './controls';
import { useModal } from './modal';
import type { PreviewDevice } from './PrototypePanel';

interface Props {
  doc: DesignDocument;
  pageId: string;
  engine: Engine;
  initialFrameId?: string | null;
  device: PreviewDevice;
  onDevice: (device: PreviewDevice) => void;
  onClose: () => void;
}

export function PrototypePlayer({ doc, pageId, engine, initialFrameId, device, onDevice, onClose }: Props) {
  const say = useSay();
  const screens = useMemo(() => screenFramesOf(doc, pageId), [doc, pageId]);
  const startId = useMemo(
    () => (initialFrameId && screens.some((s) => s.id === initialFrameId) ? initialFrameId : screens[0]?.id ?? ''),
    [initialFrameId, screens],
  );

  const [state, setState] = useState<PlayerState>(() => ({ stack: startId ? [startId] : [], overlayId: null, transition: 'instant' }));
  const [assetsReady, setAssetsReady] = useState(false);
  const [renders, setRenders] = useState<Record<string, string>>({});
  const [flashHotspots, setFlashHotspots] = useState(false);
  const urlsRef = useRef<string[]>([]);

  // Wait for every Google Font, emoji/non-Latin fallback, and image in the document before snapshotting screens.
  useEffect(() => {
    let cancelled = false;
    setAssetsReady(false);
    setRenders({});
    void engine.ready(doc).catch(() => {}).finally(() => {
      if (!cancelled) setAssetsReady(true);
    });
    return () => { cancelled = true; };
  }, [doc, engine]);

  const currentId = state.stack[state.stack.length - 1] ?? startId;
  const currentFrame = currentId ? doc.nodes[currentId] : null;
  const overlayFrame = state.overlayId ? doc.nodes[state.overlayId] : null;
  const currentIndex = screens.findIndex((s) => s.id === currentId);

  const ensureRender = useCallback(async (frameId: string) => {
    if (!frameId || !doc.nodes[frameId]) return;
    const node = doc.nodes[frameId];
    const scale = Math.min(2, Math.max(1, 1440 / Math.max(node.width, node.height, 1)));
    const blob = await engine.exportNode(doc, frameId, scale, 'png');
    const url = URL.createObjectURL(blob);
    urlsRef.current.push(url);
    setRenders((prev) => (prev[frameId] ? prev : { ...prev, [frameId]: url }));
  }, [doc, engine]);

  useEffect(() => {
    if (!assetsReady) return;
    if (currentId && !renders[currentId]) void ensureRender(currentId);
    if (state.overlayId && !renders[state.overlayId]) void ensureRender(state.overlayId);
    // Pre-render neighbors so transitions feel instant
    for (const s of screens.slice(0, 8)) {
      if (!renders[s.id]) void ensureRender(s.id);
    }
  }, [assetsReady, currentId, state.overlayId, screens, renders, ensureRender]);

  useEffect(() => () => {
    for (const u of urlsRef.current) URL.revokeObjectURL(u);
    urlsRef.current = [];
  }, []);

  const trigger = useCallback((interaction: Interaction) => {
    setState((prev) => stepPrototype(prev, interaction));
  }, []);

  const goSlide = useCallback((delta: number) => {
    if (!screens.length) return;
    const nextIdx = (Math.max(0, currentIndex) + delta + screens.length) % screens.length;
    setState({ stack: [screens[nextIdx].id], overlayId: null, transition: delta > 0 ? 'slide-left' : 'slide-right' });
  }, [screens, currentIndex]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ' ' && e.target instanceof HTMLElement && e.target.closest('button')) return;
      if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); goSlide(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); goSlide(-1); }
      else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        setState({ stack: startId ? [startId] : [], overlayId: null, transition: 'instant' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goSlide, startId]);
  const box = useRef<HTMLDivElement>(null);
  useModal(box, onClose);
  // The spot that was pressed went with its screen: the next one is where you are now.
  useEffect(() => { if (document.activeElement === document.body) box.current?.focus({ preventScroll: true }); }, [currentId, state.overlayId]);

  const pulseHotspots = () => {
    setFlashHotspots(true);
    setTimeout(() => setFlashHotspots(false), 650);
  };

  const hotspots = useMemo(() => (currentFrame ? hotspotsInFrame(doc.nodes, currentFrame.id) : []), [doc.nodes, currentFrame]);
  const overlayHotspots = useMemo(() => (overlayFrame ? hotspotsInFrame(doc.nodes, overlayFrame.id) : []), [doc.nodes, overlayFrame]);

  const cycleDevice = () => {
    const order: PreviewDevice[] = ['none', 'phone', 'tablet', 'desktop'];
    onDevice(order[(order.indexOf(device) + 1) % order.length]);
  };

  return (
    <div ref={box} tabIndex={-1} className="de-player" role="dialog" aria-modal="true" aria-label={say('protoPlay')}>
      <p className="sr-only" role="status">{currentFrame ? say('screenNow', { name: shownName((overlayFrame ?? currentFrame).name), at: Math.max(1, currentIndex + 1), count: screens.length }) : ''}</p>
      <div className="de-player__bar">
        <div className="de-player__left">
          <IconButton label={say('close')} onClick={onClose}><X size={18} /></IconButton>
          <strong>{doc.name}</strong>
          {currentFrame && <span className="de-player__frame-name">{shownName(currentFrame.name)}</span>}
        </div>
        <div className="de-player__controls">
          <IconButton
            label={say('protoBack')}
            disabled={state.stack.length <= 1 && !state.overlayId}
            onClick={() => trigger({ id: 'back', trigger: 'click', action: 'back', transition: 'dissolve' })}
          >
            <ArrowLeft size={16} />
          </IconButton>
          <IconButton
            label={say('protoRestart')}
            onClick={() => setState({ stack: startId ? [startId] : [], overlayId: null, transition: 'instant' })}
          >
            <RotateCcw size={15} />
          </IconButton>
          <span className="de-player__sep" />
          <IconButton label={say('previousScreen')} disabled={screens.length < 2} onClick={() => goSlide(-1)}><ChevronLeft size={16} /></IconButton>
          <span className="de-player__count">{screens.length ? `${Math.max(1, currentIndex + 1)} / ${screens.length}` : '0 / 0'}</span>
          <IconButton label={say('nextScreen')} disabled={screens.length < 2} onClick={() => goSlide(1)}><ChevronRight size={16} /></IconButton>
          <span className="de-player__sep" />
          <IconButton label={say('protoDevice')} on={device !== 'none'} onClick={cycleDevice}><Smartphone size={16} /></IconButton>
        </div>
      </div>

      <div className="de-player__stage" onClick={(e) => { if (e.target === e.currentTarget) pulseHotspots(); }}>
        {currentFrame ? (
          <div className={`de-player__shell de-player__shell--${device}`}>
            <div
              key={`${currentFrame.id}-${state.stack.length}`}
              className={`de-player__screen de-trans--${state.transition}`}
              style={{ aspectRatio: `${currentFrame.width} / ${currentFrame.height}` }}
              onClick={pulseHotspots}
            >
              {renders[currentFrame.id] ? (
                <img src={renders[currentFrame.id]} alt={currentFrame.name} draggable={false} />
              ) : (
                <div className="de-player__loading">{say('loadingPlain')}</div>
              )}
              {hotspots.map((hs, i) => (
                <button
                  key={`${hs.nodeId}-${hs.interaction.id}-${i}`}
                  type="button"
                  className={flashHotspots ? 'de-hotspot is-flash' : 'de-hotspot'}
                  aria-label={hs.name}
                  style={{
                    left: `${(hs.rect.x / Math.max(1, currentFrame.width)) * 100}%`,
                    top: `${(hs.rect.y / Math.max(1, currentFrame.height)) * 100}%`,
                    width: `${(hs.rect.width / Math.max(1, currentFrame.width)) * 100}%`,
                    height: `${(hs.rect.height / Math.max(1, currentFrame.height)) * 100}%`,
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (hs.interaction.trigger === 'click') trigger(hs.interaction);
                  }}
                  onMouseEnter={() => {
                    if (hs.interaction.trigger === 'hover') trigger(hs.interaction);
                  }}
                />
              ))}

              {overlayFrame && (
                <div
                  className="de-player__overlay-bg"
                  onClick={(e) => {
                    e.stopPropagation();
                    setState((prev) => ({ ...prev, overlayId: null }));
                  }}
                >
                  <div
                    className="de-player__overlay-card"
                    style={{
                      width: `${Math.min(92, (overlayFrame.width / Math.max(1, currentFrame.width)) * 100)}%`,
                      aspectRatio: `${overlayFrame.width} / ${overlayFrame.height}`,
                    }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {renders[overlayFrame.id] && <img src={renders[overlayFrame.id]} alt={overlayFrame.name} draggable={false} />}
                    {overlayHotspots.map((hs, i) => (
                      <button
                        key={`ov-${hs.nodeId}-${i}`}
                        type="button"
                        className={flashHotspots ? 'de-hotspot is-flash' : 'de-hotspot'}
                        aria-label={hs.name}
                        style={{
                          left: `${(hs.rect.x / Math.max(1, overlayFrame.width)) * 100}%`,
                          top: `${(hs.rect.y / Math.max(1, overlayFrame.height)) * 100}%`,
                          width: `${(hs.rect.width / Math.max(1, overlayFrame.width)) * 100}%`,
                          height: `${(hs.rect.height / Math.max(1, overlayFrame.height)) * 100}%`,
                        }}
                        onClick={(e) => { e.stopPropagation(); if (hs.interaction.trigger === 'click') trigger(hs.interaction); }}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <p className="de-hint">{say('protoNoFrames')}</p>
        )}
      </div>
    </div>
  );
}
