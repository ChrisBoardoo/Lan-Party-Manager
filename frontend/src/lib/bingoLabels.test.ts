import { describe, expect, it } from 'vitest'
import { localizeBingoLabel } from './bingoLabels'

describe('localizeBingoLabel', () => {
  it('translates French presets to English when UI is in EN', () => {
    expect(localizeBingoLabel("Quelqu'un a oublié son câble RJ45", 'en')).toBe(
      'Someone forgot their Ethernet cable',
    )
    expect(localizeBingoLabel('Écran bleu (BSOD) ou driver GPU qui plante', 'en-US')).toBe(
      'Blue screen (BSOD) or GPU driver crash',
    )
  })

  it('translates English presets to French when UI is in FR', () => {
    expect(localizeBingoLabel('Cold pizza slice eaten at 3 AM', 'fr')).toBe(
      'Part de pizza froide mangée à 3h du matin',
    )
  })

  it('leaves custom non-preset labels untouched', () => {
    expect(localizeBingoLabel('CrossWax finit 1er sur CS2', 'en')).toBe(
      'CrossWax finit 1er sur CS2',
    )
  })
})
