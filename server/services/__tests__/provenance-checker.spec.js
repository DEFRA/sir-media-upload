import provenanceChecker from '../provenance-checker.js'
import wreck from '@hapi/wreck'
import config from '../../utils/config.js'

jest.mock('@hapi/wreck', () => ({
  __esModule: true,
  default: { post: jest.fn(), get: jest.fn() }
}))

describe('provenance checker', () => {
  const blobUrl = 'https://storage.example/container/original.png'

  beforeEach(() => {
    jest.clearAllMocks()
    config.apimAIEndpoint = 'apim.example'
    config.contentSafetyEndpoint = 'https://example.cognitiveservices.azure.com/'
    config.contentSafetyKey = 'secret-key'
    wreck.post.mockResolvedValue({ payload: { id: 'operation-id' } })
    jest.spyOn(console, 'error').mockImplementation()
    jest.spyOn(console, 'log').mockImplementation()
  })

  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  it('submits the original blob and returns detected markers from the operation', async () => {
    const payload = {
      id: 'operation-id',
      kind: 'Detect',
      status: 'Succeeded',
      createdAt: '2026-01-01T00:00:00Z',
      lastUpdatedAt: '2026-01-01T00:00:04Z',
      result: {
        outcome: 'ProvenanceDetected',
        results: [{ type: 'C2PA', provider: 'Microsoft', modelName: 'model', timestamp: '2026-01-01' }]
      }
    }
    wreck.get.mockResolvedValue({ payload })

    const result = await provenanceChecker.detect(blobUrl, '.PNG')

    expect(wreck.post).toHaveBeenCalledWith(
      'https://example.cognitiveservices.azure.com/contentsafety/provenance:detect?api-version=2026-07-01-preview',
      expect.objectContaining({
        headers: { 'Ocp-Apim-Subscription-Key': 'secret-key', 'Content-Type': 'application/json' },
        payload: JSON.stringify({ content: { uri: blobUrl } })
      })
    )
    expect(wreck.get).toHaveBeenCalledWith(
      'https://example.cognitiveservices.azure.com/contentsafety/provenance/operations/operation-id?api-version=2026-07-01-preview',
      expect.objectContaining({ headers: { 'Ocp-Apim-Subscription-Key': 'secret-key' } })
    )
    expect(result).toEqual({
      outcome: 'ProvenanceDetected',
      response: payload,
      results: [{ type: 'C2PA', provider: 'Microsoft', modelName: 'model', timestamp: '2026-01-01' }]
    })
    expect(console.log).toHaveBeenCalledWith(
      'Provenance check: finished',
      expect.objectContaining({ checkId: expect.any(String), outcome: 'ProvenanceDetected', durationMs: expect.any(Number) })
    )
    expect(console.log).toHaveBeenCalledWith(
      'Provenance check: request',
      expect.objectContaining({
        method: 'POST',
        url: 'https://example.cognitiveservices.azure.com/contentsafety/provenance:detect?api-version=2026-07-01-preview'
      })
    )
    expect(console.log).toHaveBeenCalledWith(
      'Provenance check: request',
      expect.objectContaining({
        method: 'GET',
        url: 'https://example.cognitiveservices.azure.com/contentsafety/provenance/operations/operation-id?api-version=2026-07-01-preview'
      })
    )
    expect(JSON.stringify(console.log.mock.calls)).not.toContain(blobUrl)
    expect(JSON.stringify(console.log.mock.calls)).not.toContain('token')
    expect(JSON.stringify(console.log.mock.calls)).not.toContain('secret-key')
    expect(JSON.stringify(console.log.mock.calls)).not.toContain('model')
  })

  it('polls a running operation and preserves the no-signal outcome', async () => {
    jest.useFakeTimers()
    wreck.get
      .mockResolvedValueOnce({ payload: { status: 'Running' } })
      .mockResolvedValueOnce({ payload: { status: 'Succeeded', result: { outcome: 'NoProvenanceDetected' } } })

    const promise = provenanceChecker.detect(blobUrl, '.png')
    await jest.advanceTimersByTimeAsync(1000)

    await expect(promise).resolves.toEqual({
      outcome: 'NoProvenanceDetected',
      response: { status: 'Succeeded', result: { outcome: 'NoProvenanceDetected' } }
    })
    expect(wreck.get).toHaveBeenCalledTimes(2)
    expect(console.log).toHaveBeenCalledWith(
      'Provenance check: operation status',
      expect.objectContaining({ status: 'Running', pollCount: 1 })
    )
    expect(console.log).toHaveBeenCalledWith(
      'Provenance check: operation status',
      expect.objectContaining({ status: 'Succeeded', pollCount: 2 })
    )
  })

  it('reports unsupported formats without contacting the API', async () => {
    await expect(provenanceChecker.detect(blobUrl, '.heic')).resolves.toEqual({ outcome: 'UnsupportedFormat' })
    expect(wreck.post).not.toHaveBeenCalled()
    expect(console.log).toHaveBeenCalledWith(
      'Provenance check: finished',
      expect.objectContaining({ outcome: 'UnsupportedFormat' })
    )
  })

  it.each([
    { status: 'Failed', error: { code: 'InternalError' } },
    { status: 'Succeeded', result: { outcome: 'Unexpected' } }
  ])('reports unsuccessful or unexpected operation responses as unavailable', async payload => {
    wreck.get.mockResolvedValue({ payload })
    await expect(provenanceChecker.detect(blobUrl, '.png')).resolves.toEqual({ outcome: 'Unavailable', response: payload })
    expect(console.error).toHaveBeenCalled()
  })

  it('reports a submission error as unavailable', async () => {
    const error = new Error(`APIM unavailable for ${blobUrl}`)
    error.output = { statusCode: 403 }
    wreck.post.mockRejectedValue(error)
    await expect(provenanceChecker.detect(blobUrl, '.png')).resolves.toEqual({ outcome: 'Unavailable' })
    expect(console.error).toHaveBeenCalledWith('Provenance check failed', expect.objectContaining({
      stage: 'submission',
      reason: 'error',
      httpStatus: 403
    }))
    expect(JSON.stringify(console.error.mock.calls)).not.toContain(blobUrl)
  })

  it('logs Azure response diagnostics without logging the error body or request credentials', async () => {
    const error = new Error('Response Error: 404 Not Found')
    error.output = { statusCode: 404 }
    error.data = {
      headers: { 'x-ms-request-id': 'request-id', authorization: 'Bearer secret-token' },
      payload: { error: { code: 'ResourceNotFound', message: `Cannot access ${blobUrl}` } }
    }
    wreck.post.mockRejectedValue(error)

    await expect(provenanceChecker.detect(blobUrl, '.png')).resolves.toEqual({ outcome: 'Unavailable', response: error.data.payload })
    expect(console.error).toHaveBeenCalledWith('Provenance check failed', expect.objectContaining({
      method: 'POST',
      url: 'https://example.cognitiveservices.azure.com/contentsafety/provenance:detect?api-version=2026-07-01-preview',
      httpStatus: 404,
      azureErrorCode: 'ResourceNotFound',
      requestId: 'request-id'
    }))
    const logs = JSON.stringify(console.error.mock.calls)
    expect(logs).not.toContain(blobUrl)
    expect(logs).not.toContain('secret-token')
  })

  it('logs the error code of a failed asynchronous operation', async () => {
    const payload = { status: 'Failed', error: { code: 'InternalError' } }
    wreck.get.mockResolvedValue({ payload })
    await expect(provenanceChecker.detect(blobUrl, '.png')).resolves.toEqual({ outcome: 'Unavailable', response: payload })
    expect(console.error).toHaveBeenCalledWith('Provenance check failed', expect.objectContaining({
      stage: 'polling',
      method: 'GET',
      azureErrorCode: 'InternalError'
    }))
  })

  it.each(['contentSafetyEndpoint', 'contentSafetyKey'])('reports missing %s without falling back to the gateway', async setting => {
    config[setting] = undefined
    await expect(provenanceChecker.detect(blobUrl, '.png')).resolves.toEqual({ outcome: 'Unavailable' })
    expect(wreck.post).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledWith('Provenance check failed', expect.objectContaining({
      stage: 'configuration',
      errorCode: 'PROVENANCE_CONFIG_MISSING'
    }))
  })

  it('stops waiting after ten seconds even if a request has not returned', async () => {
    jest.useFakeTimers()
    wreck.post.mockReturnValue(new Promise(() => {}))
    const promise = provenanceChecker.detect(blobUrl, '.png')

    await jest.advanceTimersByTimeAsync(10000)
    await expect(promise).resolves.toEqual({ outcome: 'Unavailable' })
    expect(wreck.get).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledWith('Provenance check failed', expect.objectContaining({
      stage: 'submission',
      reason: 'timeout',
      durationMs: 10000
    }))
  })
})
