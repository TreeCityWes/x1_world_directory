"use client";

import { Suspense, useEffect } from "react";
import { Canvas } from "@react-three/fiber";
import { Stars } from "@react-three/drei";
import { EffectComposer, Bloom, N8AO, Vignette } from "@react-three/postprocessing";
import * as THREE from "three";
import { MotionConfig } from "framer-motion";
import Planet from "@/components/three/Planet";
import Character from "@/components/three/Character";
import Rig from "@/components/three/Rig";
import Overlay from "@/components/ui/Overlay";
import SidePanel from "@/components/ui/SidePanel";
import { LOW_GPU } from "@/lib/quality";
import { BIG, R } from "@/lib/game/scale";

// big world: the key light keeps its classic direction but aims at the player
// on the pole, so a tight shadow frustum can follow the action
const KEY_TARGET = new THREE.Object3D();
KEY_TARGET.position.set(0, BIG ? R : 0, 0);
import { useGame } from "@/lib/gameStore";

/**
 * Console layout: LEFT screen is the world (its own canvas pane, globe fully
 * framed), RIGHT screen is the info console. No scrolling — you explore by
 * walking (WASD) and dragging the planet.
 */
export default function Experience() {
  const mode = useGame((s) => s.mode);
  const immersive = mode === "play" || mode === "paused" || mode === "levelup";

  useEffect(() => {
    if (!immersive) {
      document.body.classList.remove("x1-immersive");
      return;
    }
    document.body.classList.add("x1-immersive");
    const htmlOverflow = document.documentElement.style.overflow;
    const bodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      document.body.classList.remove("x1-immersive");
      document.documentElement.style.overflow = htmlOverflow;
      document.body.style.overflow = bodyOverflow;
    };
  }, [immersive]);

  return (
    <MotionConfig reducedMotion="user">
    <div
      className={`absolute inset-0 flex select-none max-md:flex-col ${
        immersive
          ? "max-md:fixed max-md:inset-0 max-md:z-30 max-md:h-dvh max-md:w-full max-md:bg-space"
          : "max-md:static"
      }`}
    >
      {/* left screen — the world */}
      <div
        className={`relative min-w-0 flex-1 max-md:flex-none ${
          immersive
            ? "max-md:h-full max-md:min-h-0 max-md:flex-1 max-md:touch-none max-md:overflow-hidden"
            : "max-md:h-[62dvh]"
        }`}
      >
        <Canvas
          className="!h-full !w-full touch-none"
          style={{ touchAction: "none" }}
          // shadow pass renders every castShadow mesh a second time — on a
          // dark starry globe the additive contact glows carry the grounding,
          // so coarse GPUs skip shadows entirely
          shadows={!LOW_GPU}
          camera={{ position: [0, 3.2, 9.2], fov: 40 }}
          gl={{ antialias: true, alpha: true }}
          dpr={[1, 1.5]}
          onCreated={({ scene, gl, camera }) => {
            // debug escape hatch: lets headless perf scripts read
            // renderer.info (draw calls) and walk the graph
            (window as unknown as Record<string, unknown>).__x1dbg = { scene, gl, camera };
          }}
        >
          {/* single key light → a real lit/dark terminator on the globe; the
              fresnel atmosphere + cool fills keep the night limb alive instead
              of a dead-black edge */}
          <ambientLight intensity={0.15} color="#8ea3c4" />
          {/* hemisphere fill (DESIGN.md "cool fill from space"): starlit blue
              from above, near-black ocean bounce from below — gives the
              shadowed hemisphere a living gradient instead of a void */}
          <hemisphereLight args={["#2c4a8f", "#050810", 0.35]} />
          <primitive object={KEY_TARGET} />
          <directionalLight
            position={BIG ? [5, R + 8, 4] : [5, 8, 4]}
            target={KEY_TARGET}
            intensity={2.1}
            color="#dbe6ff"
            castShadow={!LOW_GPU}
            shadow-mapSize={BIG ? [2048, 2048] : [1024, 1024]}
            shadow-bias={-0.0005}
            {...(BIG && {
              "shadow-camera-left": -8,
              "shadow-camera-right": 8,
              "shadow-camera-top": 8,
              "shadow-camera-bottom": -8,
              "shadow-camera-far": 30,
            })}
          />
          <directionalLight position={[-6, -2, -4]} intensity={0.4} color="#3b82f6" />

          {/* useTexture & co. suspend — everything lives under Suspense */}
          <Suspense fallback={null}>
            <Stars
              radius={70}
              depth={40}
              count={LOW_GPU ? 1200 : 2400}
              factor={4}
              saturation={0}
              fade
              speed={0.15}
            />
            <Planet />
            <Character />
            <Rig />
          </Suspense>

          {/* post: one soft bloom + vignette. Grain and lens fringing were
              cut — they muddied small enemies and cost two full-screen passes. */}
          <EffectComposer multisampling={LOW_GPU ? 0 : 4}>
            {/* big world only: contact shadows where rocks and mobs meet the ground */}
            {BIG && !LOW_GPU ? <N8AO aoRadius={0.8} intensity={2.2} distanceFalloff={1} halfRes /> : <></>}
            <Bloom
              intensity={0.4}
              luminanceThreshold={0.85}
              luminanceSmoothing={0.7}
              radius={0.8}
              mipmapBlur
            />
            <Vignette offset={0.3} darkness={0.45} />
          </EffectComposer>
        </Canvas>
        <Overlay />
      </div>

      {/* right screen — the explore console. Runs get the full screen. */}
      {mode === "explore" && <SidePanel />}
    </div>
    </MotionConfig>
  );
}
