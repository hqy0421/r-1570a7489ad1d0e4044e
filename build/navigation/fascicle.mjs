// Convenience entry point for fascicle ("从头阅览") reading logic.
// The pure rules live in catalog/fascicle.mjs (the catalogue layer owns the
// reading-order tree); this module re-exports them next to the navigator and
// adds the orchestration helper used by the desk.
export * from '../catalog/fascicle.mjs';
export {
  resolveFascicleStart as resolveFascicle,
  firstReadablePage as findFirstReadablePage,
  firstReadablePage as findFirstReadable,
  firstReadablePage as firstReadable,
  DeferredPages as SessionDeferrals,
  DeferredPages as DeferredSet,
} from '../catalog/fascicle.mjs';

export async function startFascicleReading(navigator, fasciclePath, deferred = []) {
  return navigator.startFascicle(fasciclePath, deferred);
}
