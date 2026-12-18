import {
  buildLiveDemoUrl,
  buildPrivacyUrl,
  buildStartLeagueUrl,
  resolveAppBaseUrl,
} from "./lib/marketing-helpers.js";

export function App() {
  const appBaseUrl = resolveAppBaseUrl();
  const startLeagueUrl = buildStartLeagueUrl(appBaseUrl);
  const liveDemoUrl = buildLiveDemoUrl(appBaseUrl);
  const privacyUrl = buildPrivacyUrl(appBaseUrl);

  return (
    <div>
      <header className="topbar">
        <a className="topbar-wordmark" href="/">
          Fantasy Fitness
        </a>
      </header>
      <main className="shell">
        <section className="hero-card">
          <div className="hero-bar">Season Broadcast · Foundation Shell</div>
          <div className="hero-body">
            <h1 className="hero-title">Fantasy football for your workouts.</h1>
            <p className="hero-copy">
              Weekly head-to-head leagues powered by fair scoring across steps, sleep, Zone 2, and
              workouts.
            </p>
            <div className="hero-actions">
              <a className="btn btn-primary" href={startLeagueUrl}>
                Start a League
              </a>
              <a className="btn btn-secondary" href={liveDemoUrl}>
                Try Live Demo
              </a>
              <a className="btn btn-secondary" href={privacyUrl}>
                Privacy
              </a>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
