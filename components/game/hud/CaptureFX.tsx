"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { POWER_LABEL, regions } from "@/lib/regions";
import { useGame } from "@/lib/gameStore";

const REGION_BY_ID = new Map(regions.map((r) => [r.id, r]));

/** The one capture announcement: project name + the power it grants. */
export function CaptureBanner() {
  const capturedIds = useGame((s) => s.capturedIds);
  const [flash, setFlash] = useState<{ id: string; name: string; power: string; accent: string } | null>(null);
  const seen = useRef(capturedIds.length);

  useEffect(() => {
    const prev = seen.current;
    seen.current = capturedIds.length;
    if (capturedIds.length <= prev) return;
    const r = REGION_BY_ID.get(capturedIds[capturedIds.length - 1]);
    if (!r) return;
    const show = setTimeout(
      () => setFlash({ id: r.id, name: r.name, power: POWER_LABEL[r.kind] ?? "", accent: r.accent }),
      0,
    );
    const hide = setTimeout(() => setFlash(null), 1600);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [capturedIds]);

  return (
    <AnimatePresence>
      {flash && (
        <motion.div
          key={flash.id}
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          className="pointer-events-none absolute inset-x-0 top-20 z-40 flex justify-center max-md:top-24"
        >
          <div className="panel flex items-center gap-3 px-4 py-2" style={{ boxShadow: `inset 3px 0 0 ${flash.accent}` }}>
            <span className="label !text-gold">Captured</span>
            <span className="font-display text-lg font-bold leading-tight">{flash.name}</span>
            {flash.power && (
              <span className="text-sm font-semibold max-sm:hidden" style={{ color: flash.accent }}>
                {flash.power}
              </span>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
