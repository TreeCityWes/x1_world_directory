import * as THREE from "three";
import { HEX, rgba } from "@/lib/theme";
import { monoFont } from "@/lib/canvasFont";

// Canvas textures for the arena. Every getter is a lazy module singleton (or a
// bounded cache that disposes what it evicts), so remounts never leak GPU
// textures.

// Jack's XEN coin face: bold white X on transparency (black disc behind it)
let xCoinTex: THREE.CanvasTexture | null = null;
export function getXCoinTexture() {
  if (xCoinTex) return xCoinTex;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;

  // metallic gold rim so the coin reads as a charged projectile, not a sticker
  const rg = ctx.createRadialGradient(64, 64, 10, 64, 64, 58);
  rg.addColorStop(0, "#0b0b0d");
  rg.addColorStop(0.72, "#181408");
  rg.addColorStop(0.92, "#b8861b");
  rg.addColorStop(1, "#5c3d05");
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, 128, 128);

  // soft gold glow behind the white X
  ctx.shadowColor = HEX.gold;
  ctx.shadowBlur = 18;
  ctx.strokeStyle = HEX.gold;
  ctx.lineWidth = 26;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(36, 36);
  ctx.lineTo(92, 92);
  ctx.moveTo(92, 36);
  ctx.lineTo(36, 92);
  ctx.stroke();

  ctx.shadowBlur = 0;
  ctx.strokeStyle = HEX.white;
  ctx.lineWidth = 20;
  ctx.stroke();

  xCoinTex = new THREE.CanvasTexture(c);
  return xCoinTex;
}

// spawn-warning marker: white-hot center that tightens into a red landing bloom
let warnTex: THREE.CanvasTexture | null = null;
export function getWarnTexture() {
  if (warnTex) return warnTex;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 58);
  g.addColorStop(0, "rgba(255, 255, 245, 0.95)");
  g.addColorStop(0.32, "rgba(255, 190, 70, 0.55)");
  g.addColorStop(0.7, "rgba(255, 90, 40, 0.18)");
  g.addColorStop(1, "rgba(255, 40, 20, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  warnTex = new THREE.CanvasTexture(c);
  return warnTex;
}

// soft energy ring shared by shield / slash / scan / magnet — replaces
// hard-edged geometry with a feathered radial band so FX read as glow volumes
let energyRingTex: THREE.CanvasTexture | null = null;
export function getEnergyRingTexture() {
  if (energyRingTex) return energyRingTex;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 28, 64, 64, 60);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(0.38, "rgba(255,255,255,0.05)");
  g.addColorStop(0.48, "rgba(255,255,255,0.9)");
  g.addColorStop(0.58, "rgba(255,255,255,0.9)");
  g.addColorStop(0.68, "rgba(255,255,255,0.05)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  energyRingTex = new THREE.CanvasTexture(c);
  return energyRingTex;
}

// floating damage numbers — only crits and boss hits, so chaos stays readable
const dmgTexCache = new Map<string, THREE.CanvasTexture>();
export function getDmgTexture(text: string, crit: boolean) {
  const key = `${text}|${crit}`;
  const hit = dmgTexCache.get(key);
  if (hit) return hit;
  if (dmgTexCache.size > 80) {
    const [k, t] = dmgTexCache.entries().next().value!;
    t.dispose();
    dmgTexCache.delete(k);
  }
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  const size = crit ? 44 : 34;
  ctx.font = monoFont(900, size);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  // colored glow behind the text so it cuts through bright enemies/bloom
  const glow = crit ? HEX.coin : HEX.inkLight;
  ctx.save();
  ctx.shadowBlur = 14;
  ctx.shadowColor = glow;
  ctx.fillStyle = glow;
  ctx.globalAlpha = 0.5;
  ctx.fillText(text, 64, 32);
  ctx.restore();
  ctx.lineWidth = 7;
  ctx.strokeStyle = HEX.dmgOutline;
  ctx.strokeText(text, 64, 32);
  ctx.fillStyle = glow;
  ctx.fillText(text, 64, 32);
  const tex = new THREE.CanvasTexture(c);
  dmgTexCache.set(key, tex);
  return tex;
}

// floating site-name banners over active targets — free advertising.
// Bounded by the region count in practice; hard cap + evict for safety.
const siteLabelCache = new Map<string, THREE.CanvasTexture>();
export function getSiteLabel(name: string) {
  const hit = siteLabelCache.get(name);
  if (hit) return hit;
  if (siteLabelCache.size > 80) {
    const [k, t] = siteLabelCache.entries().next().value!;
    t.dispose();
    siteLabelCache.delete(k);
  }
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  let size = 56;
  ctx.font = monoFont(800, size);
  while (ctx.measureText(name).width > 430 && size > 26) {
    size -= 4;
    ctx.font = monoFont(800, size);
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const w = Math.min(500, ctx.measureText(name).width + 40);
  const h = size + 28;
  const x = 256 - w / 2;
  const y = 64 - h / 2;
  const r = 18;
  ctx.fillStyle = rgba(HEX.space, 0.72);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = rgba(HEX.siteLabel, 0.45);
  ctx.stroke();
  ctx.lineWidth = 10;
  ctx.lineJoin = "round";
  ctx.strokeStyle = rgba(HEX.labelOutline, 0.95);
  ctx.strokeText(name, 256, 64);
  ctx.fillStyle = HEX.siteLabel;
  ctx.fillText(name, 256, 64);
  const tex = new THREE.CanvasTexture(c);
  siteLabelCache.set(name, tex);
  return tex;
}
