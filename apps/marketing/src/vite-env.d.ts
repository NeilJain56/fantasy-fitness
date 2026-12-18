/// <reference types="vite/client" />

interface FantasyFitnessMarketingConfig {
  readonly appBaseUrl?: string | undefined;
}

interface Window {
  __FF_MARKETING_CONFIG__?: FantasyFitnessMarketingConfig | undefined;
}
