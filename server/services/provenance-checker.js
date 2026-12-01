import wreck from '@hapi/wreck'
import config from '../utils/config.js'
import { getAIImageBlobUrl } from './blob-storage.js'
import { getAccessToken } from './image-checker.js'

const apiVersion = '2026-07-01-preview'
const endpoint = `https://${config.apimAIEndpoint}/contentsafety`
const supportedExtensions = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp'])
const maxPendingMs = 10 * 60 * 1000

const requestOptions = accessToken => ({
  headers: { Authorization: `Bearer ${accessToken}` },
  json: true,
  timeout: 5000
})

const start = async (blobClient, extension) => {
  if (!config.provenanceDetectionEnabled) return null
  if (!supportedExtensions.has(extension)) return { status: 'unsupported' }

  try {
    const token = await getAccessToken()
    if (!token) throw new Error('Unable to obtain access token')
    const response = await wreck.post(`${endpoint}/provenance:detect?api-version=${apiVersion}`, {
      ...requestOptions(token),
      payload: JSON.stringify({ content: { uri: getAIImageBlobUrl(blobClient) } }),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    })
    if (typeof response.payload?.id !== 'string' || !response.payload.id) {
      throw new Error('Missing provenance operation ID')
    }
    return { status: 'pending', operationId: response.payload.id, blobPath: blobClient.name, startedAt: Date.now() }
  } catch (error) {
    console.error('Unable to start provenance check')
    return { status: 'failed' }
  }
}

const check = async provenance => {
  if (Date.now() - provenance.startedAt >= maxPendingMs) {
    console.error('Provenance check timed out')
    return { status: 'failed' }
  }

  try {
    const token = await getAccessToken()
    if (!token) throw new Error('Unable to obtain access token')
    const id = encodeURIComponent(provenance.operationId)
    const response = await wreck.get(`${endpoint}/provenance/operations/${id}?api-version=${apiVersion}`, requestOptions(token))
    const operation = response.payload
    if (operation?.status === 'NotStarted' || operation?.status === 'Running') return provenance
    if (operation?.status !== 'Succeeded' || !operation.result?.outcome) {
      throw new Error('Provenance operation failed or returned an unexpected response')
    }
    return { status: 'complete', result: operation.result }
  } catch (error) {
    console.error('Unable to retrieve provenance check result')
    return { status: 'failed' }
  }
}

export default { start, check }
