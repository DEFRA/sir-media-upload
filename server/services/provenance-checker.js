import { randomUUID } from 'node:crypto'
import wreck from '@hapi/wreck'
import config from '../utils/config.js'

const SUPPORTED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp'])
const API_VERSION = '2026-07-01-preview'
const TIMEOUT_MS = 10000
const POLL_INTERVAL_MS = 1000

const diagnosticIdentifier = value =>
  typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value) ? value : undefined

const logProgress = (state, message, details = {}) => {
  if (!state.finished) {
    console.log(`Provenance check: ${message}`, { checkId: state.checkId, ...details })
  }
}

const remainingTime = deadline => {
  const remaining = deadline - Date.now()
  if (remaining <= 0) {
    const error = new Error('Provenance check timed out')
    error.code = 'PROVENANCE_TIMEOUT'
    throw error
  }
  return remaining
}

const runDetection = async (blobUrl, deadline, state) => {
  if (!config.contentSafetyEndpoint || !config.contentSafetyKey) {
    const error = new Error('Content Safety endpoint and key are required for provenance')
    error.code = 'PROVENANCE_CONFIG_MISSING'
    throw error
  }
  const endpoint = `${config.contentSafetyEndpoint.replace(/\/+$/, '')}/contentsafety/provenance`
  const apiVersion = `api-version=${API_VERSION}`

  const headers = { 'Ocp-Apim-Subscription-Key': config.contentSafetyKey }
  state.stage = 'submission'
  state.request = { method: 'POST', url: `${endpoint}:detect?${apiVersion}` }
  logProgress(state, 'request', state.request)
  const submit = await wreck.post(state.request.url, {
    headers: { ...headers, 'Content-Type': 'application/json' },
    payload: JSON.stringify({ content: { uri: blobUrl } }),
    json: true,
    timeout: remainingTime(deadline)
  })
  state.response = submit.payload
  const operationId = submit.payload?.id
  if (typeof operationId !== 'string' || !operationId) {
    throw new Error('Provenance API returned no operation ID')
  }
  logProgress(state, 'operation submitted')

  state.stage = 'polling'
  let lastStatus
  let pollCount = 0
  while (true) {
    state.request = { method: 'GET', url: `${endpoint}/operations/${encodeURIComponent(operationId)}?${apiVersion}` }
    logProgress(state, 'request', { ...state.request, pollCount: pollCount + 1 })
    const poll = await wreck.get(state.request.url, {
      headers,
      json: true,
      timeout: remainingTime(deadline)
    })
    state.response = poll.payload
    pollCount++
    const { status, result } = poll.payload ?? {}
    const safeStatus = ['NotStarted', 'Running', 'Succeeded', 'Failed'].includes(status) ? status : 'Unexpected'
    if (safeStatus !== lastStatus) {
      logProgress(state, 'operation status', { status: safeStatus, pollCount })
      lastStatus = safeStatus
    }
    if (status === 'Succeeded') {
      if (result?.outcome === 'NoProvenanceDetected') {
        return { outcome: result.outcome, response: poll.payload }
      }
      if (result?.outcome === 'ProvenanceDetected' && Array.isArray(result.results)) {
        return {
          outcome: result.outcome,
          response: poll.payload,
          results: result.results.map(({ type, provider, modelName, timestamp }) => ({ type, provider, modelName, timestamp }))
        }
      }
      throw new Error('Provenance API returned an unexpected result')
    }
    if (status !== 'NotStarted' && status !== 'Running') {
      state.azureErrorCode = diagnosticIdentifier(poll.payload?.error?.code)
      throw new Error(`Provenance operation did not succeed: ${status || 'unknown status'}`)
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(POLL_INTERVAL_MS, remainingTime(deadline))))
  }
}

const detect = async (blobUrl, extension) => {
  const startedAt = Date.now()
  const state = { checkId: randomUUID(), stage: 'validation', finished: false }
  logProgress(state, 'started')

  if (!SUPPORTED_EXTENSIONS.has(extension.toLowerCase())) {
    logProgress(state, 'finished', { outcome: 'UnsupportedFormat', durationMs: Date.now() - startedAt })
    return { outcome: 'UnsupportedFormat' }
  }

  let timeout
  try {
    state.stage = 'configuration'
    const result = await Promise.race([
      runDetection(blobUrl, startedAt + TIMEOUT_MS, state),
      new Promise((resolve, reject) => {
        timeout = setTimeout(() => {
          const error = new Error('Provenance check timed out')
          error.code = 'PROVENANCE_TIMEOUT'
          reject(error)
        }, TIMEOUT_MS)
      })
    ])
    logProgress(state, 'finished', { outcome: result.outcome, durationMs: Date.now() - startedAt })
    return result
  } catch (error) {
    const statusCode = error.output?.statusCode
    const azureErrorCode = diagnosticIdentifier(error.data?.payload?.error?.code) ?? state.azureErrorCode
    const requestId = diagnosticIdentifier(error.data?.headers?.['x-ms-request-id'] ?? error.data?.res?.headers?.['x-ms-request-id'])
    const errorCode = diagnosticIdentifier(error.code ?? error.cause?.code)
    console.error('Provenance check failed', {
      checkId: state.checkId,
      stage: state.stage,
      ...state.request,
      reason: error.code === 'PROVENANCE_TIMEOUT' ? 'timeout' : 'error',
      ...(Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599 ? { httpStatus: statusCode } : {}),
      ...(azureErrorCode ? { azureErrorCode } : {}),
      ...(requestId ? { requestId } : {}),
      ...(errorCode ? { errorCode } : {}),
      durationMs: Date.now() - startedAt
    })
    const response = error.data?.payload ?? state.response
    return { outcome: 'Unavailable', ...(response !== undefined ? { response } : {}) }
  } finally {
    state.finished = true
    clearTimeout(timeout)
  }
}

export default { detect }
