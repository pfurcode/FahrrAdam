/**
 * @ai-generated Created with Artificial Intelligence (AI-assisted development).
 *
 * FahrrAdam — German Legal Notice (Impressum per § 5 DDG), Privacy (DSGVO)
 * & AI Transparency Disclosure (EU AI Act / VO (EU) 2024/1689, Art. 50).
 *
 * IMPORTANT BEFORE PUBLIC DEPLOYMENT IN GERMANY:
 * Replace the bracketed placeholder values below with your real summonable
 * postal address (ladungsfähige Anschrift) and contact details per § 5 DDG.
 */

export interface LegalConfig {
  siteName: string;
  operatorName: string;
  streetAddress: string;
  postalCodeAndCity: string;
  country: string;
  email: string;
  phone?: string;
  electronicContactLabel: string;
  electronicContactUrl: string;
  repositoryUrl: string;
  responsiblePersonMStV: string;
  projectStatusDe: string;
  projectStatusEn: string;
  aiDisclosure: {
    createdWithAI: true;
    badgeLabel: string;
    legalBasisDe: string;
    summaryDe: string;
    summaryEn: string;
    routingNoteDe: string;
  };
}

export const LEGAL_CONFIG: LegalConfig = {
  siteName: 'FahrrAdam',
  operatorName: 'Pawel Furman',
  streetAddress: 'Waller Ring 99',
  postalCodeAndCity: '28219 Bremen',
  country: 'Deutschland',
  email: 'obsypnik_bukoliczny.1w@icloud.com',
  electronicContactLabel: 'GitHub Issues (elektronisches Kontaktformular)',
  electronicContactUrl: 'https://github.com/pfurcode/FahrrAdam/issues',
  repositoryUrl: 'https://github.com/pfurcode/FahrrAdam',
  responsiblePersonMStV: 'Pawel Furman (Anschrift wie oben)',
  projectStatusDe: 'Privates, nicht-kommerzielles Open-Source-Projekt (MIT-Lizenz)',
  projectStatusEn: 'Private, non-commercial open-source project (MIT License)',
  aiDisclosure: {
    createdWithAI: true,
    badgeLabel: 'Created with AI',
    legalBasisDe:
      'Transparenzhinweis gemäß Verordnung (EU) 2024/1689 (EU AI Act / KI-Verordnung, Art. 50) sowie allgemeinen Transparenzgrundsätzen.',
    summaryDe:
      'Diese Website, ihr Quellcode sowie Teile der Oberflächentexte wurden mithilfe von Künstlicher Intelligenz (generativer KI / KI-gestützter Softwareentwicklung) unter menschlicher Anleitung und Prüfung erstellt.',
    summaryEn:
      'This website, its source code, and UI copy were created with the assistance of Artificial Intelligence (generative AI / AI-assisted software development) under human direction and review.',
    routingNoteDe:
      'Die eigentliche Routenberechnung, Oberflächenbewertung und Ampelerkennung erfolgen deterministisch über OpenStreetMap-Daten, BRouter, Photon und Overpass API – nicht durch ein KI-Modell.',
  },
};

export function hasIncompleteLegalPlaceholders(config: LegalConfig = LEGAL_CONFIG): boolean {
  const fields = [
    config.operatorName,
    config.streetAddress,
    config.postalCodeAndCity,
    config.email,
    config.phone ?? '',
  ];
  return fields.some((value) => /\[[^\]]+\]/.test(value));
}
