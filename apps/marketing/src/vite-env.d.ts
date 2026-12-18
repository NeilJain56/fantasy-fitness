/// <reference types="vite/client" />

interface FantasyFitnessMarketingConfig {
  readonly appBaseUrl?: string | undefined;
  readonly demoBaseUrl?: string | undefined;
}

interface Window {
  readonly __FF_MARKETING_CONFIG__?: FantasyFitnessMarketingConfig | undefined;
}
