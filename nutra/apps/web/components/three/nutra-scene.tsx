'use client';
/**
 * RENOWA NUTRA · cena 3D
 * O R da Renowa extrudado (vidro lima com verniz), envolvido por uma dupla hélice de cápsulas
 * e um campo de partículas luminosas. Reage ao cursor; respeita prefers-reduced-motion;
 * só desenha quando visível; descarta tudo ao desmontar. Sem WebGL, fica o degradê do CSS.
 */
import { useEffect, useRef } from 'react';

type Variant = 'hero' | 'compact';

const R_SHAPES: [number, number][][] = [
  [[412, 0], [837, 0], [717.6, 210], [547, 210], [255, 723], [1, 723]],
  [[717.6, 210], [970, 210], [1059, 367], [978, 509], [765, 509], [887, 723], [667, 723], [467, 369], [807, 369]],
];

export function NutraScene({ variant = 'hero', className = '' }: { variant?: Variant; className?: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import('three');
      const { RoomEnvironment } = await import('three/examples/jsm/environments/RoomEnvironment.js');
      if (disposed) return;

      const probe = document.createElement('canvas');
      if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) { el.dataset.webgl = 'off'; return; }

      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const compact = variant === 'compact';
      const small = window.innerWidth < 760;

      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
      } catch { el.dataset.webgl = 'off'; return; }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.domElement.className = 'absolute inset-0 h-full w-full';
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;

      const camera = new THREE.PerspectiveCamera(compact ? 32 : 36, 1, 0.1, 80);
      camera.position.set(0, 0, compact ? 8.5 : 9);

      const root = new THREE.Group();
      scene.add(root);

      /* ---- O R ---- */
      const S = 1 / 1060;
      const shapes = R_SHAPES.map((pts) => {
        const s = new THREE.Shape();
        pts.forEach(([x, y], i) => (i ? s.lineTo((x - 530) * S, (362 - y) * S) : s.moveTo((x - 530) * S, (362 - y) * S)));
        s.closePath();
        return s;
      });
      const rGeo = new THREE.ExtrudeGeometry(shapes, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.018, bevelSegments: 6, curveSegments: 1 });
      rGeo.translate(0, 0, -0.1);
      const rMat = new THREE.MeshPhysicalMaterial({
        color: 0xcff5a8, metalness: 0.05, roughness: 0.18, transmission: 0.35, thickness: 0.6, ior: 1.45,
        clearcoat: 1, clearcoatRoughness: 0.08, iridescence: 0.35, iridescenceIOR: 1.3, sheen: 0.6, sheenColor: new THREE.Color(0x9edc5e),
        envMapIntensity: 1.25, attenuationColor: new THREE.Color(0x44904f), attenuationDistance: 1.2,
      });
      const rMesh = new THREE.Mesh(rGeo, rMat);
      const rGroup = new THREE.Group();
      rGroup.add(rMesh);
      rGroup.scale.setScalar(compact ? 1.9 : 2.25);
      root.add(rGroup);

      /* ---- Dupla hélice de cápsulas ---- */
      const capCount = small || compact ? 44 : 72;
      const capGeo = new THREE.CapsuleGeometry(0.055, 0.13, 6, 14);
      const capMatA = new THREE.MeshPhysicalMaterial({ color: 0x7cbf3b, roughness: 0.3, clearcoat: 1, emissive: 0x1c3b22, emissiveIntensity: 0.3, transparent: true, opacity: compact ? 0.9 : 0.55 });
      const capMatB = new THREE.MeshPhysicalMaterial({ color: 0xb0dbb5, roughness: 0.3, clearcoat: 1, emissive: 0x1c3b22, emissiveIntensity: 0.2, transparent: true, opacity: compact ? 0.85 : 0.45 });
      const strandA = new THREE.InstancedMesh(capGeo, capMatA, capCount);
      const strandB = new THREE.InstancedMesh(capGeo, capMatB, capCount);
      const helix = new THREE.Group();
      helix.add(strandA, strandB);
      helix.rotation.z = -0.55;
      root.add(helix);

      const rungGeo = new THREE.CylinderGeometry(0.008, 0.008, 1, 6);
      const rungMat = new THREE.MeshBasicMaterial({ color: 0xcff5a8, transparent: true, opacity: 0.07 });
      const rungCount = Math.floor(capCount / 3);
      const rungs = new THREE.InstancedMesh(rungGeo, rungMat, rungCount);
      helix.add(rungs);

      const dummy = new THREE.Object3D();
      const a = new THREE.Vector3(), b = new THREE.Vector3(), mid = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
      const quat = new THREE.Quaternion();
      const helixLen = compact ? 9 : 8.5, helixR = compact ? 1.55 : 1.45;
      const placeHelix = (t: number) => {
        for (let i = 0; i < capCount; i++) {
          const u = i / capCount;
          const ang = u * Math.PI * 6 + t * 0.6;
          const x = (u - 0.5) * helixLen;
          a.set(x, Math.cos(ang) * helixR, Math.sin(ang) * helixR);
          b.set(x, Math.cos(ang + Math.PI) * helixR, Math.sin(ang + Math.PI) * helixR);
          const s = 0.75 + 0.35 * Math.sin(u * Math.PI);
          dummy.position.copy(a); dummy.rotation.set(ang, 0, Math.PI / 2 + ang * 0.3); dummy.scale.setScalar(s); dummy.updateMatrix();
          strandA.setMatrixAt(i, dummy.matrix);
          dummy.position.copy(b); dummy.rotation.set(-ang, 0, Math.PI / 2 - ang * 0.3); dummy.updateMatrix();
          strandB.setMatrixAt(i, dummy.matrix);
          if (i % 3 === 0 && i / 3 < rungCount) {
            mid.addVectors(a, b).multiplyScalar(0.5);
            dummy.position.copy(mid);
            quat.setFromUnitVectors(up, b.clone().sub(a).normalize());
            dummy.quaternion.copy(quat);
            dummy.scale.set(1, a.distanceTo(b), 1);
            dummy.updateMatrix();
            rungs.setMatrixAt(i / 3, dummy.matrix);
            dummy.quaternion.identity();
          }
        }
        strandA.instanceMatrix.needsUpdate = true;
        strandB.instanceMatrix.needsUpdate = true;
        rungs.instanceMatrix.needsUpdate = true;
      };
      placeHelix(0);

      /* ---- Partículas luminosas (sprites aditivos) ---- */
      const pCount = small ? 380 : compact ? 260 : 900;
      const pos = new Float32Array(pCount * 3), seed = new Float32Array(pCount);
      for (let i = 0; i < pCount; i++) {
        const r = 2.2 + Math.random() * (compact ? 4 : 6.5), th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
        pos.set([r * Math.sin(ph) * Math.cos(th), r * Math.sin(ph) * Math.sin(th) * 0.7, r * Math.cos(ph) * 0.8 - 1], i * 3);
        seed[i] = Math.random();
      }
      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      pGeo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
      const pMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uTime: { value: 0 }, uPx: { value: renderer.getPixelRatio() }, uA: { value: new THREE.Color(0xcff5a8) }, uB: { value: new THREE.Color(0x5aaa64) } },
        vertexShader: /* glsl */ `
          attribute float aSeed; uniform float uTime, uPx; varying float vSeed; varying float vTw;
          void main() {
            vec3 p = position;
            float t = uTime * (0.15 + aSeed * 0.25);
            p.y += sin(t + aSeed * 30.0) * 0.25; p.x += cos(t * 0.8 + aSeed * 12.0) * 0.18;
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            vSeed = aSeed; vTw = 0.55 + 0.45 * sin(uTime * (1.0 + aSeed * 3.0) + aSeed * 40.0);
            gl_PointSize = (6.0 + aSeed * 16.0) * uPx * (1.0 / -mv.z) * 6.0;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uA, uB; varying float vSeed; varying float vTw;
          void main() {
            float d = length(gl_PointCoord - 0.5);
            float a = smoothstep(0.5, 0.0, d); a *= a;
            gl_FragColor = vec4(mix(uB, uA, vSeed), a * vTw * 0.5);
          }`,
      });
      const points = new THREE.Points(pGeo, pMat);
      root.add(points);

      /* ---- Luzes ---- */
      scene.add(new THREE.AmbientLight(0x9edc5e, 0.35));
      const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(-3, 4, 6); scene.add(key);
      const rim = new THREE.PointLight(0xcff5a8, 45, 14); rim.position.set(3, -2, 2.5); scene.add(rim);
      const back = new THREE.PointLight(0x44904f, 60, 16); back.position.set(-3, 1.5, -3); scene.add(back);

      /* ---- Layout ---- */
      const resize = () => {
        const w = el.clientWidth || 1, h = el.clientHeight || 1;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        const portrait = w / h < 0.9;
        const narrow = !compact && w < 1024;
        // No login o título fica embaixo à esquerda: a cena vai para o alto à direita, longe do texto.
        root.scale.setScalar(portrait ? 0.62 : narrow ? 0.7 : compact ? 1 : 0.78);
        root.position.set(narrow ? 0.4 : compact ? 0.4 : 2.1, narrow ? 1.4 : compact ? 0 : 1.55, 0);
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(el);

      /* ---- Interação ---- */
      const mouse = new THREE.Vector2(), smooth = new THREE.Vector2();
      const onMove = (e: PointerEvent) => mouse.set(e.clientX / window.innerWidth - 0.5, e.clientY / window.innerHeight - 0.5);
      window.addEventListener('pointermove', onMove, { passive: true });
      let visible = true;
      const io = new IntersectionObserver(([en]) => (visible = !!en?.isIntersecting));
      io.observe(el);

      const timer = new THREE.Timer();
      timer.connect(document);
      let intro = reduce ? 1 : 0;
      const render = () => {
        if (!el.clientWidth || !el.clientHeight) return; // sem área (aba oculta, layout colapsado): não desenha
        timer.update();
        const dt = Math.min(timer.getDelta(), 0.05);
        const t = timer.getElapsed();
        intro = Math.min(1, intro + dt * 0.45);
        const e = 1 - Math.pow(1 - intro, 4);
        smooth.lerp(mouse, 0.05);
        pMat.uniforms.uTime!.value = t;

        rGroup.rotation.y = (reduce ? -0.35 : Math.sin(t * 0.45) * 0.45) + smooth.x * 0.9 - (1 - e) * 3.2;
        rGroup.rotation.x = (reduce ? 0.08 : Math.sin(t * 0.33) * 0.12) + smooth.y * 0.5;
        rGroup.position.y = reduce ? 0 : Math.sin(t * 0.8) * 0.08;
        rGroup.position.z = -(1 - e) * 5;

        if (!reduce) placeHelix(t);
        helix.rotation.y = smooth.x * 0.35;
        helix.scale.setScalar(0.4 + e * 0.6);
        points.rotation.y = t * 0.03 + smooth.x * 0.25;
        points.rotation.x = smooth.y * 0.15;

        camera.position.x = smooth.x * 0.9;
        camera.position.y = -smooth.y * 0.6;
        camera.lookAt(0, 0, 0);
        renderer.render(scene, camera);
      };

      if (reduce) render();
      else renderer.setAnimationLoop(() => { if (visible && !document.hidden) render(); });
      requestAnimationFrame(() => el.classList.add('is-ready'));

      cleanup = () => {
        renderer.setAnimationLoop(null);
        timer.dispose();
        window.removeEventListener('pointermove', onMove);
        ro.disconnect(); io.disconnect();
        [rGeo, capGeo, rungGeo, pGeo].forEach((g) => g.dispose());
        [rMat, capMatA, capMatB, rungMat, pMat].forEach((m) => m.dispose());
        envTex.dispose(); pmrem.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    })();

    return () => { disposed = true; cleanup(); };
  }, [variant]);

  return (
    <div
      ref={host}
      aria-hidden
      className={`pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-[1500ms] [&.is-ready]:opacity-100 ${className}`}
    />
  );
}
