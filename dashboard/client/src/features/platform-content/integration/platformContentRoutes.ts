import type { RouteRecordRaw } from 'vue-router';

const CmsOverviewPage = () => import('../pages/CmsOverviewPage.vue');

export const platformContentRoutes: RouteRecordRaw[] = [
  {
    path: '/business-operating-layer/erp',
    name: 'Business Operating Layer ERP',
    component: CmsOverviewPage,
    props: { slug: 'erp' },
    meta: { contentSlug: 'erp' },
  },
  {
    path: '/business-operating-layer/isg',
    name: 'Business Operating Layer ISG',
    component: CmsOverviewPage,
    props: { slug: 'isg' },
    meta: { contentSlug: 'isg' },
  },
  {
    path: '/smart-manufacturing',
    name: 'Smart Manufacturing Overview',
    component: CmsOverviewPage,
    props: { slug: 'smart-manufacturing' },
    meta: { contentSlug: 'smart-manufacturing' },
  },
];
