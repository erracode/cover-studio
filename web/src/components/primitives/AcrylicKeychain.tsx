'use client';

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Button } from '@/components/ui/button';

/**
 * AcrylicKeychain — llavero de acrílico CLARO con física de "lanyard" (Three.js).
 *
 * Basado en la referencia física real:
 *   - Placa de acrílico transparente con esquinas redondeadas + PESTAÑA arriba
 *     (donde va el agujero). El arte impreso se ve a través del acrílico.
 *   - Ojal/aro pequeño en el agujero.
 *   - Cadena de eslabones ovalados finos y entrelazados.
 *   - Aro grande (aro partido tipo llavero) arriba.
 *
 * Física: cuelga de un pivote arriba del aro; lo arrastrás para columpiarlo,
 * lo soltás y tira con inercia; click/tap voltea frente↔reverso.
 */

export interface AcrylicKeychainProps {
  front?: string;
  back?: string;
  title: string;
  onClose?: () => void;
  onCase?: () => void;
}

// ── Placa (cuerpo + cabecita con cuello) ──────────────────────────────────────
const BODY_W = 3.4;
const BODY_H = 4.25;
const CORNER = 0.3;
const HEAD_R = 0.44;   // radio de la "cabecita" redondeada
const NECK_H = 0.34;   // alto del cuello antes de la cabeza
const NECK_W = 0.58;   // ancho del cuello
const THICK = 0.16;
const BEVEL = 0.04;

const HOLE_R = 0.125;
const HEAD_CY = BODY_H / 2 + NECK_H; // centro de la cabecita
const HOLE_Y = HEAD_CY;              // el agujero va centrado en la cabeza

// ── Cadena / aro ──────────────────────────────────────────────────────────────
const RING_R = 0.5;
const RING_TUBE = 0.048;
const LINK_R = 0.12;
const LINK_TUBE = 0.03;
const LINK_STRETCH = 1.4;
const LINK_COUNT = 4;
const LINK_STEP = 0.3;
const linkHalfH = LINK_R * LINK_STRETCH + LINK_TUBE;

const ringCenterY = -RING_R;             // tope del aro toca el pivote (y=0)
const ringBottomY = ringCenterY - RING_R; // -1.0
const linkCenters: number[] = [];
{
  const first = ringBottomY - linkHalfH * 0.6; // leve solape con el aro
  for (let i = 0; i < LINK_COUNT; i++) linkCenters.push(first - i * LINK_STEP);
}
const lastLinkBottom = linkCenters[LINK_COUNT - 1] - linkHalfH;

// Centro de la placa para que el agujero (pestaña) quede justo bajo la cadena.
const PLATE_GROUP_Y = lastLinkBottom + 0.01 - HOLE_Y;

// Contenido vertical total (aro arriba .. base de la placa)
const CONTENT_TOP = 0;
const CONTENT_BOTTOM = PLATE_GROUP_Y - BODY_H / 2;

const FOV = 30;

// ── Arte dentro del cuerpo ─────────────────────────────────────────────────────
const ART_W = 3.05;
const ART_H = 3.8125; // 0.8 ratio
const ART_CY = 0;     // centrado en el cuerpo

function plateShape(): THREE.Shape {
  const s = new THREE.Shape();
  const left = -BODY_W / 2;
  const right = BODY_W / 2;
  const bottom = -BODY_H / 2;
  const top = BODY_H / 2;
  const r = CORNER;

  const neckL = -NECK_W / 2;
  const neckR = NECK_W / 2;

  // Altura donde las rectas del cuello tocan la circunferencia de la cabeza.
  const yNeck = HEAD_CY - Math.sqrt(Math.max(0, HEAD_R * HEAD_R - neckR * neckR));
  const startAng = Math.atan2(yNeck - HEAD_CY, neckL); // salida izquierda
  const endAng = Math.atan2(yNeck - HEAD_CY, neckR);   // entrada derecha

  // ── Contorno CCW: abajo-izq → abajo-der → sube derecha → cuello → cabeza ──
  s.moveTo(left + r, bottom);
  s.lineTo(right - r, bottom);
  s.quadraticCurveTo(right, bottom, right, bottom + r);
  s.lineTo(right, top - r);
  s.quadraticCurveTo(right, top, right - r, top);
  s.lineTo(neckR, top);
  s.lineTo(neckR, yNeck);
  // arco por arriba de la cabecita (de derecha a izquierda, CCW)
  s.absarc(0, HEAD_CY, HEAD_R, endAng, startAng, false);
  s.lineTo(neckL, top);
  s.lineTo(left + r, top);
  s.quadraticCurveTo(left, top, left, top - r);
  s.lineTo(left, bottom + r);
  s.quadraticCurveTo(left, bottom, left + r, bottom);

  const hole = new THREE.Path();
  hole.absarc(0, HOLE_Y, HOLE_R, 0, Math.PI * 2, true);
  s.holes.push(hole);
  return s;
}

