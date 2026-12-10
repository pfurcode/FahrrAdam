/**
 * @ai-generated Created with Artificial Intelligence (AI-assisted development).
 */
import { describe, expect, it } from 'vitest';
import { hasIncompleteLegalPlaceholders, LEGAL_CONFIG } from './legalConfig';

describe('legalConfig', () => {
  it('marks the site as created with AI with German & English disclosure copy', () => {
    expect(LEGAL_CONFIG.aiDisclosure.createdWithAI).toBe(true);
    expect(LEGAL_CONFIG.aiDisclosure.summaryDe).toContain('Künstlicher Intelligenz');
    expect(LEGAL_CONFIG.aiDisclosure.summaryEn).toContain('Artificial Intelligence');
    expect(LEGAL_CONFIG.aiDisclosure.legalBasisDe).toContain('2024/1689');
  });

  it('has complete Impressum contact details with no remaining placeholders', () => {
    expect(hasIncompleteLegalPlaceholders(LEGAL_CONFIG)).toBe(false);
    expect(
      hasIncompleteLegalPlaceholders({
        ...LEGAL_CONFIG,
        streetAddress: '[Straße eintragen]',
      }),
    ).toBe(true);
  });
});
