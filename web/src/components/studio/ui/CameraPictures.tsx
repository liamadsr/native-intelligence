// A row of the cameras a recording uses: each one's live picture with its letter and name under it. The pictures come
// from the recorder's own streams when it has them (`streamOf`), else each camera is opened for the look only (`open`);
// one that can't show a picture still shows its name.
import React, { useEffect, useRef, useState } from 'react';
import { openNamedCamera } from '../record/browser';
import type { ControlCamera } from '../record/count-control';
import { Icon } from './icons';

export function CameraPicture({ camera, stream, open }: { camera: ControlCamera; stream?: MediaStream | null; open?: boolean }) {
  const video = useRef<HTMLVideoElement>(null), [failure, setFailure] = useState<string | null>(null), [showing, setShowing] = useState(false);
  const { deviceId, name } = camera;
  useEffect(() => {
    let alive = true, mine: MediaStream | null = null;
    const element = video.current, show = (s: MediaStream) => { if (element) element.srcObject = s; setShowing(true); };
    setFailure(null); setShowing(false);
    if (stream) show(stream);
    else if (open) void openNamedCamera(deviceId ?? null, name).then(opened => { if (!alive) { for (const track of opened.getTracks()) track.stop(); return; } mine = opened; show(opened); })
      .catch(cause => { if (alive) setFailure(cause instanceof Error ? cause.message : String(cause)); });
    return () => { alive = false; for (const track of mine?.getTracks() ?? []) track.stop(); if (element) element.srcObject = null; };
  }, [deviceId, name, stream, open]);
  return <span className="sx-campic" title={failure ?? undefined}>
    <video ref={video} autoPlay muted playsInline hidden={!showing} aria-label={`${name}, live`} />
    {showing ? null : <Icon name={failure ? 'warning' : 'camera'} />}
  </span>;
}

export function CameraPictures({ cameras, streamOf, open }: { cameras: ControlCamera[]; streamOf?: (slot: ControlCamera['slot']) => MediaStream | null; open?: boolean }) {
  return <ul className="sx-cams" aria-label="Cameras">{cameras.map(camera => <li className="sx-cam" key={camera.slot}>
    <CameraPicture camera={camera} stream={streamOf?.(camera.slot) ?? null} open={open} /><span className="sx-camname"><b>{camera.slot}</b> {camera.name}</span></li>)}</ul>;
}
