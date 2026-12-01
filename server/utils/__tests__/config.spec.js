import { updateBaseUrl } from '../config.js'

describe('config', () => {
  it.each([
    [undefined, true],
    ['true', true],
    ['false', false]
  ])('sets provenance detection to %s -> %s', (setting, expected) => {
    const previous = process.env.PROVENANCE_DETECTION_ENABLED
    try {
      if (setting === undefined) {
        delete process.env.PROVENANCE_DETECTION_ENABLED
      } else {
        process.env.PROVENANCE_DETECTION_ENABLED = setting
      }
      jest.isolateModules(() => {
        const config = require('../config.js').default
        expect(config.provenanceDetectionEnabled).toBe(expected)
      })
    } finally {
      if (previous === undefined) {
        delete process.env.PROVENANCE_DETECTION_ENABLED
      } else {
        process.env.PROVENANCE_DETECTION_ENABLED = previous
      }
    }
  })

  it('returns SMART_INCIDENT_REPORTING_BASE_URL unchanged when it starts with https://', async () => {
    const result = updateBaseUrl('https://sir-dev1.azure.defra.cloud/')
    expect(result).toBe('https://sir-dev1.azure.defra.cloud/')
  })

  it('adds https:// to SMART_INCIDENT_REPORTING_BASE_URL when protocol is missing', () => {
    const result = updateBaseUrl('sir-dev1.azure.defra.cloud/')
    expect(result).toBe('https://sir-dev1.azure.defra.cloud/')
  })
})
