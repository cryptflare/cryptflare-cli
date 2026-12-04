export { countActionable, planBinding, scopeFor } from './plan'
export type { ApplyResult, BindingPlan, Scope, SyncAction } from './plan'
export { applyPlan } from './apply'
export {
  bindingUnchanged,
  fetchMarkers,
  forgetBinding,
  rememberBinding,
  resetMarkerMemory,
  scopesOf,
  startFullPassIfDue,
} from './markers'
export type { ApplyOptions } from './apply'
