/**
 * Static legal pages served on every web host (apex, app) next to /privacy.
 *
 * NOTE: This Terms of Service is a plain-language beta draft written for product
 * review. It is not legal advice and should be reviewed before public launch.
 *
 * Pages are rendered per deployment so links point at that deployment's
 * canonical hosts (see canonical-hosts.ts).
 */

import { type CanonicalHosts, DEFAULT_CANONICAL_HOSTS, SUPPORT_EMAIL } from "./canonical-hosts.js";

export const TERMS_EFFECTIVE_DATE = "December 23, 2026";

export function renderTermsHtml(hosts: CanonicalHosts): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" href="data:," />
    <title>Terms of Service — Scrimmage</title>
    <style>
      :root { color-scheme: light; }
      body {
        margin: 0;
        background: #f5f5f5;
        color: #15171a;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        line-height: 1.55;
      }
      header {
        background: #15171a;
        color: #ffffff;
        padding: 16px 24px;
        border-bottom: 3px solid #cc0000;
      }
      header strong { font-size: 16px; letter-spacing: 0.04em; text-transform: uppercase; }
      main {
        max-width: 760px;
        margin: 24px auto;
        background: #ffffff;
        border: 1px solid #d9dce0;
        border-radius: 6px;
        padding: 28px;
      }
      h1 { margin: 0 0 8px; font-size: 26px; }
      h2 { margin: 24px 0 8px; font-size: 18px; border-bottom: 1px solid #e6e8ec; padding-bottom: 4px; }
      p, li { font-size: 15px; color: #2b2f36; }
      .meta { font-size: 13px; color: #5c6370; margin-bottom: 20px; }
      a { color: #cc0000; text-decoration: none; font-weight: 600; }
      a:hover { text-decoration: underline; }
      @media (max-width: 640px) { main { margin: 12px; padding: 20px; } }
    </style>
  </head>
  <body>
    <header><strong>Scrimmage</strong></header>
    <main>
      <h1>Terms of Service</h1>
      <p class="meta">Effective date: ${TERMS_EFFECTIVE_DATE} &middot; Applies to the Scrimmage website, web app, and iOS and Android beta apps.</p>
      <p>These terms are an agreement between you and Neil Jain, the individual who operates Scrimmage ("Scrimmage", "we", or "us"). By creating an account, joining a league, or otherwise using Scrimmage, you agree to them. If you don't agree, please don't use the service.</p>

      <h2>1. The beta</h2>
      <p>Scrimmage is in beta. Features may change, break, or be removed, and scores or data could occasionally be wrong or lost. The service is currently free, and we will tell you before introducing any paid features.</p>

      <h2>2. Not medical advice</h2>
      <p>Scrimmage is a game. Scores, suggestions, and stats are not medical advice. Talk to a doctor before starting a new exercise program, and stop exercising if you feel pain, dizziness, or shortness of breath. You are responsible for exercising safely and within your own limits.</p>

      <h2>3. Your account</h2>
      <ul>
        <li>You sign in with Google or Sign in with Apple. Keep your account secure; you are responsible for activity under it.</li>
        <li>You must be at least 13 years old, or the minimum age required to use online services in your country, whichever is higher.</li>
        <li>Give accurate information and use only one account.</li>
      </ul>

      <h2>4. Leagues and fair play</h2>
      <ul>
        <li>Leagues are private. Commissioners set league rules and may remove members from their league.</li>
        <li>Don't enter fake activity, tamper with synced data, or use scripts or other tools to inflate scores.</li>
        <li>Be respectful. Team and league names must not contain harassment, hate speech, threats, or someone else's personal information, and commissioners may remove members who break this rule.</li>
        <li>Don't try to break, overload, reverse engineer, or get unauthorized access to the service.</li>
      </ul>

      <h2>5. No prizes or wagering</h2>
      <p>Scrimmage does not offer cash prizes and does not support betting. Any side bets between league members are entirely between those members and are not run, held, or guaranteed by Scrimmage.</p>

      <h2>6. Your data and content</h2>
      <p>You own your health data and anything you create, such as team and league names. You give us permission to store, process, and display that content only as needed to run the service, for example showing your category scores to your league. How we handle health data is explained in our <a href="${hosts.siteOrigin}/privacy">Privacy Policy</a>. You can delete your synced data at any time in Settings.</p>

      <h2>7. Connected apps and devices</h2>
      <p>Syncing relies on Apple Health (iOS) and Google Health Connect (Android) to read data from Apple Watch, Garmin, Pixel Watch, and WHOOP. Their own terms apply to your use of them, and we aren't responsible for their availability or accuracy.</p>

      <h2>8. Ending your use</h2>
      <p>You can stop using Scrimmage and delete your data at any time. We may suspend or close accounts that break these terms or put other users or the service at risk.</p>

      <h2>9. Disclaimers and limitation of liability</h2>
      <p>The service is provided "as is" and "as available", without warranties of any kind. To the fullest extent allowed by law, Scrimmage is not liable for indirect, incidental, or consequential damages, or for any injury arising from physical activity you choose to do. Some places don't allow these limits, so they may not apply to you.</p>

      <h2>10. Changes to these terms</h2>
      <p>We may update these terms as the product evolves. If we make significant changes, we'll update the effective date above and let you know in the app. Continuing to use Scrimmage after changes take effect means you accept the updated terms.</p>

      <h2>11. Contact</h2>
      <p>Scrimmage is operated by Neil Jain, an individual. Questions about these terms: <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>

      <h2>Back to Scrimmage</h2>
      <p><a href="${hosts.appOrigin}">Open Scrimmage App &rarr;</a> &middot; <a href="${hosts.siteOrigin}/privacy">Privacy Policy</a> &middot; <a href="${hosts.siteOrigin}/support">Support</a> &middot; <a href="${hosts.siteOrigin}">${hosts.site}</a></p>
    </main>
  </body>
</html>`;
}

export function renderSupportHtml(hosts: CanonicalHosts): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" href="data:," />
    <title>Support &amp; Account Deletion — Scrimmage</title>
    <style>
      :root { color-scheme: light; }
      body {
        margin: 0;
        background: #f5f5f5;
        color: #15171a;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        line-height: 1.55;
      }
      header {
        background: #15171a;
        color: #ffffff;
        padding: 16px 24px;
        border-bottom: 3px solid #cc0000;
      }
      header strong { font-size: 16px; letter-spacing: 0.04em; text-transform: uppercase; }
      main {
        max-width: 760px;
        margin: 24px auto;
        background: #ffffff;
        border: 1px solid #d9dce0;
        border-radius: 6px;
        padding: 28px;
      }
      h1 { margin: 0 0 8px; font-size: 26px; }
      h2 { margin: 24px 0 8px; font-size: 18px; border-bottom: 1px solid #e6e8ec; padding-bottom: 4px; }
      p, li { font-size: 15px; color: #2b2f36; }
      .meta { font-size: 13px; color: #5c6370; margin-bottom: 20px; }
      .callout {
        background: #f8f9fb;
        border: 1px solid #d9dce0;
        border-left: 4px solid #cc0000;
        border-radius: 4px;
        padding: 14px 16px;
        margin: 14px 0;
      }
      code {
        background: #f1f3f6;
        padding: 2px 5px;
        border-radius: 3px;
        font-size: 13px;
      }
      a { color: #cc0000; text-decoration: none; font-weight: 600; }
      a:hover { text-decoration: underline; }
      @media (max-width: 640px) { main { margin: 12px; padding: 20px; } }
    </style>
  </head>
  <body>
    <header><strong>Scrimmage</strong></header>
    <main>
      <h1>Support &amp; Help Center</h1>
      <p class="meta">Need help with watch syncing, leagues, or account deletion? Reach us anytime at <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>

      <h2>1. Connecting Your Watch (4 Supported Watches)</h2>
      <p>Scrimmage syncs activity data automatically through the day (and whenever you tap <strong>Sync Now</strong> in Settings &rarr; Watch and data) through <strong>Apple Health</strong> on iOS and <strong>Health Connect</strong> on Android. We never write to your health store and never allow manual entry or file uploads.</p>
      <ul>
        <li><strong>Apple Watch (iOS):</strong> Select Apple Watch, tap Connect, and allow read-only access in Apple Health.</li>
        <li><strong>Garmin (iOS or Android):</strong> Open Garmin Connect once, turn on sharing to Apple Health or Health Connect, then tap Connect Garmin.</li>
        <li><strong>Pixel Watch (Android):</strong> Ensure your Pixel Watch companion app syncs to Health Connect, then tap Connect Pixel Watch.</li>
        <li><strong>WHOOP (iOS or Android):</strong> Open the WHOOP app, enable sharing to Apple Health or Health Connect (keep Steps enabled if you want step scoring alongside sleep and workouts), then tap Connect WHOOP.</li>
      </ul>

      <h2>2. Seeing &ldquo;0 Records Found&rdquo;?</h2>
      <ul>
        <li>Open your watch&rsquo;s companion app so today&rsquo;s metrics finish syncing into Apple Health or Health Connect.</li>
        <li>Confirm read permissions are turned on in <strong>iOS Settings &rarr; Privacy &amp; Security &rarr; Health</strong> or <strong>Android Health Connect &rarr; App permissions</strong>.</li>
        <li>Return to Scrimmage and tap <strong>Sync Now</strong> in Settings &rarr; Watch and data.</li>
      </ul>

      <h2 id="delete-account">3. Delete Your Health Data or Account</h2>
      <div class="callout">
        <p style="margin: 0 0 8px;"><strong>Delete your account anytime (no email required):</strong></p>
        <ol style="margin: 0; padding-left: 20px;">
          <li>Open the Scrimmage mobile app (or sign in on the web at <a href="${hosts.appOrigin}/?tab=settings">${hosts.app}/?tab=settings</a>).</li>
          <li>Go to <strong>Settings &rarr; Account</strong>.</li>
          <li>To erase only synced health metrics, tap <strong>Privacy &amp; Data Control &rarr; Erase All Personal Health Data</strong> (calls <code>DELETE /api/me/data</code>).</li>
          <li>To permanently delete your account, leagues, tokens, health data, and sign-in record, select <strong>Delete Account</strong>, type <code>DELETE ACCOUNT</code>, and confirm (calls <code>DELETE /api/me/account</code>). Past results in leagues that keep going are relabeled &ldquo;Former Manager&rdquo; and no longer linked to you.</li>
        </ol>
      </div>
      <p>If you cannot access your account, email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> from your sign-in address and we will complete permanent deletion within 7 days.</p>

      <h2>4. Reporting a Problem in a League</h2>
      <p>Commissioners can remove a member from their league at any time. To report an offensive team or league name, or anything else that worries you, email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> and we will review it within 48 hours.</p>

      <h2>Links</h2>
      <p><a href="${hosts.appOrigin}">Open Web Scoreboard &rarr;</a> &middot; <a href="${hosts.siteOrigin}/privacy">Privacy Policy</a> &middot; <a href="${hosts.siteOrigin}/terms">Terms of Service</a> &middot; <a href="${hosts.siteOrigin}">${hosts.site}</a></p>
    </main>
  </body>
</html>`;
}

/** Terms page rendered for the default (prod) hosts. */
export const TERMS_HTML = renderTermsHtml(DEFAULT_CANONICAL_HOSTS);

/** Support page rendered for the default (prod) hosts. */
export const SUPPORT_HTML = renderSupportHtml(DEFAULT_CANONICAL_HOSTS);
