import wreck from '@hapi/wreck'
import config from '../../utils/config.js'
import provenanceChecker from '../provenance-checker.js'
import { getAIImageBlobUrl } from '../blob-storage.js'
import { getAccessToken } from '../image-checker.js'

jest.mock('@hapi/wreck', () => ({
  __esModule: true,
  default: { post: jest.fn(), get: jest.fn() }
}))
jest.mock('../blob-storage.js', () => ({ getAIImageBlobUrl: jest.fn() }))
jest.mock('../image-checker.js', () => ({ getAccessToken: jest.fn() }))

describe('provenance checker', () => {
  const blob = { name: 'quarantine/provenance/session/original.jpg' }

  beforeEach(() => {
    config.provenanceDetectionEnabled = true
    getAccessToken.mockResolvedValue('token')
    getAIImageBlobUrl.mockReturnValue('https://storage.example/original.jpg?sas=secret')
    jest.spyOn(console, 'error').mockImplementation()
  })

  afterEach(() => {
    config.provenanceDetectionEnabled = true
    jest.restoreAllMocks()
  })

  it('does not request a token or submit an image when disabled', async () => {
    config.provenanceDetectionEnabled = false
    expect(await provenanceChecker.start(blob, '.jpg')).toBeNull()
    expect(getAccessToken).not.toHaveBeenCalled()
    expect(wreck.post).not.toHaveBeenCalled()
  })

  it('does not make a request when the format is unsupported', async () => {
    expect(await provenanceChecker.start(blob, '.heic')).toEqual({ status: 'unsupported' })
    expect(wreck.post).not.toHaveBeenCalled()
  })

  it('submits the original blob URL and stores the operation ID', async () => {
    wreck.post.mockResolvedValue({ payload: { id: 'operation-1' } })
    const result = await provenanceChecker.start(blob, '.jpg')
    expect(result).toEqual({ status: 'pending', operationId: 'operation-1', blobPath: blob.name, startedAt: expect.any(Number) })
    expect(wreck.post.mock.calls[0][0]).toContain('/contentsafety/provenance:detect?api-version=2026-07-01-preview')
    expect(JSON.parse(wreck.post.mock.calls[0][1].payload)).toEqual({ content: { uri: 'https://storage.example/original.jpg?sas=secret' } })
  })

  it('reports submission failure without exposing the signed URL', async () => {
    wreck.post.mockRejectedValue(new Error('https://storage.example/original.jpg?sas=secret'))
    expect(await provenanceChecker.start(blob, '.png')).toEqual({ status: 'failed' })
    expect(console.error).toHaveBeenCalledWith('Unable to start provenance check')
  })

  it('returns pending until the operation completes', async () => {
    const pending = { status: 'pending', operationId: 'abc', startedAt: Date.now() }
    wreck.get.mockResolvedValue({ payload: { status: 'Running' } })
    expect(await provenanceChecker.check(pending)).toEqual(pending)
    expect(wreck.get.mock.calls[0][0]).toContain('/provenance/operations/abc?api-version=2026-07-01-preview')
  })

  it('returns the result, including when no provenance is found', async () => {
    const pending = { status: 'pending', operationId: 'abc', startedAt: Date.now() }
    wreck.get.mockResolvedValue({ payload: { status: 'Succeeded', result: { outcome: 'NoProvenanceDetected' } } })
    expect(await provenanceChecker.check(pending)).toEqual({ status: 'complete', result: { outcome: 'NoProvenanceDetected' } })
  })

  it('distinguishes a failed operation or timeout from no provenance', async () => {
    const pending = { status: 'pending', operationId: 'abc', startedAt: Date.now() }
    wreck.get.mockResolvedValue({ payload: { status: 'Failed' } })
    expect(await provenanceChecker.check(pending)).toEqual({ status: 'failed' })
    expect(await provenanceChecker.check({ ...pending, startedAt: Date.now() - 600000 })).toEqual({ status: 'failed' })
    expect(wreck.get).toHaveBeenCalledTimes(1)
  })
})
