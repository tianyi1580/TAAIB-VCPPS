/**
 * Controlled defaults for Industry Explorer CMS copy and Smart Manufacturing CTA.
 * Merged into platformContentSeed.json at initialization.
 */
const INDUSTRY_EXPLORER_DEFAULTS = {
  pageKicker: 'Tier 1 Industry Explorer',
  defaultTitle: 'Choose your industry starter vCPPS',
  fallbackProvisioned:
    'Complete starter Simulation/vCPPS with plant hierarchy, equipment, scenario data, KPIs, rules, sample telemetry, descriptive AI and RAG context.',
  fallbackCanDo:
    'Explore modules, run the baseline, ask Intelligence Layer questions, execute approved what-if scenarios and view Operational Reality summaries.',
  fallbackLocked:
    'No extra simulations and no copy/customize until a higher-tier subscription.',
  copyLockedMessage:
    'Your Tier 1 starter is protected. The provisioned use case counts against the 1 simulation allowed. Upgrade to copy and create additional simulations.',
  trialExpiredMessage:
    'This Tier 1 trial has expired. Execution is locked. You can still review the starter summary and request an upgrade.',
  noStartersMessage: 'Tiemac has not published industry starters yet.',
  provisioningMessages: {
    not_selected: 'Choose an industry starter to continue.',
    selected: 'Starter selected. Create Simulation starts only when you provision — you can still change the profile.',
    provisioning: 'Creating your starter plant (same path as Create Simulation). This can take a few minutes.',
    ready: 'Starter vCPPS is ready.',
    failed: 'Provisioning issue—Tiemac has been notified.',
  },
  areaOfInterestOptions: [
    { id: 'throughput_bottleneck', label: 'Throughput / bottleneck analysis' },
    { id: 'quality_yield', label: 'Quality / yield' },
    { id: 'energy_constraints', label: 'Energy / constraints' },
    { id: 'maintenance_availability', label: 'Maintenance / availability' },
  ],
  roleOptions: [
    { id: 'operations_leadership', label: 'Operations / plant leadership' },
    { id: 'process_engineer', label: 'Process engineer' },
    { id: 'executive', label: 'Executive / sponsor' },
  ],
  summaryPanels: [
    {
      id: 'provisioned',
      title: 'What was provisioned',
      body:
        'Complete starter Simulation/vCPPS with plant hierarchy, equipment, scenario data, KPIs, rules, sample telemetry, descriptive AI and RAG context.',
      tone: 'teal',
      order: 1,
      enabled: true,
    },
    {
      id: 'can_do',
      title: 'What you can do',
      body:
        'Explore modules, run the baseline, ask Intelligence Layer questions, execute approved what-if scenarios and view Operational Reality summaries.',
      tone: 'blue',
      order: 2,
      enabled: true,
    },
    {
      id: 'locked',
      title: 'What is locked',
      body: 'No extra simulations and no copy/customize until a higher-tier subscription.',
      tone: 'neutral',
      order: 3,
      enabled: true,
    },
  ],
  panels: {
    provisionedHeading: 'What was provisioned',
    canDoHeading: 'What you can do',
    lockedHeading: 'What is locked',
  },
  guide: {
    title: 'Start Here',
    subtitle: 'A short path through the existing platform — no new modules.',
    steps: [
      {
        id: 'guide-step-understand',
        title: '1. Understand the starter',
        body: 'Read the provisioned use-case summary above.',
      },
      {
        id: 'guide-step-baseline',
        title: '2. Run the baseline',
        body: '',
        actionLabel: 'Run baseline vCPPS',
        actionKey: 'run_baseline',
      },
      {
        id: 'guide-step-intelligence',
        title: '3. Ask the Intelligence Layer',
        body: '',
        actionLabel: 'Open Intelligence Layer',
        actionKey: 'open_intelligence',
      },
      {
        id: 'guide-step-smart-manufacturing',
        title: '4. Run a vCPPS what-if',
        body: '',
        actionLabel: 'Open Smart Manufacturing',
        actionKey: 'open_smart_manufacturing',
      },
      {
        id: 'guide-step-upgrade',
        title: '5. See the upgrade path',
        body: 'Attempt copy/customize to understand the higher-tier transition.',
      },
    ],
    upgradeHint: 'Level 0/1 starters stay protected until you upgrade.',
  },
  actions: {
    saveSelection: 'Save selection',
    createStarterPlant: 'Create starter plant',
    runBaseline: 'Run baseline vCPPS',
    openIntelligence: 'Open Intelligence Layer',
    viewGuide: 'View Start Here guide',
    copyCustomize: 'Copy / customize this use case',
    copyHintActive: 'Level 0/1 starters stay protected until you upgrade.',
    copyHintExpired: 'Trial expired — upgrade to continue.',
    retry: 'Retry',
    selectPlaceholder: 'Select an industry use case',
    areaPlaceholder: 'Primary area of interest',
    rolePlaceholder: 'Role',
    chooseStarterHeading: 'Choose your industry starter',
  },
};

function applySeedPatches(seed) {
  const next = structuredClone(seed);
  if (next.pages?.['smart-manufacturing']?.cta) {
    next.pages['smart-manufacturing'].cta.target = '/dashboard';
  }
  next.industryExplorer = {
    ...(next.industryExplorer || {}),
    ...INDUSTRY_EXPLORER_DEFAULTS,
  };
  return next;
}

module.exports = {
  INDUSTRY_EXPLORER_DEFAULTS,
  applySeedPatches,
};
