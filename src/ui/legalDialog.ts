/**
 * @ai-generated Created with Artificial Intelligence (AI-assisted development).
 *
 * FahrrAdam — Native <dialog> for German Legal Notice (Impressum per § 5 DDG),
 * AI Transparency Disclosure (EU AI Act Art. 50), and Privacy Notice (DSGVO).
 */

import { LEGAL_CONFIG, type LegalConfig } from '../legal/legalConfig';
import { escapeHtml } from '../utils/html';
import { iconSvg } from './icons';

export type LegalSection = 'impressum' | 'ai' | 'datenschutz';

function renderEmailValue(email: string): string {
  const trimmed = email.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    const safe = escapeHtml(trimmed);
    return `<a href="mailto:${safe}">${safe}</a>`;
  }
  return escapeHtml(trimmed);
}

export class LegalDialog {
  private dialog: HTMLDialogElement;
  private pointerDownOutside = false;

  constructor(host: HTMLElement = document.body, config: LegalConfig = LEGAL_CONFIG) {
    this.dialog = document.createElement('dialog');
    this.dialog.id = 'legal-dialog';
    this.dialog.className = 'help-dialog legal-dialog';
    this.dialog.setAttribute('closedby', 'any');
    this.dialog.setAttribute('aria-labelledby', 'legal-dialog-title');

    this.dialog.innerHTML = `
      <div class="help-dialog-inner">
        <header class="help-dialog-header">
          <div class="help-dialog-heading">
            <img class="help-brand-icon" src="./icon.svg?v=2" alt="" width="28" height="28" />
            <div>
              <h1 id="legal-dialog-title" class="help-dialog-title">Impressum, Datenschutz &amp; KI-Hinweis</h1>
              <p class="help-dialog-subtitle">Rechtliche Angaben (§ 5 DDG, DSGVO, EU AI Act)</p>
            </div>
          </div>
          <form method="dialog">
            <button
              type="submit"
              class="btn btn--icon help-close-btn"
              aria-label="Rechtliche Hinweise schließen"
              title="Schließen (Esc)"
              autofocus
            >
              ${iconSvg('close', 16)}
            </button>
          </form>
        </header>

        <nav class="legal-jump-nav" aria-label="Abschnitte">
          <button type="button" class="legal-jump-btn" data-legal-jump="impressum">Impressum (§ 5 DDG)</button>
          <button type="button" class="legal-jump-btn" data-legal-jump="ai">KI-Hinweis (AI)</button>
          <button type="button" class="legal-jump-btn" data-legal-jump="datenschutz">Datenschutz</button>
        </nav>

        <div class="help-dialog-body" id="legal-dialog-body">
          <section class="help-card" id="legal-section-impressum" lang="de">
            <h2 class="help-section-title">
              ${iconSvg('list', 15)}
              <span>Impressum — Angaben gemäß § 5 DDG</span>
            </h2>
            <address class="legal-address">
              <strong>${escapeHtml(config.operatorName)}</strong><br />
              ${escapeHtml(config.streetAddress)}<br />
              ${escapeHtml(config.postalCodeAndCity)}<br />
              ${escapeHtml(config.country)}
            </address>

            <h3 class="legal-subheading">Kontakt</h3>
            <p class="help-text">
              E-Mail: ${renderEmailValue(config.email)}<br />
              ${config.phone ? `Telefon: ${escapeHtml(config.phone)}<br />` : ''}
              Elektronischer Kontakt: <a href="${escapeHtml(config.electronicContactUrl)}" target="_blank" rel="noreferrer">${escapeHtml(config.electronicContactLabel)}</a><br />
              Projekt-Repository: <a href="${escapeHtml(config.repositoryUrl)}" target="_blank" rel="noreferrer">${escapeHtml(config.repositoryUrl)}</a>
            </p>

            <h3 class="legal-subheading">Status des Angebots</h3>
            <p class="help-text">
              ${escapeHtml(config.projectStatusDe)}. Es besteht keine Umsatzsteuer-Identifikationsnummer und kein Handelsregistereintrag.
            </p>

            <h3 class="legal-subheading">Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV</h3>
            <p class="help-text">${escapeHtml(config.responsiblePersonMStV)}</p>

            <h3 class="legal-subheading">Haftungsausschluss &amp; Hinweis zur StVO</h3>
            <p class="help-text">
              Die Routen-, Karten-, Oberflächen- und Ampelangaben basieren auf freien Geodaten
              (OpenStreetMap, BRouter, Photon, Overpass API) und werden ohne Gewähr auf Richtigkeit,
              Vollständigkeit oder Aktualität bereitgestellt. Im Straßenverkehr gelten stets die
              Straßenverkehrs-Ordnung (StVO), Verkehrszeichen und die tatsächlichen Verhältnisse vor Ort.
              Für Inhalte externer verlinkter Seiten sind ausschließlich deren Betreiber verantwortlich.
            </p>
          </section>

          <section class="help-card legal-card--ai" id="legal-section-ai">
            <h2 class="help-section-title">
              ${iconSvg('code', 15)}
              <span>KI-Transparenzhinweis / AI Disclosure</span>
            </h2>
            <p class="help-text" lang="de">
              <strong>Erstellt mit Künstlicher Intelligenz (KI):</strong>
              ${escapeHtml(config.aiDisclosure.summaryDe)}
            </p>
            <p class="help-text legal-text-gap" lang="en">
              <strong>Created with Artificial Intelligence (AI):</strong>
              ${escapeHtml(config.aiDisclosure.summaryEn)}
            </p>
            <p class="help-text legal-text-gap" lang="de">
              ${escapeHtml(config.aiDisclosure.routingNoteDe)}
            </p>
            <p class="help-text legal-text-gap legal-basis" lang="de">
              ${escapeHtml(config.aiDisclosure.legalBasisDe)}
            </p>
          </section>

          <section class="help-card" id="legal-section-datenschutz" lang="de">
            <h2 class="help-section-title">
              ${iconSvg('alert', 15)}
              <span>Datenschutzerklärung (DSGVO)</span>
            </h2>
            <p class="help-text">
              Verantwortlicher im Sinne der Datenschutz-Grundverordnung (DSGVO) ist die oben im
              Impressum genannte Person. Diese Web-App verwendet <strong>keine Cookies</strong>,
              <strong>kein Tracking</strong> und <strong>keine Analyse- oder Werbedienste</strong>.
            </p>

            <h3 class="legal-subheading">1. Lokale Speicherung im Browser (localStorage)</h3>
            <p class="help-text">
              Routeneinstellungen, Favoriten, zuletzt berechnete Routen und das gewählte Farbschema
              werden ausschließlich lokal im Browser (<code>localStorage</code>) gespeichert und nicht
              an eigene Server übertragen (Art. 6 Abs. 1 lit. f DSGVO; § 25 Abs. 2 Nr. 2 TDDDG).
              Sie können diese Daten jederzeit über Ihre Browsereinstellungen löschen.
            </p>

            <h3 class="legal-subheading">2. Standortdaten (GPS / Geolocation)</h3>
            <p class="help-text">
              Die Standortabfrage über die Browser-Geolocation-API erfolgt ausschließlich nach Ihrer
              aktiven Freigabe (z.&nbsp;B. „My GPS“ oder Turn-by-Turn-Navigation) gemäß Art. 6 Abs. 1
              lit. a DSGVO. Standortkoordinaten werden nicht dauerhaft gespeichert, sondern nur zur
              aktuellen Darstellung bzw. Routen- und Adressabfrage genutzt.
            </p>

            <h3 class="legal-subheading">3. Externe offene Kartendienste &amp; APIs</h3>
            <p class="help-text">
              Für Karten, Adresssuche, Routing und Ampel-Umgebungsdaten stellt Ihr Browser direkte
              Anfragen an folgende offene Dienste (Art. 6 Abs. 1 lit. f DSGVO zur Bereitstellung der
              Funktion), wobei technisch bedingt Ihre IP-Adresse übermittelt wird:
            </p>
            <ul class="help-tips-list legal-services-list">
              <li><strong>OpenFreeMap</strong> (<code>tiles.openfreemap.org</code>) — Vektorkartenkacheln</li>
              <li><strong>CyclOSM / OpenStreetMap</strong> — optionale Fahrrad-Kartenkacheln</li>
              <li><strong>BRouter</strong> (<code>brouter.de</code>) — Fahrrad- &amp; Fußgänger-Routing</li>
              <li><strong>Photon by Komoot</strong> (<code>photon.komoot.io</code>) — Adresssuche &amp; Reverse-Geocoding</li>
              <li><strong>Overpass API</strong> (<code>overpass-api.de</code> / <code>overpass.kumi.systems</code>) — optionale Ampel-Näherungssuche</li>
            </ul>

            <h3 class="legal-subheading">4. Ihre Rechte (Betroffenenrechte)</h3>
            <p class="help-text">
              Sie haben gemäß DSGVO das Recht auf Auskunft (Art. 15), Berichtigung (Art. 16),
              Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18), Datenübertragbarkeit
              (Art. 20) und Widerspruch (Art. 21) sowie ein Beschwerderecht bei einer
              Datenschutz-Aufsichtsbehörde (z.&nbsp;B. Die Landesbeauftragte für Datenschutz
              und Informationsfreiheit der Freien Hansestadt Bremen).
            </p>
          </section>
        </div>

        <footer class="help-dialog-footer">
          <form method="dialog">
            <button type="submit" class="btn btn--primary help-done-btn">Schließen / Close</button>
          </form>
        </footer>
      </div>
    `;

    this.dialog.querySelectorAll<HTMLButtonElement>('[data-legal-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset['legalJump'] as LegalSection | undefined;
        if (target) {
          this.scrollToSection(target);
        }
      });
    });

    if (!('closedBy' in HTMLDialogElement.prototype)) {
      this.dialog.addEventListener('pointerdown', this.handlePointerDown);
      this.dialog.addEventListener('pointerup', this.handlePointerUp);
      this.dialog.addEventListener('pointercancel', this.handlePointerReset);
      this.dialog.addEventListener('close', this.handlePointerReset);
    }

    host.append(this.dialog);
  }

  public open(section: LegalSection = 'impressum'): void {
    if (!this.dialog.open) {
      this.dialog.showModal();
    }
    window.requestAnimationFrame(() => {
      this.scrollToSection(section);
    });
  }

  public close(): void {
    if (this.dialog.open) {
      this.dialog.close();
    }
  }

  public isOpen(): boolean {
    return this.dialog.open;
  }

  public destroy(): void {
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      this.dialog.removeEventListener('pointerdown', this.handlePointerDown);
      this.dialog.removeEventListener('pointerup', this.handlePointerUp);
      this.dialog.removeEventListener('pointercancel', this.handlePointerReset);
      this.dialog.removeEventListener('close', this.handlePointerReset);
    }
    this.dialog.remove();
  }

  private scrollToSection(section: LegalSection): void {
    const el = this.dialog.querySelector<HTMLElement>(`#legal-section-${section}`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }

  private isOutsideDialogContent(clientX: number, clientY: number): boolean {
    const rect = this.dialog.getBoundingClientRect();
    return (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    );
  }

  private handlePointerDown = (event: PointerEvent): void => {
    this.pointerDownOutside = this.isOutsideDialogContent(event.clientX, event.clientY);
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const shouldClose =
      this.pointerDownOutside && this.isOutsideDialogContent(event.clientX, event.clientY);
    this.pointerDownOutside = false;
    if (shouldClose && this.dialog.open) {
      this.dialog.close();
    }
  };

  private handlePointerReset = (): void => {
    this.pointerDownOutside = false;
  };
}
