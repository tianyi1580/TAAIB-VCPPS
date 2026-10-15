import { WorkbenchApi, createFiveSourceWorkbenchModule } from '../frontend/src/modules/five-source-workbench'

// Illustrative only. Translate this descriptor into the route/menu mechanism that
// ALREADY exists in the deployed Intelligence Layer.
const api = new WorkbenchApi({
  baseUrl: '/api/intelligence',
  credentials: 'same-origin'
})

export const fiveSourceWorkbenchModule = createFiveSourceWorkbenchModule({
  api,
  routePath: '/intelligence/source-workbench',
  navGroup: 'Intelligence Layer',
  // Keep these aligned with the current application's authorization model.
  requiredRoles: [],
  config: {
    showContextRail: true,
    allowAdminPolicyMutation: false
  }
})
