export interface ImageAsset {
  src: string;
  alt: string;
  focalX: number;
  focalY: number;
}

export interface LandingAction {
  label: string;
  href: string;
  mode: 'internal' | 'external' | 'anchor' | 'none';
  enabled: boolean;
}

export interface HeroSection {
  id: string;
  type: 'hero';
  order: number;
  enabled: boolean;
  content: {
    titlePrefix: string;
    titleAccent: string;
    subtitle: string;
    body: string;
    image: ImageAsset;
    topRightTagline: string[];
    badges: { id: string; iconKey: string; label: string; enabled: boolean }[];
  };
}

export interface SplitStorySection {
  id: string;
  type: 'splitStory';
  order: number;
  enabled: boolean;
  content: {
    kicker: string;
    title: string;
    body: string;
    benefits: { id: string; iconKey: string; label: string; enabled: boolean }[];
    action: LandingAction;
    pillars: { id: string; iconKey: string; title: string; subtitle: string; enabled: boolean }[];
    image: ImageAsset;
    imageHeadline: string;
    imageTags: string[];
  };
}

export interface ModuleGridSection {
  id: string;
  type: 'moduleGrid';
  order: number;
  enabled: boolean;
  content: {
    columnsDesktop: number;
    cards: {
      id: string;
      title: string;
      description: string;
      image: ImageAsset;
      action: LandingAction;
      accent: string;
      enabled: boolean;
      order: number;
    }[];
  };
}

export interface ValueBandSection {
  id: string;
  type: 'valueBand';
  order: number;
  enabled: boolean;
  content: {
    kicker: string;
    title: string;
    body: string;
    concepts: { id: string; iconKey: string; label: string; enabled: boolean }[];
    leftCallout: string[];
    rightCallout: string[];
    backgroundImage: ImageAsset;
  };
}

export type LandingSection = HeroSection | SplitStorySection | ModuleGridSection | ValueBandSection;

export interface LandingPage {
  schemaVersion: 1;
  id: string;
  slug: string;
  name: string;
  theme: Record<string, string>;
  sections: LandingSection[];
  updatedAt: string;
  updatedBy: string;
}

export interface PageEnvelope {
  revision: number;
  page?: LandingPage;
  publishedAt?: string;
  published?: LandingPage;
  draft?: LandingPage;
}