function loadTexture(url: string | undefined, renderer: THREE.WebGLRenderer): Promise<THREE.Texture | null> {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        resolve(tex);
      },
      undefined,
      () => resolve(null),
    );
  });
}

/** Brillo diagonal sutil para que el vidrio lea sobre el arte. */
function sheenTexture(): THREE.Texture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, size, size);
  g.addColorStop(0, 'rgba(255,255,255,0.6)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.0)');
  g.addColorStop(0.66, 'rgba(255,255,255,0.0)');
  g.addColorStop(1, 'rgba(255,255,255,0.25)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export default function AcrylicKeychain({ front, back, title, onClose, onCase }: AcrylicKeychainProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const flipRef = useRef<() => void>(() => {});
  const [flipped, setFlipped] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      return;
    }
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    host.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
    camera.position.set(0, 0, 14);
    camera.lookAt(0, 0, 0);

    // ── Luces ─────────────────────────────────────────────────────────────
    scene.add(new THREE.AmbientLight(0xffffff, 0.35));

    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(4, 6, 8);
    scene.add(key);

    const fill = new THREE.DirectionalLight(0xaacbff, 0.7);
    fill.position.set(-6, 2, 5);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffffff, 1.3);
    rim.position.set(-2, -1, -8);
    scene.add(rim);

    // ── Entorno PMREM (reflejos para vidrio y metal) ────────────────────────
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x121419);
    const envPanel = (i: number, pos: [number, number, number], scale: [number, number]) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(i, i, i), side: THREE.DoubleSide }),
      );
      m.position.set(...pos);
      m.scale.set(scale[0], scale[1], 1);
      m.lookAt(0, 0, 0);
      envScene.add(m);
    };
    envPanel(4.0, [0, 6, 8], [12, 6]);   // softbox superior
    envPanel(1.8, [-7, 1, 6], [1.6, 14]); // franja izquierda
    envPanel(2.8, [7, -1, 7], [1.3, 14]); // franja derecha
    envPanel(0.7, [0, -6, 4], [16, 7]);  // rebote suelo
    const envRT = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    pmrem.dispose();

    // ── Jerarquía: root(centrado) → pivot → swing → [aro, cadena, placa] ────
    const root = new THREE.Group();
    root.position.y = -(CONTENT_TOP + CONTENT_BOTTOM) / 2;
    scene.add(root);

    const pivot = new THREE.Group();
    root.add(pivot);
    const swing = new THREE.Group();
    pivot.add(swing);

    // ── Metal ───────────────────────────────────────────────────────────────
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0xdfe4ec,
      metalness: 1,
      roughness: 0.16,
      envMapIntensity: 1.7,
    });

    // Aro grande PARTIDO (tipo llavero) — arco < 360° deja la ranura.
    const splitRing = new THREE.Mesh(
      new THREE.TorusGeometry(RING_R, RING_TUBE, 18, 72, Math.PI * 1.86),
      metalMat,
    );
    splitRing.position.set(0, ringCenterY, 0);
    splitRing.rotation.z = Math.PI * 0.07;
    swing.add(splitRing);

    // Cadena: eslabones ovalados alternados.
    const linkGeo = new THREE.TorusGeometry(LINK_R, LINK_TUBE, 12, 30);
    linkCenters.forEach((y, i) => {
      const link = new THREE.Mesh(linkGeo, metalMat);
      link.scale.set(1, LINK_STRETCH, 1);
      link.rotation.y = i % 2 === 0 ? 0 : Math.PI / 2;
      link.position.set(0, y, 0);
      swing.add(link);
    });

    // ── Placa ───────────────────────────────────────────────────────────────
    const plateGroup = new THREE.Group();
    plateGroup.position.y = PLATE_GROUP_Y;
    swing.add(plateGroup);

    const geo = new THREE.ExtrudeGeometry(plateShape(), {
      depth: THICK,
      bevelEnabled: true,
      bevelThickness: BEVEL,
      bevelSize: BEVEL,
      bevelSegments: 4,
      curveSegments: 40,
    });
    geo.translate(0, 0, -THICK / 2);
    geo.computeVertexNormals();

    // Acrílico REAL transparente: SIN transmission (que refracta el arte a media
    // resolución y lo vuelve borroso). En su lugar, vidrio "fake" casi invisible:
    // opacidad muy baja + clearcoat alto + env. El arte de atrás se ve NÍTIDO y el
    // vidrio solo se delata por los reflejos en el borde.
    const acrylicMat = new THREE.MeshPhysicalMaterial({
      color: 0xf4f9ff,
      metalness: 0,
      roughness: 0.03,
      transmission: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      envMapIntensity: 2.2,
      side: THREE.FrontSide,
      transparent: true,
      opacity: 0.06,
      depthWrite: false,
    });
    const plate = new THREE.Mesh(geo, acrylicMat);
    plateGroup.add(plate);

    // Inserto impreso (planos opacos justo sobre las caras, dentro del marco claro).
    const artGeo = new THREE.PlaneGeometry(ART_W, ART_H);
    const frontMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
    const backMat = new THREE.MeshStandardMaterial({ color: 0xf3f3f5, roughness: 0.9, metalness: 0 });

    const zArt = THICK / 2 + 0.004;
    const frontArt = new THREE.Mesh(artGeo, frontMat);
    frontArt.position.set(0, ART_CY, zArt);
    const backArt = new THREE.Mesh(artGeo, backMat);
    backArt.position.set(0, ART_CY, -zArt);
    backArt.rotation.y = Math.PI;
    plateGroup.add(frontArt, backArt);

    // Brillo de vidrio sutil sobre el arte.
    const sheen = sheenTexture();
    const sheenMat = new THREE.MeshBasicMaterial({
      map: sheen,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
    });
    const frontSheen = new THREE.Mesh(artGeo, sheenMat);
    frontSheen.position.set(0, ART_CY, zArt + 0.006);
    const backSheen = new THREE.Mesh(artGeo, sheenMat);
    backSheen.position.set(0, ART_CY, -zArt - 0.006);
    backSheen.rotation.y = Math.PI;
    plateGroup.add(frontSheen, backSheen);

    // Ojal pequeño dentro del agujero (voltea con la placa).
    const eyelet = new THREE.Mesh(new THREE.TorusGeometry(HOLE_R + 0.01, 0.028, 14, 40), metalMat);
    eyelet.position.set(0, HOLE_Y, 0);
    plateGroup.add(eyelet);

    // ── Texturas ────────────────────────────────────────────────────────────
    let disposed = false;
    const localTextures: THREE.Texture[] = [];
    Promise.all([loadTexture(front, renderer), loadTexture(back, renderer)]).then(([tFront, tBack]) => {
      if (disposed) return;
      if (tFront) {
        localTextures.push(tFront);
        frontMat.map = tFront;
        frontMat.color.set(0xffffff);
        frontMat.needsUpdate = true;
      }
      if (tBack) {
        localTextures.push(tBack);
        backMat.map = tBack;
        backMat.color.set(0xffffff);
        backMat.needsUpdate = true;
      } else {
        backMat.map = null;
        backMat.color.set(0xf3f3f5);
        backMat.needsUpdate = true;
      }
    });

    // ── Física / interacción ────────────────────────────────────────────────
    let angle = 0.14;
    let angVel = 0;
    let tiltX = 0;
    let flipTarget = 0;
    let dragging = false;
    let prevAngle = angle;
    let downTime = 0;
    let downX = 0;
    let downY = 0;
    let moved = 0;

    flipRef.current = () => {
      flipTarget = flipTarget === 0 ? Math.PI : 0;
      setFlipped((f) => !f);
      start();
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const hitPoint = new THREE.Vector3();
    const pivotWorld = new THREE.Vector3();

    const setNdc = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(pointer, camera);
    };

    const hitsPlate = () => {
      plateGroup.updateMatrixWorld(true);
      // RHS de la placa en estudio: usamos las caras de arte (opacas) como hitbox.
      const hits = raycaster.intersectObjects([frontArt, backArt], false);
      return hits.length > 0;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button > 0) return;
      setNdc(e);
      if (!hitsPlate()) return;
      dragging = true;
      prevAngle = angle;
      downTime = performance.now();
      downX = e.clientX;
      downY = e.clientY;
      moved = 0;
      renderer.domElement.setPointerCapture?.(e.pointerId);
      renderer.domElement.style.cursor = 'grabbing';
      e.preventDefault();
      start();
    };

    const onPointerMove = (e: PointerEvent) => {
      setNdc(e);
      if (!dragging) {
        renderer.domElement.style.cursor = hitsPlate() ? 'grab' : '';
        return;
      }
      moved = Math.max(moved, Math.hypot(e.clientX - downX, e.clientY - downY));
      raycaster.ray.intersectPlane(dragPlane, hitPoint);
      pivot.getWorldPosition(pivotWorld);
      const dx = hitPoint.x - pivotWorld.x;
      const below = pivotWorld.y - hitPoint.y;
      let desired = Math.atan2(dx, Math.max(0.2, below));
      desired = Math.max(-0.9, Math.min(0.9, desired));
      angle += (desired - angle) * 0.45;
      tiltX += (Math.max(-0.25, Math.min(0.25, -dx * 0.05)) - tiltX) * 0.3;
      start();
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      renderer.domElement.releasePointerCapture?.(e.pointerId);
      renderer.domElement.style.cursor = '';
      angVel = Math.max(-6, Math.min(6, (angle - prevAngle) * 30));
      const isClick = moved < 6 && performance.now() - downTime < 400;
      if (isClick) flipRef.current();
      start();
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);

    // ── Loop ────────────────────────────────────────────────────────────────
    let raf = 0;
    let running = true;
    let visible = true;
    let last = performance.now();
    let time = 0;

    const tick = () => {
      raf = 0;
      if (!running) return;
      const now = performance.now();
      const dt = Math.min(1 / 30, Math.max(1 / 240, (now - last) / 1000));
      last = now;
      time += dt;

      if (!dragging) {
        const gravity = 12;
        const damping = 2.1;
        const breeze = 0.32 * Math.sin(time * 0.9) + 0.14 * Math.sin(time * 2.13);
        angVel += (-gravity * Math.sin(angle) - damping * angVel + breeze) * dt;
        angle += angVel * dt;
        angle = Math.max(-1.05, Math.min(1.05, angle));
        tiltX += (0 - tiltX) * Math.min(1, 3 * dt);
      }

      swing.rotation.z = angle;
      swing.rotation.x = tiltX;
      plateGroup.rotation.y += (flipTarget - plateGroup.rotation.y) * Math.min(1, 11 * dt);

      renderer.render(scene, camera);
      if (visible) raf = requestAnimationFrame(tick);
      else raf = 0;
    };

    const start = () => {
      if (!raf && running && visible) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    };

    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) start();
    });
    io.observe(host);

    // ── Resize + encuadre ───────────────────────────────────────────────────
    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      renderer.setSize(w, h, false);
      const aspect = w / h;
      camera.aspect = aspect;
      const needH = (CONTENT_TOP - CONTENT_BOTTOM) * 1.12;
      const needW = (BODY_W + 0.8) * 1.05;
      const tan = Math.tan((FOV * Math.PI) / 360);
      const distH = needH / 2 / tan;
      const distW = needW / 2 / (tan * aspect);
      camera.position.z = Math.max(distH, distW);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    start();

    return () => {
      running = false;
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else if (mat) mat.dispose();
      });
      linkGeo.dispose();
      sheen.dispose();
      localTextures.forEach((t) => t.dispose());
      envRT.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
    };
  }, [front, back, title]);

  return (
    <div className="ak-stage">
      <div ref={hostRef} className="ak-canvas-host" />
      <div className="ak-controls">
        <Button variant="ghost" onClick={() => flipRef.current()}>
          {flipped ? 'Frente' : 'Reverso'}
        </Button>
        {onCase && <Button variant="ghost" onClick={onCase}>‹ Caja</Button>}
        {onClose && <Button variant="ghost" onClick={onClose}>Galería</Button>}
      </div>
      <p className="ak-hint">Arrastrá para columpiar · soltá para tirar · click para voltear</p>

      <style>{`
        .ak-stage {
          width: 100%; height: 100%;
          display: flex; flex-direction: column; align-items: center; justify-content: center;
          gap: 6px;
        }
        .ak-canvas-host {
          flex: 1 1 auto; width: 100%; min-height: 0;
          position: relative;
        }
        .ak-controls { display: flex; gap: 10px; flex: 0 0 auto; }
        .ak-hint {
          flex: 0 0 auto;
          font-family: var(--font-mono, monospace); font-size: 11px;
          color: rgba(255,255,255,0.35);
        }
      `}</style>
    </div>
  );
}
