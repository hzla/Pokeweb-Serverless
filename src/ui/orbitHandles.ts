import { GEN5_SPRITE_PIXELS_PER_WORLD_UNIT } from "../pokeweb/gen5BattleSceneLayout";
import type { Orbit } from "../pokeweb/guidedParticles";
import type { MoveAnimationPreview } from "../pokeweb/moveAnimationPreviewModel";
import type { SplFrameParticle } from "../pokeweb/splEmitterSimulator";

type Handle = "start" | "end";
type Projection = { x: number; y: number; scale: number };

export function orbitDrag(x: number, y: number, scale: number, handle: Handle) {
  const side = handle === "start" ? 1 : -1;
  const radius = Math.max(1, Math.min(96, Math.round(Math.hypot(x, y) / scale)));
  const angle = Math.atan2(side * y, Math.max(0, side * x)) * 180 / Math.PI;
  return { radius, tilt: Math.round(angle) };
}

/** Guide the two radii along the projected major axis. Motion stays in the
 * controller. Reuse the drawn particle's origin and the actual scene camera. */
export function orbitHandles(
  preview: MoveAnimationPreview, spaId: number, index: number, orbit: Orbit, toggle: HTMLInputElement,
  seek: (handle: Handle) => void, edit: (handle: Handle, radius: number, tilt: number) => void,
) {
  const events = new Set(preview.timeline.filter(e => e.spaId === spaId && e.resourceId === index).map(e => e.id));
  let overlay: HTMLDivElement | undefined;
  let center: Projection;
  let previous = "";
  function mount(canvas: HTMLElement) {
    const root = document.createElement("div");
    root.className = "spa-orbit-handles";
    canvas.append(root);
    for (const handle of ["start", "end"] as const) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = handle === "start" ? "Start" : "End";
      button.title = "Drag to change " + handle + " radius and tilt";
      button.addEventListener("pointerdown", event => {
        event.preventDefault();
        seek(handle);
        button.setPointerCapture(event.pointerId);
      });
      button.addEventListener("pointermove", event => {
        if (!button.hasPointerCapture(event.pointerId)) return;
        const box = root.getBoundingClientRect();
        const { radius, tilt } = orbitDrag(event.clientX - box.left - center.x, event.clientY - box.top - center.y, center.scale, handle);
        edit(handle, radius, tilt);
      });
      button.addEventListener("keydown", event => {
        const dir = handle === "start" ? 1 : -1;
        const dx = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
        const dy = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
        if (!dx && !dy) return;
        event.preventDefault();
        seek(handle);
        edit(handle, orbit[handle] + dir * dx, orbit.tilt + dir * dy);
      });
      root.append(button);
    }
    return root;
  }
  return (canvas: HTMLElement, particles: SplFrameParticle[], camera: import("three").PerspectiveCamera) => {
    const p = toggle.checked && particles.find(p => events.has(p.eventId));
    if (!p) {
      if (overlay && !overlay.hidden) overlay.hidden = true;
      return;
    }
    overlay ??= mount(canvas);
    if (overlay.hidden) overlay.hidden = false;
    const origin = camera.position.clone().fromArray(p.position);
    origin.sub(camera.position.clone().fromArray(p.relativePosition));
    const depth = -origin.applyMatrix4(camera.matrixWorldInverse).z;
    const ndc = origin.applyMatrix4(camera.projectionMatrix);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    center = { x: (ndc.x + 1) * w / 2, y: (1 - ndc.y) * h / 2,
      scale: h * camera.projectionMatrix.elements[5] / (2 * depth * GEN5_SPRITE_PIXELS_PER_WORLD_UNIT) };
    const key = [center.x, center.y, center.scale, w, h, orbit.start, orbit.end, orbit.tilt].join(",");
    if (previous === key) return;
    previous = key;
    const angle = orbit.tilt * Math.PI / 180;
    for (const [i, distance] of [orbit.start, -orbit.end].entries()) {
      const button = overlay.children[i] as HTMLButtonElement;
      const offset = distance * center.scale;
      button.style.left = Math.max(18, Math.min(w - 18, center.x + Math.cos(angle) * offset)) + "px";
      button.style.top = Math.max(10, Math.min(h - 10, center.y + Math.sin(angle) * offset)) + "px";
    }
  };
}
