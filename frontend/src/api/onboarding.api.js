import api, { unwrap } from './axios';

const toStatus = (d) => ({ demoProducts: d.demo_products ?? 0, added: d.added, removed: d.removed });

export const onboardingApi = {
  demoStatus: () => api.get('/onboarding/demo').then(unwrap).then(toStatus),
  addDemo: () => api.post('/onboarding/demo').then(unwrap).then(toStatus),
  removeDemo: () => api.delete('/onboarding/demo').then(unwrap).then(toStatus),
};
